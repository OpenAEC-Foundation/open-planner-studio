import { UnconfirmedRecoveryCommit, type WebCommitResult, type WebRecoveryCommit } from './recoveryStore';
import { RecoveryManifestError } from './recoveryManifest';
import type { CommitReply, CommitRequest } from './recoveryCommit.worker';

let unavailable = false;

export async function tryCommitRecovery(job: WebRecoveryCommit): Promise<WebCommitResult | null> {
  if (unavailable || typeof Worker === 'undefined') return null;
  let worker: Worker;
  try { worker = new Worker(new URL('./recoveryCommit.worker.ts', import.meta.url), { type: 'module' }); }
  catch { unavailable = true; return null; }
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    return await new Promise<WebCommitResult | null>((resolve, reject) => {
      const snapshots = job.input.upserts.flatMap(doc => typeof doc.ifc === 'string' ? [] : [doc.ifc]);
      const buffers = snapshots.map(snapshot => snapshot.utf8);
      const sizes = buffers.map(buffer => buffer.byteLength);
      let sent = false;
      const failed = () => {
        unavailable = true;
        if (!sent && buffers.every(buffer => buffer.byteLength)) resolve(null);
        else reject(new UnconfirmedRecoveryCommit('De herstelworker bevestigde de opslag niet.'));
      };
      timer = setTimeout(failed, 5_000);
      worker.onerror = event => { event.preventDefault(); failed(); };
      worker.addEventListener('messageerror', failed);
      worker.onmessage = ({ data }: MessageEvent<CommitReply>) => {
        if (!data || typeof data !== 'object' || 'unavailable' in data) failed();
        else if ('ready' in data && !sent) {
          clearTimeout(timer);
          timer = setTimeout(failed, 60_000);
          try { worker.postMessage({ job, buffers } satisfies CommitRequest, buffers); sent = true; } catch { failed(); }
        } else if ('buffers' in data && sent && Array.isArray(data.buffers) && data.buffers.length === snapshots.length
          && data.buffers.every((buffer, i) => buffer instanceof ArrayBuffer && buffer.byteLength === sizes[i])) {
          snapshots.forEach((snapshot, i) => { snapshot.utf8 = data.buffers[i]; });
          if ('notStarted' in data) { unavailable = true; resolve(null); }
          else if ('result' in data) {
            if (data.result?.publishedIds && data.result.transferredReferences instanceof Set) resolve(data.result);
            else failed();
          } else if (data.name === 'SecurityError' || data.name === 'NotSupportedError') {
            unavailable = true;
            reject(new Error(`Herstelworker: ${data.error}`));
          } else reject(data.reason ? new RecoveryManifestError(data.reason)
            : Object.assign(new Error(data.error), { name: data.name ?? 'Error' }));
        } else failed();
      };
    });
  } finally {
    clearTimeout(timer);
    worker.terminate();
  }
}
