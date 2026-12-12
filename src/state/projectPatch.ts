import { hasForeignContent, type IfcSource } from '@/services/ifc/foreign/ifcSource';
import { sourceScanPending } from './documentSource';
import type { AppState } from './appStoreFactory';
import { splitIfcSchemaPatch } from './ifcSchemaChoice';
import type { Project } from '@/types/project';
import type { Sequence } from '@/types/sequence';
import { clampProjectStartAnchors } from '@/engine/scheduler/projectStartAnchorClamp';
import { settleDefaultWorkRuleSwitch, type DefaultWorkRuleSwitchState } from './defaultWorkRuleSwitch';
import type { TargetFingerprint } from './documentContract';

export type ClearableProjectKey = 'statusDate' | 'progressMode' | 'defaultWorkRule';

export interface ProjectPatchOutcome {
  clampedAnchors: number;
  measureChangedTaskIds: string[];
}

export function applyProjectPatch(
  s: DefaultWorkRuleSwitchState & Pick<AppState, 'activeDocumentId' | 'documents'> & { sequences: Sequence[]; taskTypesVisible: boolean; ifcSource?: IfcSource | null },
  updates: Partial<Project>,
  clear: readonly ClearableProjectKey[] = [],
): ProjectPatchOutcome {
  const prevStartDate = s.project.startDate;
  const previousDefault = s.project.defaultWorkRule;
  const metadata = hasForeignContent(s.ifcSource) || sourceScanPending(s) ? splitIfcSchemaPatch(updates, s.project).rest : updates;
  if (prevStartDate && metadata.startDate === '') {
    const entry = s.documents.find(d => d.id === s.activeDocumentId);
    if (entry) delete entry.finishSeed;
  }
  Object.assign(s.project, metadata);
  for (const key of clear) delete s.project[key];
  s.project.modifiedAt = new Date().toISOString();
  if (updates.defaultWorkRule !== undefined) s.taskTypesVisible = true;
  const measureChangedTaskIds = settleDefaultWorkRuleSwitch(s, previousDefault);
  const clampedAnchors = typeof updates.startDate !== 'string' ? 0 : clampProjectStartAnchors({
    tasks: s.tasks, sequences: s.sequences, calendar: s.calendar, calendars: s.calendars,
    prevStartDate, nextStartDate: updates.startDate,
  });
  return { clampedAnchors, measureChangedTaskIds };
}

export function touchProjectStatusDate(s: { project: Pick<Project, 'statusDate' | 'modifiedAt'> }, date: string): void {
  s.project.statusDate = date;
  s.project.modifiedAt = new Date().toISOString();
}

export function setTaskTypesVisible(s: { taskTypesVisible: boolean }, visible: boolean): void {
  s.taskTypesVisible = visible;
}

export function clearKnownTargetFingerprint(s: { knownTargetFingerprint: TargetFingerprint | null }): void {
  s.knownTargetFingerprint = null;
}

export function setKnownTargetFingerprint(s: { knownTargetFingerprint: TargetFingerprint | null }, fingerprint: TargetFingerprint | null): void {
  s.knownTargetFingerprint = fingerprint;
}

export function clearProjectDirty(s: { isDirty: boolean }): void {
  s.isDirty = false;
}

export function setProjectAutoSave(s: { autoSaveToFile: boolean }, enabled: boolean): void {
  s.autoSaveToFile = enabled;
}
