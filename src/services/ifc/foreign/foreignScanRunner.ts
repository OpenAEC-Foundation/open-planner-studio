/**
 * Scanner en indeling in een Worker, met een synchrone terugval (#804 fase 1a, §4.13). Zelfde patroon als de
 * crashherstel-serialisatie (`recoverySnapshotSerializer.ts`): zonder Worker (Node, de headless kern, een webview zonder
 * module-Workers) of bij een fout van het transport (start, CSP, clone, geen start, geen antwoord) rekent de hoofdthread
 * zelf, met precies dezelfde functies. Een fout in de indeling zelf blijft een fout: de terugval zou hem alleen herhalen.
 *
 * Eén Worker per scan (het openen, de doelscan): zo houdt geen Worker geheugen vast na afloop. Binnen die scan gaan de
 * verzoeken één voor één (`withScanWorker`): het openen stuurt één verzoek, de doelscan eerst de stukken van zijn
 * modelscan en dan de bytes voor de indeling (knownbug 1758). De Worker krijgt kopieën (`postMessage` zonder
 * overdracht); de aanroeper blijft eigenaar (§4.8).
 *
 * Starten (fixronde 1 van #985): de Worker meldt één keer `started` zodra zijn script draait en het eerste verzoek binnen
 * is. Tot dan wacht de runner hoogstens `FOREIGN_SCAN_START_TIMEOUT_MS`, daarna per verzoek de ruime rekentijd
 * (`timeoutMs`). Na een terugval is de Worker gestopt en zijn de luisteraars weg: een laat bericht doet niets.
 */
import { errorText } from '@/utils/errors';
import { createWorkerTransport, type WorkerPort } from '@/services/workerTransport';
import { scanForeignToOpen, type ForeignScanOutcome, type ForeignScanResult, type OpenedForeignScan, type OpenedForeignScanOutcome } from './foreignScan';
import type { ForeignScanWorkerRequest, ForeignScanWorkerResponse } from './foreignScanHandler';
import type { TargetScanStep } from './targetModelScan';
import { isSourceSlots } from './sourceSlots';

export type ForeignScanWorker = WorkerPort;

export interface ForeignScanRunOptions {
  /** Injecteerbaar voor tests. Standaard een module-Worker, of `null` als er geen `Worker` is. */
  createWorker?: () => ForeignScanWorker | null;
  /** Zonder startbevestiging binnen deze tijd: synchrone terugval. Standaard `FOREIGN_SCAN_START_TIMEOUT_MS`. */
  startTimeoutMs?: number;
  /** Na de startbevestiging, zonder antwoord op een verzoek binnen deze tijd: synchrone terugval. Standaard 120 s (300 MB
   *  kost in de meting ongeveer 6 s). */
  timeoutMs?: number;
  onStarted?: () => void;
}

/**
 * De gekozen grens voor starten: wie later start, krijgt de terugval, en die is nooit fout, alleen trager. Een gemeten
 * bovengrens voor een gezonde start in de webview is het niet (knownbug 1759).
 */
export const FOREIGN_SCAN_START_TIMEOUT_MS = 3_000;

/** Een fout uit de scan in de Worker: inhoudelijk, dus geen terugval. De doelscan rekent hem wel opnieuw
 *  (`targetForeignScan.ts`), zodat zijn uitkomst altijd die van de synchrone weg is. */
export class ForeignScanFailure extends Error {}

/** Het transport faalt (start, CSP, clone, geen start, geen antwoord): de aanroeper rekent zelf. */
class ScanWorkerUnavailable extends Error {}

/** De verzoeken van één scan aan zijn Worker, één voor één. */
interface ForeignScanSession {
  /** Scan en indeling van `bytes` (een kopie). */
  outcome(bytes: Uint8Array): Promise<ForeignScanOutcome>;
  opened(bytes: Uint8Array): Promise<OpenedForeignScanOutcome>;
  /** Het volgende stuk (een kopie) voor de modelscan van de doelscan, `null` aan het einde. */
  step(chunk: Uint8Array | null): Promise<TargetScanStep>;
}

function defaultCreateWorker(): ForeignScanWorker | null {
  if (typeof Worker === 'undefined') return null;
  return new Worker(new URL('./foreignScan.worker.ts', import.meta.url), { type: 'module' });
}

let spare: ForeignScanWorker | null = null;

export function warmScanWorkerWhileChoosing(create: () => ForeignScanWorker | null = defaultCreateWorker): () => void {
  if (!spare) {
    try {
      spare = create();
    } catch {
      spare = null;
    }
    const warming = spare;
    if (warming) warming.onerror = (event) => {
      event.preventDefault();
      if (spare === warming) spare = null;
      warming.terminate();
    };
  }
  const mine = spare;
  return () => {
    if (!mine || spare !== mine) return;
    spare = null;
    mine.terminate();
  };
}

function takeScanWorker(): ForeignScanWorker | null {
  const warm = spare;
  spare = null;
  if (!warm) return defaultCreateWorker();
  warm.onerror = null;
  return warm;
}

const hasForeignPart = (outcome: ForeignScanResult) => outcome.counts.C + outcome.counts.A + outcome.counts.V > 0;

const isOpenedScan = (outcome: ForeignScanOutcome): outcome is OpenedForeignScanOutcome =>
  !outcome.ok || ('stepElementLinks' in outcome && Array.isArray(outcome.stepElementLinks)
    && (hasForeignPart(outcome) ? 'sourceSlots' in outcome && isSourceSlots(outcome.sourceSlots) : !('sourceSlots' in outcome))
    && ((outcome as OpenedForeignScan).foreignReferences === undefined || (outcome as OpenedForeignScan).foreignReferences!.targets instanceof Int32Array));

/**
 * `work` met één Worker; zonder Worker of bij een fout van het transport `fallback` (na het stoppen van de Worker). Een
 * `ForeignScanFailure` en elke andere fout van `work` (bijvoorbeeld een leesfout) gaan door naar de aanroeper.
 */
export async function withScanWorker<T>(
  opts: ForeignScanRunOptions,
  work: (session: ForeignScanSession) => Promise<T>,
  fallback: () => T | Promise<T>,
): Promise<T> {
  let worker: ForeignScanWorker | null = null;
  try {
    worker = (opts.createWorker ?? takeScanWorker)();
  } catch {
    worker = null;
  }
  if (!worker) return fallback();
  const transport = createWorkerTransport<ForeignScanWorkerRequest, ForeignScanWorkerResponse>({
    port: worker,
    startTimeoutMs: opts.startTimeoutMs ?? FOREIGN_SCAN_START_TIMEOUT_MS,
    listenWhileIdle: true,
    ...(opts.onStarted ? { onStarted: opts.onStarted } : {}),
    hooks: {
      startTimeout: () => new ScanWorkerUnavailable('De scanner-Worker startte niet op tijd.'),
      requestTimeout: () => new ScanWorkerUnavailable('De scanner-Worker antwoordde niet op tijd.'),
      load: (message) => new ScanWorkerUnavailable(message),
      messageError: () => new ScanWorkerUnavailable('De scanner-Worker kon het antwoord niet lezen.'),
      postError: (error) => new ScanWorkerUnavailable(errorText(error)),
      mismatch: () => new ScanWorkerUnavailable('De scanner-Worker gaf een onverwacht antwoord.'),
      contentError: (data) => 'error' in data ? new ForeignScanFailure(data.error) : null,
    },
  });
  const limitMs = opts.timeoutMs ?? 120_000;
  const session: ForeignScanSession = {
    outcome: (bytes) => transport.ask({ bytes }, (r) => 'outcome' in r ? r.outcome : undefined, { limitMs }),
    opened: (bytes) => transport.ask({ bytes, open: true },
      (r) => 'outcome' in r && isOpenedScan(r.outcome) ? r.outcome : undefined, { limitMs }),
    step: (chunk) => transport.ask({ push: chunk }, (r) => 'step' in r ? r.step : undefined, { limitMs }),
  };
  try {
    return await work(session);
  } catch (error) {
    if (!(error instanceof ScanWorkerUnavailable)) throw error;
  } finally {
    transport.close(new ScanWorkerUnavailable('De scanner-Worker is gestopt.'));
  }
  return fallback();
}

export function runForeignScan(bytes: Uint8Array, opts: ForeignScanRunOptions = {}): Promise<OpenedForeignScanOutcome> {
  return withScanWorker(opts, session => session.opened(bytes), () => scanForeignToOpen(bytes));
}
