import { companyNameIssue } from '@/components/companyWorkspace/CompanyName';
import { useLabel } from '@/components/companyWorkspace/controls';
import { useCompanyResources } from '@/components/companyWorkspace/state';
import { forwardRef, useCallback, useEffect, useImperativeHandle, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { hasForeignContent } from '@/services/ifc/foreign/ifcSource';
import { sourceScanPending } from '@/state/documentSource';
import { useAppStore } from '@/state/appStore';
import { useTranslation } from 'react-i18next';
import { Icon } from '@/components/icons';
import { Select } from '@/components/common/Select';
import { DateTextInput } from '@/components/common/DateTextInput';
import { localTodayIso } from '@/utils/dateUtils';
import { PROJECT_TEMPLATES, templatePhases, buildGeneratedCalendar, type TemplateKey } from '@/utils/projectTemplates';
import { CalendarGeneratorFields } from '@/components/dialogs/CalendarGeneratorFields';
import { ProjectFinishAdvice } from './ProjectFinishAdvice';
import { SchedulingProfileSection } from '@/components/settings/SchedulingProfileSection';
import { hasValidProfileName, sameSettings, type SchedulingSettingsDraft } from '@/state/schedulingProfileDraft';
import { projectInfoPatch } from '@/state/projectInfoPatch';
import { defaultTaskMeasureLocked } from '@/state/newTaskMeasure';
import { BUILT_IN_PROFILE_BRANDS, profileBrand } from '@/state/schedulingProfileNotice';
import { projectIfcSchema, type IfcSchemaId, type ProjectContact, type ProjectLogo } from '@/types/project';
import { isEmptyHouseStyle, parseHouseStyle, sameHouseStyle, type HouseStyle } from '@/utils/houseStyle';
import { saveHouseStyle } from '@/utils/settingsStore';
import { applySetting } from './applySetting';
import { HouseStyleEditor } from './HouseStyleEditor';
import { HouseStyleImport } from './HouseStyleImport';
import { DEFAULT_WORK_RULE, WORK_RULES, type WorkRule } from '@/types/workRule';
import { computeGenerateSpan, type HolidayGenParams } from '@/engine/calendar/generateCalendarHolidays';
import type { HolidayCountry } from '@/engine/calendar/holidays';
import { WIZARD_PRESETS, SHIFT_PRESET_LABEL, shiftPresetPatch, type ShiftPresetKey } from '@/utils/shiftPresets';

type WizardCalendarState = Omit<HolidayGenParams, 'country'> & { country: HolidayCountry | 'none' | 'custom' };

const DEFAULT_WIZARD_CALENDAR: WizardCalendarState = {
  country: 'NL', region: undefined, bouwvak: 'geen',
};

const NEW_COMPANY_OPTION = '__new__';

interface MetaDraft {
  name: string; description: string; author: string; company: string;
  startDate: string; endDate: string; defaultTaskDurationUnit: 'days' | 'hours';
  defaultWorkRule: WorkRule;
  ifcSchema: IfcSchemaId;
  showContractWeeks: boolean;
  contractStartDate: string;
  anchorsFromOpenDocuments: boolean;
  contact: ProjectContact | undefined;
  logo: ProjectLogo | undefined;
}
const META_KEYS = ['name', 'description', 'author', 'company', 'startDate', 'endDate', 'showContractWeeks', 'contractStartDate', 'defaultTaskDurationUnit', 'defaultWorkRule', 'ifcSchema', 'anchorsFromOpenDocuments', 'contact', 'logo'] as const satisfies readonly (keyof MetaDraft)[];

export interface ProjectInfoPanelContentHandle {
  submit: (options?: ProjectInfoSubmitOptions) => boolean;
  discard: () => void;
}

interface ProjectInfoSubmitOptions {
  skipDone?: boolean;
}

interface ProjectInfoPanelContentProps {
  mode: 'wizard' | 'edit';
  onDone: () => void;
  autoFocusName?: boolean;
  onValidityChange?: (valid: boolean) => void;
  onDirtyChange?: (dirty: boolean) => void;
}

export const ProjectInfoPanelContent = forwardRef<ProjectInfoPanelContentHandle, ProjectInfoPanelContentProps>(
  function ProjectInfoPanelContent({ mode, onDone, autoFocusName, onValidityChange, onDirtyChange }, ref) {
    const isNew = mode === 'wizard';
    const { t: tMenu } = useTranslation('menu');
    const { t: tCommon } = useTranslation('common');
    const { t: tTask } = useTranslation('task');
    const project = useAppStore(s => s.project);
    const ifcSource = useAppStore(s => s.ifcSource);
    const scanPending = useAppStore(s => sourceScanPending(s));
    const schemaLocked = !isNew && (hasForeignContent(ifcSource) || scanPending);
    const fileFormat = useAppStore(s => s.fileFormat);
    const activeDocumentId = useAppStore(s => s.activeDocumentId);
    const activeRibbonTab = useAppStore(s => s.ui.activeRibbonTab);
    const createNewProject = useAppStore(s => s.createNewProject);
    const setUI = useAppStore(s => s.setUI);
    const applyProjectInfo = useAppStore(s => s.applyProjectInfo);

    const appHouseStyle = useAppStore(s => s.ui.houseStyle);
    const [name, setName] = useState(isNew ? '' : project.name);
    const [description, setDescription] = useState(isNew ? '' : project.description);
    const [author, setAuthor] = useState(isNew ? '' : project.author);
    const [company, setCompany] = useState(isNew ? appHouseStyle.company ?? '' : project.company);
    const [contact, setContact] = useState<ProjectContact | undefined>(isNew ? appHouseStyle.contact : project.contact);
    const [logo, setLogo] = useState<ProjectLogo | undefined>(isNew ? appHouseStyle.logo : project.logo);
    const [houseStyleInitiallyOpen] = useState(() => !isEmptyHouseStyle({ contact, logo }));
    const [startDate, setStartDate] = useState(isNew ? localTodayIso() : project.startDate);
    const [showContractWeeks, setShowContractWeeks] = useState(!isNew && !!project.showContractWeeks);
    const [contractStartDate, setContractStartDate] = useState(isNew ? '' : project.contractStartDate ?? '');
    const [contractDateValid, setContractDateValid] = useState(true);
    const [endDate, setEndDate] = useState(isNew ? '' : project.endDate);
    const [draftRevision, setDraftRevision] = useState(0);
    const [startReset, setStartReset] = useState(0);
    const [validStart, setValidStart] = useState(true);
    const [validEnd, setValidEnd] = useState(true);
    const [defaultTaskDurationUnit, setDefaultTaskDurationUnit] = useState<'days' | 'hours'>(
      isNew ? 'days' : (project.defaultTaskDurationUnit ?? 'days'),
    );
    const [defaultWorkRule, setDefaultWorkRule] = useState<WorkRule>(project.defaultWorkRule ?? DEFAULT_WORK_RULE);
    const [ifcSchema, setIfcSchema] = useState<IfcSchemaId>(projectIfcSchema(isNew ? {} : project));
    const [anchorsFromOpenDocuments, setAnchorsFromOpenDocuments] = useState(!isNew && !!project.anchorsFromOpenDocuments);
    const [scheduling, setSchedulingRaw] = useState<SchedulingSettingsDraft>(
      isNew ? { profile: undefined, options: undefined }
        : { profile: project.schedulingProfile, options: project.schedulingOptions },
    );
    const constructionMode = useAppStore(s => s.ui.constructionMode);
    const [calState, setCalState] = useState<WizardCalendarState>(() =>
      constructionMode
        ? DEFAULT_WIZARD_CALENDAR
        : { country: 'none', region: undefined, bouwvak: 'geen' },
    );
    const [template, setTemplate] = useState<TemplateKey>('empty');
    const companies = useAppStore(s => s.companies);
    const defaultCompanyId = useAppStore(s => s.defaultCompanyId);
    const bindProjectToCompany = useAppStore(s => s.bindProjectToCompany);
    const unbindProject = useAppStore(s => s.unbindProject);
    const addCompany = useAppStore(s => s.addCompany);
    const companyMode = useCompanyResources();
    const l = useLabel();
    const [linkedCompanyId, setLinkedCompanyId] = useState<string>(isNew ? defaultCompanyId : (project.companyId ?? ''));
    const [companyTouched, setCompanyTouched] = useState(false);
    const [creatingCompany, setCreatingCompany] = useState(false);
    const [pendingNewCompany, setPendingNewCompany] = useState(false);
    const [newCompanyName, setNewCompanyName] = useState('');
    const [shiftPreset, setShiftPreset] = useState<ShiftPresetKey>('day');
    const [calcTouched, setCalcTouched] = useState(false);
    const measureLocked = defaultTaskMeasureLocked({ schedulingProfile: scheduling.profile, schedulingOptions: scheduling.options });
    const setScheduling = (next: SchedulingSettingsDraft) => {
      setCalcTouched(true);
      setSchedulingRaw(next);
    };

    const resetDraftFromProject = useCallback(() => {
      const p = useAppStore.getState().project;
      setName(p.name);
      setDescription(p.description);
      setAuthor(p.author);
      setCompany(p.company);
      setContact(p.contact);
      setLogo(p.logo);
      setStartDate(p.startDate);
      setEndDate(p.endDate);
      setValidStart(true);
      setValidEnd(true);
      setShowContractWeeks(!!p.showContractWeeks);
      setContractStartDate(p.contractStartDate ?? '');
      setContractDateValid(true);
      setDraftRevision(value => value + 1);
      setDefaultTaskDurationUnit(p.defaultTaskDurationUnit ?? 'days');
      setDefaultWorkRule(p.defaultWorkRule ?? DEFAULT_WORK_RULE);
      setIfcSchema(projectIfcSchema(p));
      setAnchorsFromOpenDocuments(!!p.anchorsFromOpenDocuments);
      setSchedulingRaw({ profile: p.schedulingProfile, options: p.schedulingOptions });
      setCalcTouched(false);
      setStoreChangedUnderDraft(false);
      setLinkedCompanyId(p.companyId ?? '');
      setCompanyTouched(false);
      setCreatingCompany(false);
      setPendingNewCompany(false);
      setNewCompanyName('');
    }, []);

    const storeScheduling = useMemo<SchedulingSettingsDraft>(
      () => ({ profile: project.schedulingProfile, options: project.schedulingOptions }),
      [project.schedulingProfile, project.schedulingOptions],
    );
    const storeMeta = useMemo<MetaDraft>(() => ({
      name: project.name, description: project.description, author: project.author, company: project.company,
      startDate: project.startDate, endDate: project.endDate,
      showContractWeeks: !!project.showContractWeeks, contractStartDate: project.contractStartDate ?? '',
      defaultTaskDurationUnit: project.defaultTaskDurationUnit ?? 'days',
      defaultWorkRule: project.defaultWorkRule ?? DEFAULT_WORK_RULE,
      ifcSchema: projectIfcSchema({ ifcSchema: project.ifcSchema }),
      anchorsFromOpenDocuments: !!project.anchorsFromOpenDocuments,
      contact: project.contact, logo: project.logo,
    }), [project.name, project.description, project.author, project.company, project.startDate, project.endDate, project.showContractWeeks, project.contractStartDate,
      project.defaultTaskDurationUnit, project.defaultWorkRule, project.ifcSchema, project.anchorsFromOpenDocuments,
      project.contact, project.logo]);
    const draftMeta = useMemo<MetaDraft>(
      () => ({
        name, description, author, company, startDate, endDate, showContractWeeks, contractStartDate, defaultTaskDurationUnit, defaultWorkRule, ifcSchema,
        anchorsFromOpenDocuments, contact, logo,
      }),
      [name, description, author, company, startDate, endDate, showContractWeeks, contractStartDate, defaultTaskDurationUnit, defaultWorkRule, ifcSchema,
        anchorsFromOpenDocuments, contact, logo],
    );
    const metaSetters = useMemo<Record<keyof MetaDraft, (value: never) => void>>(() => ({
      name: setName, description: setDescription, author: setAuthor, company: setCompany,
      startDate: setStartDate, endDate: setEndDate, showContractWeeks: setShowContractWeeks,
      contractStartDate: setContractStartDate, defaultTaskDurationUnit: setDefaultTaskDurationUnit,
      defaultWorkRule: setDefaultWorkRule,
      ifcSchema: setIfcSchema, anchorsFromOpenDocuments: setAnchorsFromOpenDocuments,
      contact: setContact, logo: setLogo,
    }), []);
    const [storeChangedUnderDraft, setStoreChangedUnderDraft] = useState(false);

    const seenStoreRef = useRef({ docId: activeDocumentId, meta: storeMeta, scheduling: storeScheduling });
    useLayoutEffect(() => {
      if (isNew) return;
      const seen = seenStoreRef.current;
      if (activeDocumentId !== seen.docId) {
        seenStoreRef.current = { docId: activeDocumentId, meta: storeMeta, scheduling: storeScheduling };
        resetDraftFromProject();
        return;
      }
      if (seen.meta !== storeMeta) {
        const previous = seen.meta;
        seenStoreRef.current = { ...seenStoreRef.current, meta: storeMeta };
        for (const key of META_KEYS) {
          if (previous[key] !== storeMeta[key] && draftMeta[key] === previous[key]) (metaSetters[key] as (value: MetaDraft[typeof key]) => void)(storeMeta[key]);
        }
      }
      if (seen.scheduling !== storeScheduling) {
        const previous = seen.scheduling;
        seenStoreRef.current = { ...seenStoreRef.current, scheduling: storeScheduling };
        if (!calcTouched || sameSettings(previous, scheduling) || sameSettings(storeScheduling, scheduling)) {
          setSchedulingRaw(storeScheduling);
          setCalcTouched(false);
          setStoreChangedUnderDraft(false);
        } else {
          setStoreChangedUnderDraft(true);
        }
        return;
      }
      if (storeChangedUnderDraft && sameSettings(storeScheduling, scheduling)) setStoreChangedUnderDraft(false);
    }, [isNew, activeDocumentId, storeMeta, storeScheduling, storeChangedUnderDraft, scheduling, calcTouched, draftMeta,
      metaSetters, resetDraftFromProject]);


    const calSpan = useMemo(() => computeGenerateSpan(startDate || endDate, endDate || undefined), [startDate, endDate]);

    const invalidContractDate = showContractWeeks && !!contractStartDate && !contractDateValid;
    const newCompanyIssue = companyMode && pendingNewCompany ? companyNameIssue(newCompanyName, companies, l) : undefined;
    const draftValid = !newCompanyIssue && hasValidProfileName(scheduling.profile) && validStart && validEnd && !invalidContractDate
      && (!isNew || !!startDate || !!endDate);
    useEffect(() => { onValidityChange?.(draftValid); }, [draftValid, onValidityChange]);

    const dirty = !isNew && (
      !validStart || !validEnd || invalidContractDate || Object.keys(projectInfoPatch(project, draftMeta)).length > 0
      || (calcTouched && !sameSettings({ profile: project.schedulingProfile, options: project.schedulingOptions }, scheduling))
      || pendingNewCompany
      || (companyTouched && linkedCompanyId !== (project.companyId ?? ''))
    );
    useEffect(() => { onDirtyChange?.(dirty); }, [dirty, onDirtyChange]);
    useEffect(() => () => { onDirtyChange?.(false); }, [onDirtyChange]);

    const handleSubmit = (options?: ProjectInfoSubmitOptions): boolean => {
      if (!draftValid) return false;
      let effectiveLinkedCompanyId = linkedCompanyId;
      let effectiveCompanyTouched = companyTouched;
      if (pendingNewCompany) {
        const createdId = addCompany(newCompanyName.trim() || tCommon('companyLibrary.newCompany'));
        effectiveLinkedCompanyId = createdId;
        effectiveCompanyTouched = true;
        setPendingNewCompany(false);
        setCreatingCompany(false);
        setLinkedCompanyId(createdId);
      }

      if (isNew) {
        const isCustom = calState.country === 'custom';
        const calendarName = tCommon(constructionMode
          ? 'calendar.defaultConstructionName'
          : 'calendar.defaultStandardName');
        const calendar = isCustom
          ? buildGeneratedCalendar({ country: 'none', bouwvak: 'geen' }, calSpan, calendarName)
          : buildGeneratedCalendar(calState as HolidayGenParams, calSpan, calendarName);
        if (shiftPreset !== 'day') {
          const patch = shiftPresetPatch(shiftPreset);
          calendar.workTime = patch.workTime;
          calendar.shift = patch.shift;
          calendar.workDays = patch.workDays;
          calendar.workStartHour = patch.workStartHour;
          calendar.workEndHour = patch.workEndHour;
          calendar.hoursPerDay = patch.hoursPerDay;
        }
        const linkedCompany = companyMode && effectiveLinkedCompanyId
          ? useAppStore.getState().companies.find(c => c.id === effectiveLinkedCompanyId)
          : undefined;
        createNewProject({
          name, description, author,
          company: linkedCompany?.style ? linkedCompany.name : company,
          contact: linkedCompany?.style ? linkedCompany.style.contact : contact,
          logo: linkedCompany?.style ? linkedCompany.style.logo : logo,
          startDate, endDate, showContractWeeks, contractStartDate,
          calendar,
          phaseNames: templatePhases(template, tMenu),
          defaultTaskDurationUnit: defaultTaskDurationUnit,
          schedulingProfile: scheduling.profile,
          schedulingOptions: scheduling.options,
        });
        if (effectiveLinkedCompanyId) {
          bindProjectToCompany(effectiveLinkedCompanyId);
          if (useAppStore.getState().computeRecognition().some(c => c.suggestedPoolId)) {
            useAppStore.getState().setUI({ showLibraryLinkDialog: true });
          }
        }
        setUI({
          showNewProjectDialog: false,
          ...(isCustom ? { showCalendarDialog: true } : {}),
          ...(activeRibbonTab === 'file' ? { activeRibbonTab: 'start' as const } : {}),
        });
      } else {
        applyProjectInfo(
          projectInfoPatch(project, draftMeta),
          calcTouched ? scheduling : undefined,
        );
        if (effectiveCompanyTouched) {
          const prevCompany = project.companyId ?? '';
          if (effectiveLinkedCompanyId !== prevCompany) {
            if (effectiveLinkedCompanyId) {
              bindProjectToCompany(effectiveLinkedCompanyId);
              if (useAppStore.getState().computeRecognition().some(c => c.suggestedPoolId)) {
                useAppStore.getState().setUI({ showLibraryLinkDialog: true });
              }
            } else {
              unbindProject();
            }
          }
        }
      }
      if (!options?.skipDone) onDone();
      return true;
    };

    useImperativeHandle(ref, () => ({ submit: handleSubmit, discard: resetDraftFromProject }));

    const inputCls =
      'px-2 py-1.5 bg-surface border-[1.5px] border-[var(--theme-control-border)] rounded-[8px] text-text-primary focus:outline-none focus:border-accent focus:shadow-[0_0_0_3px_rgba(217,119,6,0.2)] transition-[border-color,box-shadow]';

    const templateLabel: Record<TemplateKey, string> = {
      empty: tMenu('newProject.tmplEmpty'),
      woningbouw: tMenu('newProject.tmplWoningbouw'),
      utiliteit: tMenu('newProject.tmplUtiliteit'),
    };
    const templateOptions = PROJECT_TEMPLATES
      .filter(t => constructionMode || t.key === 'empty')
      .map(t => ({ value: t.key, label: templateLabel[t.key] }));

    const draftHouseStyle: HouseStyle = { company, contact, logo };
    const normalizedDraftHouseStyle = parseHouseStyle(draftHouseStyle) ?? {};
    const applyHouseStyleDraft = (next: HouseStyle) => {
      setCompany(next.company ?? '');
      setContact(next.contact);
      setLogo(next.logo);
    };

    const handleCompanySelectChange = (value: string) => {
      if (value === NEW_COMPANY_OPTION) {
        setCreatingCompany(true);
        setPendingNewCompany(true);
        setNewCompanyName('');
        return;
      }
      setCompanyTouched(true);
      setCreatingCompany(false);
      setPendingNewCompany(false);
      setLinkedCompanyId(value);
    };
    const cancelNewCompany = () => {
      setCreatingCompany(false);
      setPendingNewCompany(false);
      setNewCompanyName('');
    };
    const confirmNewCompany = () => {
      if (newCompanyIssue) return;
      setCreatingCompany(false);
      setCompanyTouched(true);
    };

    return (
      <div className="flex flex-col gap-3 text-small leading-4" data-ops-project-info-panel>
        <div className="flex flex-col gap-1">
          <label className="text-text-secondary font-medium">{tMenu('projectInfo.name')}</label>
          <input data-ops-project-name value={name} onChange={e => setName(e.target.value)} placeholder={tCommon('project.untitled')} className={inputCls} autoFocus={autoFocusName} />
        </div>

        <div className="flex flex-col gap-1">
          <label className="text-text-secondary font-medium">{tMenu('projectInfo.description')}</label>
          <textarea value={description} onChange={e => setDescription(e.target.value)} rows={2} className={`${inputCls} resize-none`} />
        </div>

        <div className="grid grid-cols-2 gap-3">
          <div className="flex flex-col gap-1">
            <label className="text-text-secondary font-medium">{tMenu('projectInfo.author')}</label>
            <input value={author} onChange={e => setAuthor(e.target.value)} className={inputCls} />
          </div>
          <div className="flex flex-col gap-1">
            <label className="text-text-secondary font-medium">{companyMode ? l('linkedCompany') : tCommon('companyLibrary.linkedCompany')}</label>
            <select
              value={(creatingCompany || pendingNewCompany) ? NEW_COMPANY_OPTION : linkedCompanyId}
              onChange={e => handleCompanySelectChange(e.target.value)}
              className={inputCls}
              data-ops-project-company-select
            >
              <option value="">{companyMode ? l('noCompanyLinked') : tCommon('companyLibrary.noCompanyLinked')}</option>
              {companies.map(c => <option key={c.id} value={c.id}>{c.name}</option>)}
              <option value={NEW_COMPANY_OPTION}>{companyMode ? l('newCompanyLabelLabel') : tCommon('companyLibrary.addNewOption')}</option>
            </select>
            {creatingCompany && (
              <div className="flex items-center gap-1.5 mt-1">
                <input
                  value={newCompanyName}
                  onChange={e => setNewCompanyName(e.target.value)}
                  onKeyDown={e => {
                    if (e.key === 'Enter') { e.preventDefault(); e.stopPropagation(); confirmNewCompany(); }
                    else if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); cancelNewCompany(); }
                  }}
                  placeholder={companyMode ? l('companyName') : tCommon('companyLibrary.newCompany')}
                  aria-label={companyMode ? l('companyName') : tCommon('companyLibrary.companyName')}
                  aria-invalid={!!newCompanyIssue && !!newCompanyName}
                  className={inputCls}
                  autoFocus
                  data-ops-project-new-company-name
                />
                <button
                  type="button"
                  onClick={confirmNewCompany}
                  disabled={!!newCompanyIssue}
                  className="p-1 hover:bg-surface-hover rounded-[6px] shrink-0"
                  title={tCommon('ok')}
                  data-ops-project-new-company-confirm
                >
                  <Icon id="input.confirm-draft" size={14} />
                </button>
                <button
                  type="button"
                  onClick={cancelNewCompany}
                  className="p-1 hover:bg-surface-hover rounded-[6px] shrink-0"
                  title={tCommon('cancel')}
                  data-ops-project-new-company-cancel
                >
                  <Icon id="ui.close" size={14} />
                </button>
              </div>
            )}
            {newCompanyIssue && newCompanyName && <span role="alert">{newCompanyIssue}</span>}
            {pendingNewCompany && !creatingCompany && (
              <div className="flex items-center gap-1.5 mt-1 text-text-secondary">
                <span data-ops-project-new-company-pending>{newCompanyName.trim() || tCommon('companyLibrary.newCompany')}</span>
                <button
                  type="button"
                  onClick={() => setCreatingCompany(true)}
                  className="p-1 hover:bg-surface-hover rounded-[6px] shrink-0"
                  title={tCommon('companyLibrary.editItem')}
                >
                  <Icon id="object.rename" size={12} />
                </button>
                <button
                  type="button"
                  onClick={cancelNewCompany}
                  className="p-1 hover:bg-surface-hover rounded-[6px] shrink-0"
                  title={tCommon('cancel')}
                >
                  <Icon id="ui.close" size={12} />
                </button>
              </div>
            )}
          </div>
        </div>

        {companyMode && !pendingNewCompany && companies.some(c => c.id === linkedCompanyId && c.style) ?
          <p className="settings-hint">{l('thisProjectUsesTheLinkedCompany')}</p> : <>
        <div className="flex flex-col gap-1">
          <label className="text-text-secondary font-medium">{companyMode ? l('companyNameOnReport') : tCommon('houseStyle.company')}</label>
          <input value={company} onChange={e => setCompany(e.target.value)} className={inputCls} data-ops-project-company />
          <p className="settings-hint">{companyMode ? l('thisNameIsAlsoSavedIn') : tCommon('houseStyle.companyHint')}</p>
        </div>

        <details className="flex flex-col gap-2" data-ops-project-house-style open={houseStyleInitiallyOpen}
          onKeyDown={e => { if (e.key === 'Enter' && enterActivatesItself(e.target)) e.stopPropagation(); }}>
          <summary className="text-text-secondary font-medium cursor-pointer">{tCommon('houseStyle.section')}</summary>
          <div className="flex flex-col gap-3 pt-2">
            <HouseStyleImport key={activeDocumentId} current={normalizedDraftHouseStyle} onApply={applyHouseStyleDraft} />
            <HouseStyleEditor value={draftHouseStyle} onChange={applyHouseStyleDraft} scope="project" />
            {!isNew && !companyMode && (
              <div className="flex items-center gap-2 flex-wrap">
                <button type="button" className="btn btn--secondary btn--sm" disabled={isEmptyHouseStyle(appHouseStyle) || sameHouseStyle(appHouseStyle, normalizedDraftHouseStyle)}
                  onClick={() => applyHouseStyleDraft(appHouseStyle)} data-ops-house-style-use-default>
                  {tCommon('houseStyle.useAppDefault')}
                </button>
                <button type="button" className="btn btn--secondary btn--sm" disabled={sameHouseStyle(appHouseStyle, normalizedDraftHouseStyle)}
                  onClick={() => applySetting('houseStyle', normalizedDraftHouseStyle, saveHouseStyle)} data-ops-house-style-make-default>
                  {tCommon('houseStyle.makeAppDefault')}
                </button>
              </div>
            )}
            <p className="settings-hint">{companyMode ? l('theseDetailsBelongToThisProject') : tCommon(isNew ? 'houseStyle.wizardHint' : 'houseStyle.projectHint')}</p>
          </div>
        </details></>}

        <div key={draftRevision} className="grid grid-cols-2 gap-3">
          <div className="flex flex-col gap-1">
            <label className="text-text-secondary font-medium">{tMenu('projectInfo.startDate')}</label>
            <div className="flex items-center gap-1">
              <DateTextInput key={startReset} value={startDate} onCommit={setStartDate} onDraftValidChange={setValidStart}
                className={inputCls} commitMode="live" ariaLabel={tMenu('projectInfo.startDate')} />
              {isNew && (
                <button type="button" className="p-1 hover:bg-surface-hover rounded-[6px] shrink-0 disabled:opacity-50" disabled={!startDate && validStart}
                  title={tMenu('projectInfo.finish.clear')} aria-label={tMenu('projectInfo.finish.clear')}
                  onKeyDown={e => { if (e.key === 'Enter') e.stopPropagation(); }}
                  onClick={() => { setStartDate(''); setStartReset(n => n + 1); }}>
                  <Icon id="ui.close" size={14} />
                </button>
              )}
            </div>
          </div>
          <div className="flex flex-col gap-1">
            <label className="text-text-secondary font-medium">{tMenu('projectInfo.endDate')}</label>
            <DateTextInput value={endDate} onCommit={setEndDate} onDraftValidChange={setValidEnd} className={inputCls} commitMode="live" ariaLabel={tMenu('projectInfo.endDate')} />
          </div>
        </div>

        {isNew && <p className="settings-hint">{tMenu('projectInfo.finish.wizard')}</p>}
        {endDate && validEnd && <p className="settings-hint">{tMenu('projectInfo.finish.target')}</p>}
        {!isNew && endDate && validStart && validEnd && (
          <ProjectFinishAdvice startDate={startDate} endDate={endDate} onChoose={setStartDate}
            settingsChanged={!sameSettings(storeScheduling, scheduling) || defaultWorkRule !== storeMeta.defaultWorkRule} />
        )}

        <div className="flex flex-col gap-2">
          <label className="flex items-center gap-1.5">
            <input type="checkbox" className="accent-accent" checked={showContractWeeks}
              onChange={e => setShowContractWeeks(e.target.checked)} />
            {tMenu('projectInfo.showContractWeeks')}
          </label>
          {showContractWeeks && (
            <>
              <div className="grid grid-cols-2 items-end gap-3">
                <div className="flex flex-col gap-1">
                  <label className="text-text-secondary font-medium">{tMenu('projectInfo.contractStartDate')}</label>
                  <DateTextInput key={`${draftRevision}-${contractStartDate ? 'fixed' : 'linked'}`} className={inputCls}
                    value={contractStartDate || startDate} disabled={!contractStartDate}
                    onCommit={setContractStartDate} onDraftValidChange={setContractDateValid}
                    ariaLabel={tMenu('projectInfo.contractStartDate')} required commitMode="live" />
                </div>
                <label className="flex items-center gap-1.5 py-1.5">
                  <input type="checkbox" className="accent-accent" checked={!contractStartDate}
                    onChange={e => setContractStartDate(e.target.checked ? '' : startDate.slice(0, 10) || localTodayIso())} />
                  {tMenu('projectInfo.followProjectStart')}
                </label>
              </div>
              <p className="settings-hint">{tMenu('projectInfo.contractWeeksHint')}</p>
            </>
          )}
        </div>

        <div className="flex flex-col gap-1" data-ops-default-task-measure>
          <label className="text-text-secondary font-medium">
            {tCommon('settings.defaultTaskDurationUnit')}
          </label>
          <Select
            aria-label={tCommon('settings.defaultTaskDurationUnit')}
            value={measureLocked ? 'hours' : defaultTaskDurationUnit}
            onChange={value => setDefaultTaskDurationUnit(value as 'days' | 'hours')}
            disabled={measureLocked}
            options={[
              { value: 'days', label: tCommon('settings.defaultTaskDurationUnitDays') },
              { value: 'hours', label: tCommon('settings.defaultTaskDurationUnitHours') },
            ]}
          />
          <p className="settings-hint">
            {measureLocked
              ? tCommon('settings.defaultTaskDurationUnitLocked', {
                profile: scheduling.profile ? profileBrand(scheduling.profile) : BUILT_IN_PROFILE_BRANDS.ops,
              })
              : tCommon('settings.defaultTaskDurationUnitHint')}
          </p>
        </div>

        {!isNew && (
          <div className="flex flex-col gap-1" data-ops-default-work-rule>
            <label className="text-text-secondary font-medium">{tMenu('projectInfo.defaultWorkRule')}</label>
            <Select
              aria-label={tMenu('projectInfo.defaultWorkRule')}
              value={defaultWorkRule}
              onChange={value => setDefaultWorkRule(value as WorkRule)}
              options={WORK_RULES.map(rule => ({ value: rule, label: tTask(`workRule.${rule}`) }))}
            />
            <p className="settings-hint">{tMenu('projectInfo.defaultWorkRuleHint')}</p>
          </div>
        )}

        {!isNew && (
          <div className="flex flex-col gap-1" data-ops-project-file-type={fileFormat}>
            <label className="text-text-secondary font-medium">{tMenu('ifcx.projectInfo.fileType')}</label>
            <Select
              aria-label={tMenu('ifcx.projectInfo.fileType')}
              disabled
              value={fileFormat}
              onChange={() => {}}
              options={[{ value: 'ifc', label: 'IFC' }, { value: 'ifcx', label: 'IFCX' }]}
            />
            <p className="settings-hint">{tMenu('ifcx.projectInfo.fileTypeHint')}</p>
          </div>
        )}

        {!isNew && (
          <div className="flex flex-col gap-1" data-ops-project-ifc-schema>
            <label className="text-text-secondary font-medium">{tMenu('projectInfo.ifcSchema.label')}</label>
            <Select
              aria-label={tMenu('projectInfo.ifcSchema.label')}
              disabled={schemaLocked}
              value={schemaLocked ? ifcSource?.schemaName ?? ifcSchema : ifcSchema}
              valueLabel={schemaLocked ? ifcSource?.schemaName ?? ifcSchema : undefined}
              onChange={value => setIfcSchema(value as IfcSchemaId)}
              options={[
                { value: 'IFC4X3_ADD2', label: tMenu('projectInfo.ifcSchema.optionIfc4x3Add2') },
                { value: 'IFC4X3', label: tMenu('projectInfo.ifcSchema.optionIfc4x3') },
                { value: 'IFC4', label: tMenu('projectInfo.ifcSchema.optionIfc4') },
              ]}
            />
            {schemaLocked && <p className="text-caption text-text-secondary">{tMenu('projectInfo.ifcSchema.foreignLocked')}</p>}
            {fileFormat === 'ifcx' && <p className="settings-hint" data-ops-project-ifc-schema-ifcx>{tMenu('ifcx.projectInfo.schemaForIfcx')}</p>}
          </div>
        )}

        {!isNew && (
          <div className="flex flex-col gap-1" data-ops-project-anchors-from-open>
            <label className="flex items-center gap-1.5">
              <input type="checkbox" className="accent-accent" checked={anchorsFromOpenDocuments}
                onChange={e => setAnchorsFromOpenDocuments(e.target.checked)} data-ops-project-anchors-from-open-input />
              {tMenu('projectInfo.anchorsFromOpenDocuments')}
            </label>
            <p className="settings-hint">{tMenu('projectInfo.anchorsFromOpenDocumentsHint')}</p>
          </div>
        )}

        {isNew && (
          <>
            <div className="flex flex-col gap-1">
              <label className="text-text-secondary font-medium">{tMenu('newProject.template')}</label>
              <Select aria-label={tMenu('newProject.template')} value={template}
                onChange={v => setTemplate(v as TemplateKey)} options={templateOptions} />
            </div>

            <div className="flex flex-col gap-1">
              <label className="text-text-secondary font-medium">{tCommon('calendar.worktime.shiftPreset')}</label>
              <Select aria-label={tCommon('calendar.worktime.shiftPreset')} value={shiftPreset}
                onChange={v => setShiftPreset(v as ShiftPresetKey)}
                options={WIZARD_PRESETS.map(k => ({ value: k, label: tCommon(SHIFT_PRESET_LABEL[k]) }))} />
            </div>

            <div className="h-px" style={{ background: 'var(--theme-border-light)' }} />
            <span className="text-text-secondary font-medium">{tMenu('wizard.calendar.country')}</span>
            <CalendarGeneratorFields
              value={calState}
              onChange={patch => setCalState(s => ({ ...s, ...patch }))}
              fromYear={calSpan.from}
              toYear={calSpan.to}
              noneLabel={tMenu('wizard.calendar.none')}
              extraCountryOptions={[{ value: 'custom', label: tMenu('wizard.calendar.custom') }]}
            />
          </>
        )}

        {storeChangedUnderDraft && dirty && (
          <div className="alert alert--warning" role="status" data-ops-scheduling-store-changed>
            {tCommon('schedulingProfile.storeChangedUnderDraft', { apply: tCommon('apply') })}
          </div>
        )}
        <SchedulingProfileSection mode={isNew ? 'wizard' : 'edit'} value={scheduling} onChange={setScheduling} />
      </div>
    );
  },
);

function enterActivatesItself(target: EventTarget): boolean {
  return target instanceof HTMLButtonElement || (target instanceof HTMLElement && target.tagName === 'SUMMARY');
}
