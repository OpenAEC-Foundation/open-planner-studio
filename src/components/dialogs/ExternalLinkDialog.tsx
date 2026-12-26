import { useEffect, useMemo, useRef, useState } from 'react';
import { useAppStore } from '@/state/appStore';
import { otherPlanningsOf, relationToTaskOf } from '@/state/otherPlannings';
import { planningRelationLookup } from '@/services/ifc/ifcx/modelReferences';
import { useTranslation } from 'react-i18next';
import { Dialog } from '@/components/common/Dialog';
import type { ExternalLink } from '@/types/task';
import { externalSourceSide, sourceAnchorDate } from '@/engine/externalLinks';
import type { ExternalSourceRead } from '@/state/externalSource';
import { externalLagOf, formatExternalLagShort, parseExternalLagInput, sameExternalLagInput } from '@/engine/taskGrid/relationFormat';
import { useLagShown } from '@/hooks/useDurationMeasure';
import { effectiveCalendarOf } from '@/utils/taskDuration';
import { isHourModeCalendar } from '@/types/calendar';
import { parseableHourSuffix } from '@/utils/durationFormat';
import { buildImportLabels } from '@/i18n/importLabels';
import { isTauri } from '@/utils/platform';
import { siteStorageAvailable, type SiteFileInfo } from '@/services/fileAccess/siteHost';
import {
  ExternalLinkDialogFooter,
  ExternalLinkDialogHeader,
  ExternalSourceSection,
  ManualLinkForm,
  RelationFields,
  buildManualExternalLinkSubmission,
  externalAnchorInputValue,
  externalLinkDialogDocumentIsCurrent,
  type Direction,
  type PickedSourceFile,
  type RelType,
} from './externalLink';

export { buildManualExternalLinkSubmission, externalAnchorInputValue, externalLinkDialogDocumentIsCurrent };

/**
 * Externe (cross-project) koppeling toevoegen. Twee routes in één dialoog:
 *  1. Kies een RECENT bestand of *Bronbestand kiezen…* → we lezen het ALLEEN-LEZEN in (geen document-open)
 *     en tonen de taaklijst → kies taak + relType + lag; het anker leest automatisch de juiste
 *     brontaak-datum (start/finish per richting+relType). Op de desktop geeft de kiezer een pad (zoals een
 *     recent bestand); in de browser zonder host leest de app het gekozen bestand meteen, zonder pad: de
 *     koppeling herkent haar bron dan op project-id, en Chromium onthoudt het handvat (stap 1.8).
 *     Draait de app op een site (een host met opslag, stap 1.9), dan is de bronroute *Project op de site*: de
 *     app vraagt de host om de lijst (`list`, "dezelfde map"), de planner kiest een project en daarna een taak.
 *     De app leest de bron met `open(id)` alleen-lezen; de koppeling krijgt het site-id, geen pad.
 *  2. HANDMATIG (fallback): plak project-id/taak-id + een ankerdatum — werkt ook zonder bronbestand
 *     (en in de web-build waar bestand-lezen niet kan).
 */
export function ExternalLinkDialog({ taskId, linkId, onClose }: { taskId: string; linkId?: string; onClose: () => void }) {
  const { t } = useTranslation('task');
  const { t: tCommon } = useTranslation('common');
  const recentFiles = useAppStore((s) => s.recentFiles);
  const activeDocumentId = useAppStore((s) => s.activeDocumentId);
  const openedDocumentId = useRef(activeDocumentId).current;
  const tasks = useAppStore((s) => s.tasks);
  const calendar = useAppStore((s) => s.calendar);
  const calendars = useAppStore((s) => s.calendars);

  const parseExternalSource = useAppStore((s) => s.parseExternalSource);
  const chooseExternalSourceFile = useAppStore((s) => s.chooseExternalSourceFile);
  const listExternalSiteSources = useAppStore((s) => s.listExternalSiteSources);
  const parseExternalSiteSource = useAppStore((s) => s.parseExternalSiteSource);
  const addExternalLink = useAppStore((s) => s.addExternalLink);
  const updateExternalLink = useAppStore((s) => s.updateExternalLink);
  const existing = tasks.find(task => task.id === taskId)?.externalLinks?.find(link => link.id === linkId);
  const ownerTask = tasks.find(task => task.id === taskId);
  const ownerHourMode = !!ownerTask
    && isHourModeCalendar(effectiveCalendarOf(ownerTask, calendar, calendars));

  // Gekozen paden (desktop, *Bronbestand kiezen…*) die niet in de recente bestanden staan.
  const [chosenPaths, setChosenPaths] = useState<string[]>([]);
  // Alleen pad-refs zijn read-only te parsen (parseExternalSource is Tauri-only).
  const recent = useMemo(
    () => [
      ...recentFiles.flatMap((e) => (e.ref.kind === 'path' ? [{ id: e.id, name: e.name, path: e.ref.path }] : [])),
      ...chosenPaths
        .filter(path => !recentFiles.some(e => e.ref.kind === 'path' && e.ref.path === path))
        .map(path => ({ id: `chosen:${path}`, name: path.split(/[\\/]/).pop() || path, path })),
    ],
    [recentFiles, chosenPaths],
  );
  // *Bronbestand kiezen…* (stap 1.8): op de desktop altijd; in de browser alleen zonder host. Met een host
  // komt de bron van de site (stap 1.9).
  const canChooseFile = isTauri() || !siteStorageAvailable();
  // Stap 1.9: met een host komt de bron van de site. Vastgelegd bij het openen van de dialoog.
  const [siteMode] = useState(() => !isTauri() && siteStorageAvailable());
  // De projecten op de site: `undefined` = wordt geladen, `null` = de site gaf geen lijst.
  const [siteFiles, setSiteFiles] = useState<SiteFileInfo[] | null | undefined>(undefined);
  useEffect(() => {
    if (!siteMode) return;
    let cancelled = false;
    void listExternalSiteSources().then((files) => { if (!cancelled) setSiteFiles(files); });
    return () => { cancelled = true; };
  }, [listExternalSiteSources, siteMode]);

  const [direction, setDirection] = useState<Direction>(existing?.direction ?? 'predecessor');
  const [relType, setRelType] = useState<RelType>(existing?.relType ?? 'FS');
  const lagShown = useLagShown();
  const [initialLagText] = useState<string>(
    () => (existing
      ? formatExternalLagShort(existing, parseableHourSuffix(tCommon('duration.suffixHour')), lagShown.external(taskId))
      : '0d'),
  );
  const [lag, setLag] = useState<string>(initialLagText);
  const existingRecentPath = existing?.sourceRef.filePath
    && recent.some(file => file.path === existing.sourceRef.filePath);
  const [plannings] = useState(() => {
    const state = useAppStore.getState();
    return otherPlanningsOf(state, state.activeDocumentId, state.getOpenDocumentPayloads());
  });
  const [existingRelation] = useState(() => (existing ? planningRelationLookup(useAppStore.getState().ifcxReferences?.planningRelations)(existing) : undefined));
  const [planningId, setPlanningId] = useState<string>(() => (existingRelation
    ? plannings.find(planning => planning.source.projectId === existing?.sourceRef.projectId)?.id ?? '' : ''));
  const chosenPlanning = plannings.find(planning => planning.id === planningId);
  const [manual, setManual] = useState<boolean>(() => !planningId && !existingRecentPath && !(siteMode && existing?.sourceRef.siteFileId));
  const modeInited = useRef(false);
  useEffect(() => {
    if (modeInited.current) return;
    if (existing) { modeInited.current = true; return; }
    if (recent.length > 0 || siteMode || plannings.length > 0) { setManual(false); modeInited.current = true; }
  }, [existing, recent.length, siteMode, plannings.length]);
  const sourceTabEnabled = recent.length > 0 || canChooseFile || siteMode || plannings.length > 0;

  // Bron-route
  const [sourceFile, setSourceFile] = useState<string>(existing?.sourceRef.filePath ?? '');
  const [loading, setLoading] = useState<boolean>(false);
  const [readSource, setSource] = useState<ExternalSourceRead | null>(null);
  const [sourceTaskId, setSourceTaskId] = useState<string>('');
  // Een bestand dat de planner in de browser koos: al gelezen, zonder pad, met het handvat (Chromium).
  const [picked, setPicked] = useState<PickedSourceFile | null>(null);
  const [choosing, setChoosing] = useState(false);
  const [chooseFailed, setChooseFailed] = useState(false);
  // Een project op de site (stap 1.9): het site-id en de gelezen bron.
  const [siteFileId, setSiteFileId] = useState<string>(siteMode ? existing?.sourceRef.siteFileId ?? '' : '');
  const [siteSource, setSiteSource] = useState<ExternalSourceRead | null>(null);
  const [siteLoading, setSiteLoading] = useState(false);
  const [siteReadFailed, setSiteReadFailed] = useState(false);
  const source = chosenPlanning?.source ?? picked?.source ?? (siteMode ? siteSource : readSource);

  const chooseFile = () => {
    setChooseFailed(false);
    setChoosing(true);
    void chooseExternalSourceFile(buildImportLabels(tCommon)).then((chosen) => {
      setChoosing(false);
      if (!externalLinkDialogDocumentIsCurrent(openedDocumentId, useAppStore.getState().activeDocumentId)) return;
      if (chosen.kind === 'failed') {
        setChooseFailed(true);
        if (!isTauri()) {
          setPicked(null);
          setSourceFile('');
          setSource(null);
          setSourceTaskId('');
        }
        return;
      }
      if (chosen.kind === 'path') {
        setPicked(null);
        setChosenPaths(paths => (paths.includes(chosen.filePath) ? paths : [...paths, chosen.filePath]));
        setSourceFile(chosen.filePath);
        return;
      }
      if (chosen.kind === 'file') {
        setPicked(chosen);
        setSourceTaskId(chosen.source.tasks.some(task => task.id === existing?.sourceRef.taskId)
          ? existing!.sourceRef.taskId
          : chosen.source.tasks[0]?.id ?? '');
      }
    });
  };

  useEffect(() => {
    if (!externalLinkDialogDocumentIsCurrent(openedDocumentId, activeDocumentId)) onClose();
  }, [activeDocumentId, onClose, openedDocumentId]);

  // Handmatige fallback
  const [manualProjectId, setManualProjectId] = useState<string>(existing?.sourceRef.projectId ?? '');
  const [manualTaskId, setManualTaskId] = useState<string>(existing?.sourceRef.taskId ?? '');
  const [manualTaskName, setManualTaskName] = useState<string>(existing?.sourceRef.taskName ?? '');
  const [manualAnchor, setManualAnchor] = useState<string>(() => externalAnchorInputValue(
    existing?.anchorDate ?? '', ownerHourMode,
  ));
  const [manualAnchorTouched, setManualAnchorTouched] = useState(false);
  const updateManualAnchor = (value: string) => {
    setManualAnchor(value);
    setManualAnchorTouched(true);
  };
  useEffect(() => {
    if (manualAnchorTouched) return;
    setManualAnchor(current => externalAnchorInputValue(existing?.anchorDate ?? current, ownerHourMode));
  }, [existing?.anchorDate, manualAnchorTouched, ownerHourMode]);

  useEffect(() => {
    let cancelled = false;
    // Een andere keuze: de vorige bron geldt niet meer (review #859 ronde 1). Anders bleef *Koppeling toevoegen*
    // met de vorige bron, taak en het vorige anker beschikbaar zolang de nieuwe bron gelezen werd.
    setSource(null);
    if (picked) { setLoading(false); return; }
    if (manual || !sourceFile) { setSourceTaskId(''); setLoading(false); return; }
    setLoading(true);
    void parseExternalSource(sourceFile, buildImportLabels(tCommon)).then((res) => {
      if (cancelled || !externalLinkDialogDocumentIsCurrent(
        openedDocumentId,
        useAppStore.getState().activeDocumentId,
      )) return;
      setSource(res);
      setSourceTaskId(res?.tasks.some(task => task.id === existing?.sourceRef.taskId)
        ? existing!.sourceRef.taskId
        : res?.tasks[0]?.id ?? '');
      setLoading(false);
    });
    return () => { cancelled = true; };
  }, [existing, manual, openedDocumentId, parseExternalSource, picked, sourceFile, tCommon]);

  useEffect(() => {
    let cancelled = false;
    setSiteReadFailed(false);
    // Een andere keuze: de vorige bron geldt niet meer (zie het effect hierboven).
    setSiteSource(null);
    if (!siteMode || manual || !siteFileId) { setSiteLoading(false); return; }
    setSiteLoading(true);
    void parseExternalSiteSource(siteFileId, buildImportLabels(tCommon)).then((res) => {
      if (cancelled || !externalLinkDialogDocumentIsCurrent(openedDocumentId, useAppStore.getState().activeDocumentId)) return;
      setSiteLoading(false);
      setSiteSource(res);
      setSiteReadFailed(!res);
      setSourceTaskId(res?.tasks.some(task => task.id === existing?.sourceRef.taskId)
        ? existing!.sourceRef.taskId
        : res?.tasks[0]?.id ?? '');
    });
    return () => { cancelled = true; };
  }, [existing, manual, openedDocumentId, parseExternalSiteSource, siteFileId, siteMode, tCommon]);
  // De bestaande bron van deze koppeling staat in de keuzelijst, ook als de site haar niet meer noemt.
  const siteOptions = useMemo(() => {
    const files = (siteFiles ?? []).map(file => ({ id: file.id, name: file.name }));
    const own = existing?.sourceRef.siteFileId;
    if (own && !files.some(file => file.id === own)) {
      files.unshift({ id: own, name: existing.sourceRef.projectName || own });
    }
    return files;
  }, [existing, siteFiles]);

  const srcTask = source?.tasks.find((x) => x.id === sourceTaskId) ?? null;
  // De gelezen bron hoort bij de keuze van nu, en er wordt niets meer gelezen of gekozen (review #859 ronde 1):
  // een gekozen bestand (browser), het gekozen project op de site, of het gekozen pad.
  const sourceIsCurrent = chosenPlanning ? true : !loading && !choosing && !siteLoading && (picked
    ? source === picked.source
    : siteMode ? source?.siteFileId === siteFileId : source?.filePath === sourceFile);
  // Hetzelfde anker als "Bron vernieuwen" (`sourceAnchorDate`): een rekendatum, niet de getoonde
  // start; voor een externe opvolger de laatst toelaatbare datum van de brontaak.
  const browserSourceMode = !manual && !siteMode && !isTauri();
  const anchorPreview = srcTask ? sourceAnchorDate({ direction, relType }, srcTask, source ?? undefined) : browserSourceMode ? '' : manualAnchor;

  const parsedLag = existing && sameExternalLagInput(lag, initialLagText) ? externalLagOf(existing) : parseExternalLagInput(lag);
  const originalSide = existing ? externalSourceSide(existing.direction, existing.relType) : null;
  const sideChanged = originalSide !== null && originalSide !== externalSourceSide(direction, relType);
  const manualIdentityChanged = !!existing
    && (existing.sourceRef.projectId !== manualProjectId.trim()
      || existing.sourceRef.taskId !== manualTaskId.trim());
  const canAdd = !!ownerTask && (!linkId || !!existing) && parsedLag !== null && (manual
    ? manualProjectId.trim() !== '' && manualTaskId.trim() !== '' && manualAnchor.trim() !== ''
      && ((!sideChanged && !manualIdentityChanged) || manualAnchorTouched)
    : !!srcTask && sourceIsCurrent);
  const hourMode = ownerHourMode;

  /** Bewaart de koppeling en sluit; `false` = niets bewaard (dan blijft de dialoog open). */
  const submit = (): boolean => {
    if (!externalLinkDialogDocumentIsCurrent(
      openedDocumentId,
      useAppStore.getState().activeDocumentId,
    )) {
      onClose();
      return false;
    }
    if (!canAdd) return false;
    if (!parsedLag) return false;
    const link: Omit<ExternalLink, 'id'> = manual
      ? buildManualExternalLinkSubmission({
          existing, direction, relType, lag: parsedLag,
          projectId: manualProjectId, taskId: manualTaskId, taskName: manualTaskName,
          anchor: manualAnchor, anchorTouched: manualAnchorTouched,
        })
      : {
          direction, relType, ...parsedLag, anchorDate: anchorPreview,
          sourceRef: {
            projectId: source!.projectId,
            projectName: source!.projectName,
            taskId: srcTask!.id,
            taskName: srcTask!.name,
            // Een bron uit de browser heeft geen pad: de koppeling herkent haar op project-id (stap 1.8).
            ...(source!.filePath ? { filePath: source!.filePath } : {}),
            // Een bron op de site: het vaste id op de site, geen pad (stap 1.9).
            ...(source!.siteFileId ? { siteFileId: source!.siteFileId } : {}),
          },
          sourceMissing: false,
          // Herkomst (keuze 4): het anker komt uit deze versie van het bronbestand.
          ...(source!.version !== undefined ? { sourceVersion: source!.version } : {}),
          ...(source!.readAt !== undefined ? { anchorReadAt: source!.readAt } : {}),
        };
    const relation = !manual && chosenPlanning && srcTask
      ? relationToTaskOf(chosenPlanning.payload, srcTask.id, existingRelation?.sequence ?? crypto.randomUUID()) ?? undefined : undefined;
    if (linkId) {
      if (!existing || !updateExternalLink(taskId, linkId, link, relation)) return false;
    } else addExternalLink(taskId, link, relation);
    // Chromium: het handvat onder het project-id van de bron, voor later verversen en het vangnet.
    if (!manual && picked) void picked.rememberHandle();
    onClose();
    return true;
  };

  return (
    <Dialog
      onCancel={onClose}
      onConfirm={submit}
      panelClassName="bg-surface border border-border rounded-[14px] shadow-[var(--shadow-pop)] w-[460px] max-h-[88vh] flex flex-col overflow-hidden"
      panelProps={{ 'data-testid': 'external-link-dialog' }}
    >
        <ExternalLinkDialogHeader onClose={onClose} submit={submit} />

        <div className="flex-1 overflow-y-auto p-4 flex flex-col gap-3 text-small leading-4">
          {/* Bron vs handmatig */}
          <div className="flex gap-2">
            <button
              className={`btn btn--sm flex-1 ${!manual ? 'btn--primary' : ''}`}
              disabled={!sourceTabEnabled}
              onClick={() => setManual(false)}
              style={{ fontWeight: 600, opacity: !sourceTabEnabled ? 0.5 : undefined }}
              data-ops-external-source-tab
            >{siteMode ? t('externalLinks.siteProject') : t('externalLinks.sourceFile')}</button>
            <button
              className={`btn btn--sm flex-1 ${manual ? 'btn--primary' : ''}`}
              onClick={() => setManual(true)}
              style={{ fontWeight: 600 }}
            >{t('externalLinks.manualTitle')}</button>
          </div>

          {!manual && (
            <ExternalSourceSection
              recent={recent}
              picked={picked}
              sourceFile={sourceFile}
              plannings={plannings.map(planning => ({ id: planning.id, name: planning.source.projectName }))}
              planningId={planningId}
              onSelectPlanning={(id) => {
                setPlanningId(id);
                const tasksOfPlanning = plannings.find(planning => planning.id === id)?.source.tasks ?? [];
                setSourceTaskId(tasksOfPlanning.some(task => task.id === existing?.sourceRef.taskId) ? existing!.sourceRef.taskId : tasksOfPlanning[0]?.id ?? '');
              }}
              onSelectRecent={(path) => { setPlanningId(''); setPicked(null); setChooseFailed(false); setSourceFile(path); }}
              siteMode={siteMode}
              siteFileId={siteFileId}
              onSiteFileIdChange={(id) => { setPlanningId(''); setSiteFileId(id); }}
              siteFiles={siteFiles}
              siteOptions={siteOptions}
              siteReadFailed={siteReadFailed}
              canChooseFile={canChooseFile}
              choosing={choosing}
              onChooseFile={() => { setPlanningId(''); chooseFile(); }}
              chooseFailed={chooseFailed}
              loading={loading}
              siteLoading={siteLoading}
              source={source}
              sourceTaskId={sourceTaskId}
              onSourceTaskIdChange={setSourceTaskId}
            />
          )}

          {manual && (
            <ManualLinkForm
              manualProjectId={manualProjectId}
              manualTaskId={manualTaskId}
              manualTaskName={manualTaskName}
              manualAnchor={manualAnchor}
              hourMode={hourMode}
              sideChanged={sideChanged}
              manualAnchorTouched={manualAnchorTouched}
              onProjectIdChange={setManualProjectId}
              onTaskIdChange={setManualTaskId}
              onTaskNameChange={setManualTaskName}
              onAnchorChange={updateManualAnchor}
            />
          )}

          <RelationFields
            direction={direction}
            relType={relType}
            lag={lag}
            anchorPreview={anchorPreview}
            manual={manual}
            onDirectionChange={setDirection}
            onRelTypeChange={setRelType}
            onLagChange={setLag}
          />
        </div>

        <ExternalLinkDialogFooter onClose={onClose} onSubmit={submit} canAdd={canAdd} isExisting={!!existing} />
    </Dialog>
  );
}
