import { createWorkerTransport, type WorkerTransport } from '@/services/workerTransport';
import { errorText } from '@/utils/errors';
import type { IfcSource } from '@/services/ifc/foreign/ifcSource';
import {
  createIfcSaveWorker, defaultCreateIfcSaveWorker, IFC_SAVE_START_TIMEOUT_MS, type IfcSaveWorkerOptions,
} from '@/services/ifc/saveWorker/ifcSaveWorker';
import { IfcSaveWorkerError } from '@/services/ifc/saveWorker/ifcSaveWorkerError';
import {
  errorFromWire, MERGE_PREPARATION_VERSION, wireErrorFits,
  type IfcSaveResponse, type MergeCalendarProjectionRequest, type MergePreparationRequest, type MergePreparationResult,
} from '@/services/ifc/saveWorker/ifcSaveProtocol';

type PreparationRequest = { readonly id: number; readonly prepare: MergePreparationRequest } | MergeCalendarProjectionRequest;
type PreparationTransport = WorkerTransport<PreparationRequest, IfcSaveResponse>;

interface CachedPreparation {
  readonly verified: MergePreparationRequest['verified'];
  readonly calendars: Map<string | undefined, Promise<MergePreparationResult>>;
  readonly transport: PreparationTransport;
  pending?: Promise<MergePreparationResult>;
}

export function createIfcComparisonSaveWorker(options: IfcSaveWorkerOptions = {}) {
  const ordinary = createIfcSaveWorker(options);
  const { forget, dispose } = ordinary;
  const createWorker = options.createWorker ?? defaultCreateIfcSaveWorker;
  const startTimeoutMs = options.startTimeoutMs ?? IFC_SAVE_START_TIMEOUT_MS;
  const preparations = new Map<string, WeakMap<IfcSource, CachedPreparation>>();
  const active = new Map<PreparationTransport, string>();
  let disposed = false;

  const disposedError = () => new IfcSaveWorkerError('disposed', 'De opslagworker is gestopt.');
  const stoppedError = () => new IfcSaveWorkerError('transport', 'De opslagworker is gestopt.');

  function preparationTransport(generation: string): PreparationTransport {
    let port: ReturnType<typeof createWorker>;
    try { port = createWorker(); } catch { port = null; }
    if (!port) {
      throw new IfcSaveWorkerError('not-started', 'De mergevoorbereidingsworker kon niet worden aangemaakt.');
    }
    const transport = createWorkerTransport<PreparationRequest, IfcSaveResponse>({
      port,
      startTimeoutMs,
      listenWhileIdle: true,
      hooks: {
        startTimeout: () => new IfcSaveWorkerError('not-started', 'De opslagworker startte niet op tijd.'),
        requestTimeout: limitMs => new IfcSaveWorkerError('timeout', `De opslagworker antwoordde niet binnen ${limitMs} ms.`),
        load: (message, started) => started
          ? new IfcSaveWorkerError('crashed', message || 'De opslagworker stierf tijdens het rekenen.')
          : new IfcSaveWorkerError('not-started', message || 'De opslagworker startte niet.'),
        messageError: () => new IfcSaveWorkerError('transport', 'De opslagworker gaf een onleesbaar antwoord.'),
        postError: error => new IfcSaveWorkerError('transport', `Het opslagverzoek kon niet naar de worker: ${errorText(error)}`),
        mismatch: () => new IfcSaveWorkerError('transport', 'De opslagworker gaf een antwoord dat niet bij het verzoek past.'),
        contentError: data => 'error' in data && wireErrorFits(data.error) ? errorFromWire(data.error) : null,
      },
    });
    active.set(transport, generation);
    return transport;
  }

  function closePreparation(transport: PreparationTransport, reason = stoppedError()) {
    if (active.delete(transport)) transport.close(reason);
  }

  function prepareMerge(request: Omit<MergePreparationRequest, 'version'>): Promise<MergePreparationResult> {
    if (disposed) return Promise.reject(disposedError());
    const { source, generation, verified } = request;
    let sources = preparations.get(generation);
    if (!sources) {
      sources = new WeakMap();
      preparations.set(generation, sources);
    }
    let cached = sources.get(source);
    if (cached?.verified !== verified) {
      if (cached) closePreparation(cached.transport);
      try { cached = { verified, calendars: new Map(), transport: preparationTransport(generation) }; }
      catch (error) { return Promise.reject(error); }
      sources.set(source, cached);
    }
    const preparation = cached;
    const { calendars, transport, pending } = preparation;
    const projectCalendarId = request.projectCalendarId ?? source.opened?.calendar.id;
    const previous = calendars.get(projectCalendarId);
    if (previous) return previous;
    const project = (body: { prepare: MergePreparationRequest } | Omit<MergeCalendarProjectionRequest, 'id'>) => {
      if (!active.has(transport)) return Promise.reject(disposed ? disposedError() : stoppedError());
      return transport.ask(body, data => {
        if (!('preparation' in data)) return undefined;
        const answer = data.preparation;
        return answer.version === MERGE_PREPARATION_VERSION && answer.generation === generation
          && answer.sourceSha256 === source.sha256 && answer.schemaName === source.schemaName
          && answer.projectCalendarId === projectCalendarId
          && /^[a-f0-9]{64}$/.test(answer.sha256) && Number.isSafeInteger(answer.lines) && answer.lines > 0 ? answer : undefined;
      }, { limitMs: 60_000 + Math.ceil(source.bytes.byteLength / 2 ** 20) * 1_000 });
    };
    const result = (pending
      ? pending.then(() => project({ projectPreparation: { projectCalendarId } }))
      : project({ prepare: { ...request, projectCalendarId, version: MERGE_PREPARATION_VERSION } })).catch((error: unknown) => {
      if (sources.get(source) === preparation) sources.delete(source);
      closePreparation(transport);
      throw error;
    });
    preparation.pending = result;
    calendars.set(projectCalendarId, result);
    return result;
  }

  return Object.assign(ordinary, {
    prepareMerge,
    forget(document: string) {
      preparations.delete(document);
      for (const [transport, generation] of active) if (generation === document) closePreparation(transport);
      forget(document);
    },
    dispose() {
      disposed = true;
      dispose();
      preparations.clear();
      for (const transport of active.keys()) closePreparation(transport, disposedError());
    },
  });
}
