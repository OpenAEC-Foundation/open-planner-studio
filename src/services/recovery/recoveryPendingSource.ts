import { isProjectFileWriteBusy } from '@/services/fileAccess/writeCoordinator';
import { ifcSourceByteLength, type PreparedIfcWrite } from '@/services/ifc/foreign/ifcSource';
import { ifcWriteRange } from '@/services/ifc/foreign/ifcAppendBytes';
import { writeRecoveryMarker } from '@/services/ifc/ifcRecoveryMarker';
import { MAX_STEP_ID } from '@/services/ifc/foreign/stepScanner';
import { sameIFCSource, type IFCSaveSource } from '@/state/ifcSaveInput';
import { flushRecoveryNow } from './recoveryFlush';

interface RecoveryRename {
  readonly input: IFCSaveSource;
  readonly candidate: PreparedIfcWrite;
}

type RecoverySerializer<T> = (signal?: AbortSignal) => Promise<T>;

export interface RecoveryReplacementSnapshot {
  readonly ifc: string;
  readonly pendingSha256: string;
}

interface PendingSource {
  readonly sha256: string;
  readonly recovery?: RecoveryRename;
  beforePlacement: boolean;
  recorded: boolean;
  onRecorded?: () => void;
  completion?: Promise<void>;
}

const pending = new Map<string, PendingSource>();
const awaitingPlan = new Map<string, Set<() => void>>();

export function whenPlacedIfcSourcePrepared(...documentIds: string[]): Promise<void> | undefined {
  if (!pending.size) return undefined;
  for (const [id, entry] of pending) {
    if (entry.completion && (!documentIds.length || documentIds.includes(id))) return entry.completion.catch(() => {});
  }
  return undefined;
}

export function pendingIfcSourceSha256(documentId: string): string | undefined {
  const entry = pending.get(documentId);
  return entry?.beforePlacement ? entry.sha256 : undefined;
}

export function hasPendingIfcSource(): boolean {
  for (const entry of pending.values()) if (entry.beforePlacement) return true;
  return false;
}

export function confirmRecordedPending(recorded: (documentId: string) => string | undefined): void {
  for (const [id, entry] of pending) {
    if (!entry.beforePlacement) continue;
    entry.recorded = recorded(id) === entry.sha256;
    if (entry.recorded) entry.onRecorded?.();
  }
}

const decode = new TextDecoder('utf-8', { fatal: true });

function recoveryPlanForReplacement(documentId: string, source: IFCSaveSource): RecoveryReplacementSnapshot | undefined {
  const replacement = pending.get(documentId)?.recovery;
  if (!replacement) return undefined;
  const { candidate, input } = replacement;
  const layout = candidate.recoveryPlan;
  const mark = source.foreignSourceMark;
  const current = source.ifcSource;
  const placedSource = candidate.finishAfterPlacement ? undefined : candidate.source;
  if (!layout || !mark || mark.sourceMissing || !current || mark.sha256 !== current.sha256 || mark.byteLength !== ifcSourceByteLength(current)
    || (current !== input.ifcSource && current !== placedSource)) return undefined;
  const literal = current === placedSource ? candidate.literalCalendarIds : input.ifcLiteralCalendarIds ?? [];
  const currentLiteral = source.ifcLiteralCalendarIds ?? [];
  if (literal.length !== currentLiteral.length || literal.some((id, i) => id !== currentLiteral[i])
    || !sameIFCSource({ ...input, foreignSourceMark: mark, ifcLiteralCalendarIds: source.ifcLiteralCalendarIds }, source)) return undefined;
  let nextId = layout.nextId;
  const lines: string[] = [];
  writeRecoveryMarker((_seed, body) => {
    const id = nextId++;
    lines.push(`#${id}=${body};\n`);
    return id;
  }, seed => seed === 'recovery_foreign' ? layout.markerGuid : layout.relationGuid, layout.owner, `#${layout.project}`,
  { sha256: mark.sha256, byteLength: mark.byteLength });
  if (nextId - 1 > MAX_STEP_ID) return undefined;
  const part = (start: number, end: number) => decode.decode(ifcWriteRange(candidate, start, end));
  const snapshot = layout.snapshot;
  const planning = snapshot ? part(0, snapshot.headerEnd) + snapshot.retained.map(([start, end]) => part(start, end) + current.lineEnding).join('')
    + part(snapshot.ownedStart, layout.ownedEnd) : part(0, layout.ownedEnd);
  return { ifc: planning + lines.join('') + 'ENDSEC;\nEND-ISO-10303-21;\n',
    pendingSha256: candidate.sha256 };
}

export async function serializeWithReplacementPlan<T>(documentId: string, source: IFCSaveSource,
  serialize: RecoverySerializer<T>): Promise<RecoveryReplacementSnapshot | T> {
  const completion = pending.get(documentId)?.completion;
  if (completion) await completion;
  const ready = recoveryPlanForReplacement(documentId, source);
  if (ready !== undefined) return ready;
  const stop = new AbortController();
  let resolveReplacement!: (snapshot: RecoveryReplacementSnapshot) => void;
  const replacement = new Promise<RecoveryReplacementSnapshot>(resolve => { resolveReplacement = resolve; });
  const offer = () => {
    const ifc = recoveryPlanForReplacement(documentId, source);
    if (ifc === undefined) return;
    resolveReplacement(ifc);
    stop.abort();
  };
  const waiters = awaitingPlan.get(documentId) ?? new Set();
  if (waiters.size === 0) awaitingPlan.set(documentId, waiters);
  waiters.add(offer);
  try {
    return await Promise.race([replacement, serialize(stop.signal)]);
  } finally {
    waiters.delete(offer);
    if (waiters.size === 0) awaitingPlan.delete(documentId);
  }
}

type RecoveryPendingOutcome = 'replaced' | 'not-replaced' | 'not-recorded';

export async function replaceWithRecoveryPending(
  documentId: string,
  nextSha256: string,
  steps: { replace: (ready: Promise<boolean>) => Promise<boolean>; commit: () => void | Promise<void>; stageBeforeRecovery?: true },
  recovery?: RecoveryRename,
): Promise<RecoveryPendingOutcome> {
  if (!isProjectFileWriteBusy()) throw new Error('replaceWithRecoveryPending hoort binnen runProjectFileWrite.');
  if (pending.has(documentId)) throw new Error('Er loopt al een vervanging voor dit document.');
  const deferred = recovery?.candidate.finishAfterPlacement;
  const proof = deferred ? undefined : recovery?.candidate.source.renameProof;
  const layout = recovery?.candidate.recoveryPlan;
  const entry: PendingSource = { sha256: nextSha256, recorded: false, beforePlacement: true,
    ...(layout && (deferred ? layout.snapshot : proof?.sha256 === nextSha256 && (proof.checked !== 'full' || layout.snapshot))
      && recovery?.candidate.sha256 === nextSha256 ? { recovery } : {}) };
  pending.set(documentId, entry);
  let ready: Promise<boolean> | undefined;
  try {
    const staged = !!entry.recovery && steps.stageBeforeRecovery;
    const receipt = staged ? new Promise<boolean>(resolve => { entry.onRecorded = () => resolve(true); }) : undefined;
    const record = async () => {
      if (entry.recovery) for (const offer of awaitingPlan.get(documentId) ?? []) offer();
      const round = flushRecoveryNow().catch(() => { }).then(() => entry.recorded);
      return receipt ? Promise.race([receipt, round]) : round;
    };
    ready = staged ? Promise.resolve().then(record) : record();
    if (!staged && !await ready) return 'not-recorded';
    const placed = await steps.replace(ready);
    if (!await ready) return 'not-recorded';
    if (!placed) return 'not-replaced';
    const completion = steps.commit();
    if (completion) {
      entry.completion = completion;
      await completion;
      delete entry.completion;
    }
    return 'replaced';
  } finally {
    await ready;
    entry.beforePlacement = false;
    if (!entry.completion) await flushRecoveryNow().catch(() => { });
    pending.delete(documentId);
  }
}
