import { createWorkerTransport, type WorkerTransport } from '@/services/workerTransport';
import { errorText } from '@/utils/errors';
import type { IfcSource } from '@/services/ifc/foreign/ifcSource';
import {
  createIfcSaveWorker, defaultCreateIfcSaveWorker, IFC_SAVE_START_TIMEOUT_MS, type IfcSaveWorkerOptions,
} from '@/services/ifc/saveWorker/ifcSaveWorker';
import { IfcSaveWorkerError } from '@/services/ifc/saveWorker/ifcSaveWorkerError';
import {
  errorFromWire, MERGE_PREPARATION_VERSION, wireErrorFits,
  type IfcSaveResponse, type MergePreparationRequest, type MergePreparationResult,
} from '@/services/ifc/saveWorker/ifcSaveProtocol';

type PreparationRequest = { readonly id: number; readonly prepare: MergePreparationRequest };
type PreparationTransport = WorkerTransport<PreparationRequest, IfcSaveResponse>;

interface CachedPreparation {
  readonly verified: MergePreparationRequest['verified'];
  readonly calendars: Map<string | undefined, Promise<MergePreparationResult>>;
}

export function createIfcComparisonSaveWorker(options: IfcSaveWorkerOptions = {}) {
  const ordinary = createIfcSaveWorker(options);
  const { forget, dispose } = ordinary;
  const createWorker = options.createWorker ?? defaultCreateIfcSaveWorker;
  const startTimeoutMs = options.startTimeoutMs ?? IFC_SAVE_START_TIMEOUT_MS;
  const preparations = new Map<string, WeakMap<IfcSource, CachedPreparation>>();
  const active = new Set<PreparationTransport>();
  let disposed = false;

  const disposedError = () => new IfcSaveWorkerError('disposed', 'De opslagworker is gestopt.');
  const stoppedError = () => new IfcSaveWorkerError('transport', 'De opslagworker is gestopt.');

  async function runPreparation(prepare: MergePreparationRequest): Promise<MergePreparationResult> {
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
    active.add(transport);
    try {
      return await transport.ask({ prepare }, data => {
        if (!('preparation' in data)) return undefined;
        const answer = data.preparation;
        return answer.version === prepare.version && answer.generation === prepare.generation
          && answer.sourceSha256 === prepare.source.sha256 && answer.schemaName === prepare.source.schemaName
          && answer.projectCalendarId === prepare.projectCalendarId
          && /^[a-f0-9]{64}$/.test(answer.sha256) && Number.isSafeInteger(answer.lines) && answer.lines > 0 ? answer : undefined;
      }, { limitMs: 60_000 + Math.ceil(prepare.source.bytes.byteLength / 2 ** 20) * 1_000 });
    } finally {
      active.delete(transport);
      transport.close(stoppedError());
    }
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
      cached = { verified, calendars: new Map() };
      sources.set(source, cached);
    }
    const { calendars } = cached;
    const projectCalendarId = request.projectCalendarId ?? source.opened?.calendar.id;
    const previous = calendars.get(projectCalendarId);
    if (previous) return previous;
    const result = runPreparation({ ...request, projectCalendarId, version: MERGE_PREPARATION_VERSION }).catch((error: unknown) => {
      if (calendars.get(projectCalendarId) === result) calendars.delete(projectCalendarId);
      throw error;
    });
    calendars.set(projectCalendarId, result);
    return result;
  }

  return Object.assign(ordinary, {
    prepareMerge,
    forget(document: string) {
      preparations.delete(document);
      forget(document);
    },
    dispose() {
      disposed = true;
      dispose();
      preparations.clear();
      for (const transport of active) transport.close(disposedError());
    },
  });
}
