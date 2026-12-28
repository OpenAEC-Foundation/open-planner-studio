import type { IfcxModelReferences, IfcxPlanningRelation } from '@/services/ifc/ifcx/modelReferences';
import { hasForeignContent, type IfcSource } from '@/services/ifc/foreign/ifcSource';
import { sourceScanPending, type ScannedDocuments } from './documentSource';
import { splitIfcSchemaPatch } from './ifcSchemaChoice';
import type { Project } from '@/types/project';
import type { Sequence } from '@/types/sequence';
import { clampProjectStartAnchors } from '@/engine/scheduler/projectStartAnchorClamp';
import { effectiveSchedulingOptions } from '@/engine/scheduler/conventions/registry';
import { settleDefaultWorkRuleSwitch, type DefaultWorkRuleSwitchState } from './defaultWorkRuleSwitch';
import type { DocumentPayload, TargetFingerprint } from './documentContract';
import type { IfcxSource } from '@/services/ifc/ifcx/ifcxSource';
import { isDraft, original } from 'immer';
import { continueIfcxModel } from '@/services/ifc/ifcxModelSession';

export type ClearableProjectKey = 'statusDate' | 'progressMode' | 'defaultWorkRule';

export interface ProjectPatchOutcome {
  clampedAnchors: number;
  measureChangedTaskIds: string[];
}

export function applyProjectPatch(
  s: DefaultWorkRuleSwitchState & ScannedDocuments & { sequences: Sequence[]; taskTypesVisible: boolean; ifcSource?: IfcSource | null },
  updates: Partial<Project>,
  clear: readonly ClearableProjectKey[] = [],
): ProjectPatchOutcome {
  const prevStartDate = s.project.startDate;
  const previousDefault = s.project.defaultWorkRule;
  const metadata = hasForeignContent(s.ifcSource) || sourceScanPending(s) ? splitIfcSchemaPatch(updates, s.project).rest : updates;
  Object.assign(s.project, metadata);
  for (const key of clear) delete s.project[key];
  s.project.modifiedAt = new Date().toISOString();
  if (updates.defaultWorkRule !== undefined) s.taskTypesVisible = true;
  const measureChangedTaskIds = settleDefaultWorkRuleSwitch(s, previousDefault);
  const clampedAnchors = typeof updates.startDate !== 'string' ? 0 : clampProjectStartAnchors({
    tasks: s.tasks, sequences: s.sequences, calendar: s.calendar, calendars: s.calendars,
    prevStartDate, nextStartDate: updates.startDate,
    workdayDurationMeasure: effectiveSchedulingOptions(s.project).workdayDurationMeasure === true,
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

export function setIfcxSource(s: { ifcxSource?: IfcxSource | null }, source: IfcxSource): void {
  s.ifcxSource = source;
}

export function clearProjectDirty(s: { isDirty: boolean }): void {
  s.isDirty = false;
}

export function setProjectAutoSave(s: Pick<DocumentPayload, 'autoSaveToFile' | 'autoSaveStart'>, enabled: boolean): void {
  s.autoSaveToFile = enabled;
  if (enabled && s.autoSaveStart === 'off') s.autoSaveStart = 'on';
}

export function relateToOtherPlanning(s: { ifcxReferences: IfcxModelReferences | null }, linkId: string, relation: IfcxPlanningRelation): void {
  const references = s.ifcxReferences && isDraft(s.ifcxReferences) ? original(s.ifcxReferences)! : s.ifcxReferences;
  const related = { ...references, planningRelations: { ...references?.planningRelations, [linkId]: relation } };
  if (references) continueIfcxModel(references, related);
  s.ifcxReferences = related;
}
