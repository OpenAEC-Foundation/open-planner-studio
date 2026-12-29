import { commitWebRecovery, connectWebCommit, type WebCommitResult, type WebRecoveryCommit } from './recoveryStore';
import { RecoveryManifestError } from './recoveryManifest';
import { errorText } from '@/utils/errors';

export type CommitRequest = { job: WebRecoveryCommit; buffers: ArrayBuffer[] };
export type CommitReply = { ready: true } | { unavailable: true }
  | ({ buffers: ArrayBuffer[] } & ({ notStarted: true } | { result: WebCommitResult }
    | { error: string; reason?: RecoveryManifestError['reason']; name?: string }));

const send = (reply: CommitReply) => self.postMessage(reply, { transfer: 'buffers' in reply ? reply.buffers : [] });

connectWebCommit().then(db => {
  self.addEventListener('messageerror', () => send({ unavailable: true }));
  self.onmessage = async ({ data: { job, buffers } }: MessageEvent<CommitRequest>) => {
    let reply: CommitReply;
    let finished: Promise<void> | undefined;
    const observe = (tx: IDBTransaction) => {
      finished = new Promise(resolve => {
        tx.addEventListener('complete', () => resolve());
        tx.addEventListener('abort', () => resolve());
      });
    };
    try {
      reply = { result: await commitWebRecovery(db, job, observe), buffers };
    } catch (error) {
      if (finished) await finished;
      reply = !finished && error instanceof DOMException && ['SecurityError', 'NotSupportedError'].includes(error.name)
        ? { notStarted: true, buffers }
        : { error: errorText(error), name: error instanceof Error ? error.name : undefined, buffers,
          reason: error instanceof RecoveryManifestError ? error.reason : undefined };
    } finally {
      db.close();
    }
    send(reply);
  };
  send({ ready: true });
}, () => send({ unavailable: true }));
