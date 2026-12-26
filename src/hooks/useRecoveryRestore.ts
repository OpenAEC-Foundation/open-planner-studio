import { useEffect, useRef, useState, type MutableRefObject } from 'react';
import { useTranslation } from 'react-i18next';
import { useAppStore } from '@/state/appStore';
import { modelReadOutdated, recheckModelRead } from '@/services/ifc/ifcxModelSession';
import { documentTitle } from '@/utils/documents';
import { documentProjectCode } from '@/utils/documentProjectCode';
import type { RecoveryEntry } from '@/components/dialogs/RecoveryDialog';
import { type RecoveryDocInput } from '@/state/documentContract';
import { loadRecovery, clearRecovery, holdRecoveryForLater, retainRestoredRecovery, recoveryStorageUnavailable } from '@/services/recovery/recoveryStore';
import { flushRecoveryNow } from '@/services/recovery/recoveryFlush';
import { buildImportLabels } from '@/i18n/importLabels';
import { notifyRecoveryError } from '@/state/recoveryManifestNotice';
import { remnantNotices } from '@/state/ownFileReplace';
import { settlePendingReplaces } from '@/services/fileAccess/replaceRecords';
import { errorText } from '@/utils/errors';
import { isTauri } from '@/utils/platform';
import { basename } from '@/utils/filePath';

export interface RecoveryState {
  entries: RecoveryEntry[];
  discarding: boolean;
  discardError: string | null;
  onRestore: () => void;
  onDiscard: () => void;
  onClose: () => void;
}

interface RecoveryRestore {
  recovery: RecoveryState | null;
  recoveryResolved: boolean;
  autoSaveEnabled: MutableRefObject<boolean>;
}

async function loadRecoveryReader(): Promise<typeof import('@/state/readRecoveryDocument')> {
  try {
    return await import('@/state/readRecoveryDocument');
  } catch {
    return await import('@/state/readRecoveryDocument');
  }
}

export function useRecoveryRestore(): RecoveryRestore {
  const { t } = useTranslation('common');
  const startupTRef = useRef(t);
  const [recovery, setRecovery] = useState<RecoveryState | null>(null);
  const [recoveryResolved, setRecoveryResolved] = useState(false);
  const autoSaveEnabled = useRef(false);

  const recoveryChecked = useRef(false);
  useEffect(() => {
    if (recoveryChecked.current) return;
    recoveryChecked.current = true;

    void (async () => {
      const finish = () => { autoSaveEnabled.current = true; setRecoveryResolved(true); };
      try {
        for (const notice of remnantNotices(await settlePendingReplaces())) useAppStore.getState().notify(notice);
      } catch (error) {
        console.error('Onafgeronde vervangingen niet afgehandeld:', error);
      }
      try {
        const loaded = await loadRecovery();
        const readFailures = loaded.readFailures ?? [];
        const notifySavedAfter = (path: string) => {
          useAppStore.getState().notify({ severity: 'info', messageKey: 'notifications.recoverySavedAfter', params: { file: basename(path) } });
        };
        for (const { path } of loaded.superseded ?? []) notifySavedAfter(path);
        if (loaded.docs.length === 0 && readFailures.length === 0) { finish(); return; }
        for (const failure of readFailures) {
          useAppStore.getState().notify({
            severity: 'error', messageKey: 'notifications.recoveryReadFailed',
            detail: failure.detail, dedupeKey: 'recovery-read',
          });
        }

        const restored: RecoveryDocInput[] = [];
        const modelChecks: (() => Promise<void>)[] = [];
        const entries: RecoveryEntry[] = [];
        let failed = readFailures.length;
        let reader: typeof import('@/state/readRecoveryDocument');
        try {
          reader = await loadRecoveryReader();
        } catch (err) {
          console.error('Herstellezer niet geladen; de herstelkopieën blijven bewaard:', err);
          useAppStore.getState().notify({
            severity: 'error', messageKey: isTauri() ? 'notifications.recoveryReaderUnavailable' : 'notifications.recoveryReaderUnavailableWeb', detail: errorText(err),
          });
          try {
            await holdRecoveryForLater();
          } catch (holdErr) {
            if (!notifyRecoveryError(holdErr, useAppStore.getState().notify)) {
              console.error('Recovery: herstelkopieën vasthouden mislukt:', holdErr);
            }
          }
          finish();
          return;
        }
        const { readRecoveryDocument } = reader;
        const readable: typeof loaded.docs = [];
        const labels = buildImportLabels(startupTRef.current);
        const parse = async (doc: (typeof loaded.docs)[number]) => {
          for (;;) {
            const checks: typeof modelChecks = [];
            try {
              const input = await readRecoveryDocument(doc, loaded.archives, labels, checks);
              return { doc, input, checks };
            } catch (error) {
              const older = await loaded.readOlder?.(doc.id);
              if (!older) throw error;
              if ('savedPath' in older) {
                notifySavedAfter(older.savedPath);
                return;
              }
              doc = older;
            }
          }
        };
        for (const original of loaded.docs) {
          try {
            const parsed = await parse(original);
            if (!parsed) continue;
            const { doc: d, input, checks } = parsed;
            entries.push({
              id: d.id,
              name: documentTitle(d.filePath, input.project.name, documentProjectCode(input.project, input.xer)),
              filePath: d.filePath,
              taskCount: input.tasks.length,
              mtime: d.mtime,
            });
            modelChecks.push(...checks);
            restored.push(input);
            readable.push(d);
          } catch (err) {
            failed++;
            console.error('Failed to read recovery document:', original.id, err);
            useAppStore.getState().notify({
              severity: 'error',
              messageKey: 'notifications.recoveryReadFailed',
              detail: (err as Error).message,
              dedupeKey: 'recovery-read',
            });
          }
        }

        if (!entries.length && !failed) {
          await holdRecoveryForLater();
          finish();
          return;
        }

        let actionPending = false;
        setRecovery({
          entries,
          discarding: false,
          discardError: null,
          onRestore: () => {
            if (actionPending) return;
            actionPending = true;
            void (async () => {
              let restoredAny = false;
              try {
                for (const check of modelChecks) await check();
                for (const { ifcxReferences } of restored) {
                  if (ifcxReferences && modelReadOutdated(ifcxReferences)) await recheckModelRead(ifcxReferences);
                }
                const skipped = restored.length > 0
                  ? useAppStore.getState().restoreDocuments(restored, loaded.activeDocumentId).skippedIds
                  : [];
                setRecovery(null);
                restoredAny = restored.length > skipped.length;
                if (recoveryStorageUnavailable()) return;
                const accepted = restored.filter(doc => !skipped.includes(doc.id));
                const acceptedIds = new Set(accepted.map(doc => doc.id));
                const loadedSourceIds = new Set(accepted.filter(doc => doc.sourceRestored).map(doc => doc.id));
                await retainRestoredRecovery(readable.filter(doc => acceptedIds.has(doc.id)),
                  failed === 0 && skipped.length === 0 ? 'complete' : 'partial', loadedSourceIds);
              } catch (err) {
                console.error('Recovery: herstellen mislukt — snapshots blijven staan:', err);
                if (!notifyRecoveryError(err, useAppStore.getState().notify)) useAppStore.getState().notify({
                  severity: 'error',
                  messageKey: 'notifications.recoveryRestoreFailed',
                  detail: (err as Error).message,
                });
                try {
                  await holdRecoveryForLater();
                } catch (holdErr) {
                  console.error('Recovery: snapshots vasthouden na mislukt herstel mislukt:', holdErr);
                }
              } finally {
                setRecovery(null);
                finish();
                if (restoredAny && !recoveryStorageUnavailable()) void flushRecoveryNow().catch(() => {});
              }
            })();
          },
          onDiscard: () => {
            if (actionPending) return;
            actionPending = true;
            setRecovery(current => current && { ...current, discarding: true, discardError: null });
            void clearRecovery().then(() => {
              setRecovery(null);
              finish();
            }, (err: unknown) => {
              actionPending = false;
              if (!notifyRecoveryError(err, useAppStore.getState().notify)) console.error('Recovery: verwerpen mislukt:', err);
              setRecovery(current => current && { ...current, discarding: false, discardError: errorText(err) });
            });
          },
          onClose: () => {
            if (actionPending) return;
            actionPending = true;
            setRecovery(null);
            if (recoveryStorageUnavailable()) { finish(); return; }
            void holdRecoveryForLater()
              .catch((err: unknown) => {
                if (!notifyRecoveryError(err, useAppStore.getState().notify)) {
                  console.error('Recovery: uitstellen kon de snapshots niet vasthouden:', err);
                }
              })
              .finally(finish);
          },
        });
      } catch (err) {
        if (!notifyRecoveryError(err, useAppStore.getState().notify)) {
          console.error('Recovery check failed:', err);
        }
        finish();
      }
    })();
  }, []);

  return { recovery, recoveryResolved, autoSaveEnabled };
}
