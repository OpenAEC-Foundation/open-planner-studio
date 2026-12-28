import { isDeepStrictEqual } from 'node:util';
import { readIFC } from '@/services/ifc/ifcReader';
import { ifcGuid128, ifcObjectSeed, writeIFC, type IfcObjectKind, type WriteIFCInput } from '@/services/ifc/ifcWriter';
import { DEFAULT_CALENDAR_ID } from '@/engine/calendar/defaultCalendar';
import { readIfcx, writeIfcx, writeIfcxWithChoices, type IfcxImportResult } from '@/services/ifc/ifcx';
import { IfcxReadError, IfcxWriteRefusedError } from '@/services/ifc/ifcx/ifcxErrors';
import { readOwnPartOfIfcx } from '@/services/ifc/ifcx/ifcxReader';
import { intendedGlobalIds } from '@/services/ifc/ifcx/identity';
import { recordedFieldsOf, unrecordedOf } from '@/services/ifc/ifcx/recordedFields';
import { normalizeComparedBaselines } from '@/types/baseline';
import { projectForWbsRoundTrip } from '@/utils/wbs';
import { hasOwn, isRecord } from '@/utils/guards';
import { ownFileFor } from '@/services/ifc/ifcx/ownFile';
import { filePlanning } from '@/services/ifc/ifcx/ifcxWriter';
import { linkedElements } from '@/services/ifc/ifcx/linkedElements';
import { LATEST_PROFILE_VERSION } from '@/services/ifc/ifcx/profile';
import { serializeIfcx, type IfcxFileForm } from '@/services/ifc/ifcx/projection';
import { hourTaskScheduleDuration } from '@/utils/taskDuration';
import { hourRemainingDays } from '@/engine/taskMutationRules';
import type { TaskTime } from '@/types/task';
import { resolveCalendar } from '@/engine/scheduler/resolveCalendar';
import type { ImportResult } from '@/services/importTypes';
import { syncProjectCalendar } from '@/state/syncProjectCalendar';
import { buildWriteIFCInput, type IFCSaveSource } from '@/state/ifcSaveInput';
import { payloadFromImport } from '@/state/documentContract';
import { prepareLoadedPayload } from '@/state/documentActivation';

export const CLOCK = new Date('2026-11-24T08:00:00.000Z');

const [major, minor] = LATEST_PROFILE_VERSION.split('.').map(Number);
export const NEXT_MINOR_PROFILE = `${major}.${minor + 1}.0`;
export const NEXT_MAJOR_PROFILE = `${major + 1}.0.0`;
export const FUTURE_PROFILES = [NEXT_MINOR_PROFILE, `${major}.${minor + 2}.0`, NEXT_MAJOR_PROFILE] as const;

export const encode = (text: string) => new TextEncoder().encode(text);

export function stepRoundtrip(input: WriteIFCInput): ImportResult {
  const { createdAt, modifiedAt } = input.project;
  return readIFC(writeIFC(input), {}, { projectTimestampFallback: { createdAt, modifiedAt } });
}

export function stepGlobalId(kind: IfcObjectKind, id: string, projectId: string): string {
  const seed = ifcObjectSeed(kind, id);
  return ifcGuid128(kind === 'cal' && id === DEFAULT_CALENDAR_ID ? `${seed}@${projectId}` : seed);
}

export function withFilledGlobalIds<T extends ImportResult | WriteIFCInput>(step: T): T {
  const ifcGlobalIds: Record<string, string> = { ...step.ifcGlobalIds };
  const objects: [IfcObjectKind, string][] = [
    ['proj', step.project.id], ['wp', step.project.id], ['ws', step.project.id],
    ...[step.calendar, ...(step.resourceCalendars ?? [])].map(calendar => ['cal', calendar.id] as [IfcObjectKind, string]),
    ...step.tasks.map(task => ['task', task.id] as [IfcObjectKind, string]),
    ...step.sequences.map(sequence => ['seq', sequence.id] as [IfcObjectKind, string]),
    ...step.resources.map(resource => ['res', resource.id] as [IfcObjectKind, string]),
    ...(step.baselines ?? []).map(baseline => ['bl', baseline.id] as [IfcObjectKind, string]),
  ];
  for (const [kind, id] of objects) {
    const seed = ifcObjectSeed(kind, id);
    if (!ifcGlobalIds[seed]) ifcGlobalIds[seed] = stepGlobalId(kind, id, step.project.id);
  }
  return { ...step, ifcGlobalIds };
}

export function stepReopened(input: WriteIFCInput): ImportResult {
  const step = withFilledGlobalIds(stepRoundtrip(input));
  const recordedFields = Object.fromEntries(step.tasks.map(task => {
    const kept = step.recordedFields?.[task.id] ?? [];
    const named = input.recordedFields?.[task.id];
    return [task.id, named === undefined ? kept : kept.filter(key => named.includes(key))];
  }));
  return { ...step, recordedFields };
}

export function openedAsStep(input: WriteIFCInput): IfcxImportResult {
  const reading = stepReopened(input);
  const { writeMode, minuteModelPending, ...loaded } = buildWriteIFCInput(payloadFromImport(structuredClone(reading), null), 'planOnly');
  const { milestonesAtDayEnd, ...facts } = reading;
  return { ...facts, ...loaded, ...(minuteModelPending ? { minuteModelPending } : {}), recordedFields: reading.recordedFields };
}

export function comparableModel(value: unknown): unknown {
  if (Object.is(value, -0)) return 0;
  if (value instanceof Set || value instanceof Map) return [...value].map(comparableModel);
  if (Array.isArray(value)) return value.map(comparableModel);
  if (typeof value === 'object' && value !== null) {
    return Object.fromEntries(Object.entries(value).filter(([, item]) => item !== undefined).map(([key, item]) => [key, comparableModel(item)]));
  }
  return value;
}

const ASSIGNMENT_ID_NOT_COMPARED = 'het toewijzings-id staat buiten de vergelijking (aanvulling op R6)';

function withoutAssignmentIds(model: ImportResult): ImportResult {
  const ifcGlobalIds = model.ifcGlobalIds && Object.fromEntries(Object.entries(model.ifcGlobalIds).filter(([seed]) => !seed.startsWith('asgn:')));
  return {
    ...model, assignments: model.assignments.map(assignment => ({ ...assignment, id: ASSIGNMENT_ID_NOT_COMPARED })),
    ...(ifcGlobalIds ? { ifcGlobalIds } : {}),
  };
}

export function modelDifferences(expected: ImportResult, actual: ImportResult, limit = 5): string[] {
  const left = comparableModel(withoutAssignmentIds(expected)), right = comparableModel(withoutAssignmentIds(actual));
  if (isDeepStrictEqual(left, right)) return [];
  const named: string[] = [];
  pathDifferences(left, right, '', named, limit);
  return named.length > 0 ? named : ['een verschil zonder pad'];
}

function pathDifferences(left: unknown, right: unknown, path: string, out: string[], limit: number): void {
  if (out.length >= limit || isDeepStrictEqual(left, right)) return;
  if (Array.isArray(left) && Array.isArray(right)) {
    if (left.length !== right.length) { out.push(`${path}: ${left.length} → ${right.length} items`); return; }
    left.forEach((item, i) => pathDifferences(item, right[i], `${path}[${i}]`, out, limit));
    return;
  }
  if (isRecord(left) && isRecord(right)) {
    for (const key of new Set([...Object.keys(left), ...Object.keys(right)])) pathDifferences(left[key], right[key], path ? `${path}.${key}` : key, out, limit);
    return;
  }
  const shown = (value: unknown) => (value === undefined ? 'afwezig' : JSON.stringify(value) ?? String(value)).slice(0, 80);
  out.push(`${path}: ${shown(left)} → ${shown(right)}`);
}

export function stepToIfcxDifferences(step: ImportResult, ifcx: ImportResult, limit = 5): string[] {
  const { ifcSchemaUnconfirmed, ...project } = step.project;
  return modelDifferences({ ...step, project }, ifcx, limit);
}

export const projectionOf = (model: ImportResult, writtenAt: Date, form?: IfcxFileForm) =>
  serializeIfcx(ownFileFor(model, writtenAt, undefined, undefined, undefined, form).document);

export const OLDER_FORM: IfcxFileForm = { imports: [], beforeSchemaImport: true, beforePlanningMembership: true, layout: 'legacy' };

export const olderIfcx = (input: Parameters<typeof writeIfcx>[0], writtenAt: Date) => projectionOf(filePlanning(input), writtenAt, OLDER_FORM);

export const timestampOf = (text: string) => new Date(String(documentOf(text).header.timestamp));

export function documentOf(text: string): { header: Record<string, unknown>; imports: unknown[]; schemas: Record<string, unknown>; data: { path: string; attributes: Record<string, Record<string, unknown>> }[] } {
  return JSON.parse(text);
}

export type Attempt<T> = { ok: true; value: T } | { ok: false; error: unknown };

export function attempt<T>(action: () => T): Attempt<T> {
  try { return { ok: true, value: action() }; } catch (error) { return { ok: false, error }; }
}

export function publicRouteProblems(name: string, input: WriteIFCInput, text: string): string[] {
  const back = attempt(() => readIfcx(encode(text)));
  if (!back.ok) return [`${name}: opent niet: ${String(back.error).slice(0, 200)}`];
  const problems: string[] = [];
  const { literalCalendarIds } = writeIfcxWithChoices(structuredClone(input), CLOCK);
  const lost = documentDifferences(input, back.value, literalCalendarIds);
  if (lost.length > 0) problems.push(`${name}: deel 1: niet de planning van het document: ${lost.join('; ')}`);
  if (projectionOf(back.value, timestampOf(text)) !== text) problems.push(`${name}: deel 2: het bestand is niet de projectie van de gelezen planning`);
  const again = attempt(() => writeIfcx(back.value, timestampOf(text)));
  if (!again.ok) return [...problems, `${name}: de tweede opslag weigert: ${String(again.error).slice(0, 200)}`];
  if (again.value !== text) problems.push(`${name}: de tweede opslag geeft een ander bestand`);
  return problems;
}

export function saveInputViaApp(result: ImportResult): WriteIFCInput {
  const source = {
    ...result, calendars: [...(result.resourceCalendars ?? [])], minuteModelPending: false,
    ifcGlobalIds: result.ifcGlobalIds ?? null, ifcLiteralCalendarIds: null, ifcSource: null,
    activityCodeTypes: result.activityCodeTypes ?? [], customFieldDefs: result.customFieldDefs ?? [],
    customTaskTypes: result.customTaskTypes ?? [], baselines: result.baselines ?? [], activeBaselineId: result.activeBaselineId ?? null,
    comparedBaselineIds: result.comparedBaselineIds ?? [null, null],
  } as unknown as IFCSaveSource;
  syncProjectCalendar(source);
  return buildWriteIFCInput(source, 'planOnly');
}

type Model = Record<string, any>;
type Given = Model;
const isPlain = (value: unknown): value is Model => typeof value === 'object' && value !== null && !Array.isArray(value);
const empty = (value: unknown): boolean => value === undefined || value === null || value === '' || value === false
  || (Array.isArray(value) && value.length === 0) || (isPlain(value) && Object.values(value).every(empty));

function differences(left: unknown, right: unknown, path: string, out: string[]): void {
  if (out.length >= 5 || Object.is(left, right) || (left === 0 && right === 0) || (empty(left) && empty(right))) return;
  if (Array.isArray(left) && Array.isArray(right) && left.length === right.length) {
    left.forEach((item, index) => differences(item, right[index], `${path}[${index}]`, out));
    return;
  }
  if (isPlain(left) && isPlain(right)) {
    for (const key of new Set([...Object.keys(left), ...Object.keys(right)])) differences(left[key], right[key], path ? `${path}.${key}` : key, out);
    return;
  }
  const shown = (value: unknown) => (JSON.stringify(value) ?? String(value)).slice(0, 80);
  out.push(`${path}: ${shown(left)} → ${shown(right)}`);
}

const RECALCULATION_CACHE_KEYS = ['calculatedFromStart', 'floatPath', 'interferingFloat', 'isNearCritical', 'progressBeforeRecalculation'];
const PROFILE_DEFAULTS: Record<string, unknown> = { priority: 500, durationType: 'WORKTIME', completion: 0, unitsPerDay: 1, curve: 'UNIFORM', lagDays: 0 };

function withDefaults(object: Model, defaults: Model = PROFILE_DEFAULTS): Model {
  const out = { ...object };
  for (const [key, value] of Object.entries(defaults)) if (hasOwn(out, key) && out[key] === value) delete out[key];
  return out;
}

const finite = (value: unknown): value is number => typeof value === 'number' && Number.isFinite(value);

function effectiveLag(days: unknown, minutes: unknown, percent: unknown): Model | undefined {
  if (finite(percent)) return { percent };
  if (finite(minutes)) return minutes !== 0 ? { minutes } : undefined;
  if (finite(days) && days !== 0) return { days };
  return undefined;
}

function asDocument(model: Model, guidOf: (kind: string, id: string) => string | undefined, literal: readonly string[]): Model {
  const calendarKey = (id: string | null | undefined) => (id == null ? undefined : id === model.calendar.id ? 'project' : guidOf('cal', id) ?? `?${id}`);
  const resourceKey = (id: string) => guidOf('res', id) ?? `?${id}`;
  const resourceIds = new Set<string>((model.resources ?? []).map((resource: Model) => resource.id));
  const recorded = model.recordedFields as Record<string, string[]> | undefined;
  const withheld = model.withheldTaskTimeFields as Record<string, string[]> | undefined;
  const { ifcSchemaUnconfirmed: _question, ...ownProject } = projectForWbsRoundTrip(model.project, model.tasks);
  const leveling = ownProject.schedulingOptions?.leveling;
  const project = { ...ownProject, calendarId: 'project', ...(leveling?.resources ? { schedulingOptions: { ...ownProject.schedulingOptions, leveling: {
    ...leveling, resources: leveling.resources.map((entry: Model) => (resourceIds.has(entry.resourceId) ? { ...entry, resourceId: resourceKey(entry.resourceId) } : entry)),
  } } } : {}) };
  const byGuid = (kind: string, items: Model[], shape: (item: Model) => Model) =>
    Object.fromEntries(items.map(item => [guidOf(kind, item.id) ?? `?${item.id}`, shape(item)]));
  const assignmentsByTask = new Map<string, Model[]>();
  for (const assignment of model.assignments ?? []) {
    const { id: _id, ...rest } = withDefaults(assignment);
    const list = assignmentsByTask.get(assignment.taskId) ?? [];
    list.push({ ...rest, resourceId: resourceKey(assignment.resourceId) });
    assignmentsByTask.set(assignment.taskId, list);
  }
  const library = (model.resourceCalendars ?? []).filter((calendar: Model) => calendar.id !== model.calendar.id);
  const calendarIds = new Set<string>([model.calendar.id, ...library.map((calendar: Model) => calendar.id)]);
  const knownCalendar = (id: string | null | undefined) => (id && calendarIds.has(id) ? id : undefined);
  const taskIds = new Set<string>(model.tasks.map((task: Model) => task.id));
  const parentOf = new Map<string, string>();
  for (const task of model.tasks) for (const child of task.childIds ?? []) if (taskIds.has(child)) parentOf.set(child, task.id);
  const baselineIds = new Set<string>((model.baselines ?? []).map((baseline: Model) => baseline.id));
  const activeBaselineId = baselineIds.has(model.activeBaselineId) ? model.activeBaselineId : null;
  return {
    project,
    calendar: { ...model.calendar, id: undefined },
    library: byGuid('cal', library, ({ id: _id, ...calendar }) => calendar),
    tasks: Object.fromEntries(model.tasks.map((task: Model) => {
      const { resourceIds: _derived, status: _status, calendarId, parentId: _parent, childIds, ...rest } = withDefaults(task);
      const time = withDefaults(task.time);
      for (const key of RECALCULATION_CACHE_KEYS) delete time[key];
      if (time.durationUnit === 'hours' && time.durationMinutes !== undefined) {
        time.scheduleDuration ??= hourTaskScheduleDuration(time.durationMinutes, resolveCalendar(task.calendarId, library, model.calendar));
      }
      if (time.durationUnit === 'hours' && time.remainingMinutes !== undefined) time.remainingTime ??= hourRemainingDays(time as TaskTime, time.remainingMinutes);
      for (const key of ['scheduleDuration', 'remainingTime']) if (Object.is(time[key], -0)) time[key] = 0;
      const named = recorded && hasOwn(recorded, task.id) ? recorded[task.id] : undefined;
      const held = withheld && hasOwn(withheld, task.id) ? withheld[task.id] : [];
      if (rest.timephasedContours) {
        rest.timephasedContours = rest.timephasedContours.map((contour: Model) =>
          (contour.resourceId !== undefined && resourceIds.has(contour.resourceId) ? { ...contour, resourceId: resourceKey(contour.resourceId) } : contour));
      }
      if (rest.timephasedDurationWalks) {
        rest.timephasedDurationWalks = rest.timephasedDurationWalks.map((walk: Model) => ({ ...walk, resourceCalendarId: calendarKey(walk.resourceCalendarId) }));
      }
      return [task.id, { ...rest, time, calendar: calendarKey(knownCalendar(calendarId)),
        parent: parentOf.get(task.id), children: [...new Set<string>(childIds)].filter(child => taskIds.has(child)),
        recorded: recordedFieldsOf(task as never, [...unrecordedOf(task as never, named as never), ...held] as never).sort() }];
    })),
    sequences: byGuid('seq', model.sequences, ({ id: _id, lagDays: _days, lagMinutes: _minutes, lagPercent: _percent, ...sequence }) => ({ ...sequence, lag: effectiveLag(_days, _minutes, _percent) })),
    resources: byGuid('res', model.resources ?? [], ({ id: _id, parentId, calendarId, availabilitySteps, availability: _deprecated, ...resource }) => ({
      ...withDefaults(resource, { maxUnits: 1 }), availabilitySteps: availabilitySteps?.map(({ from, maxUnits }: Model) => ({ from, maxUnits })), parent: parentId != null && resourceIds.has(parentId) ? resourceKey(parentId) : undefined, calendar: calendarKey(knownCalendar(calendarId)),
    })),
    assignments: [...assignmentsByTask.values()].flat(),
    baselines: (model.baselines ?? []).map(({ id, ...baseline }: Model) => ({ ...baseline, key: guidOf('bl', id) ?? id })),
    activeBaselineId,
    comparedBaselineIds: normalizeComparedBaselines(model.comparedBaselineIds, model.baselines ?? [], activeBaselineId),
    activityCodeTypes: model.activityCodeTypes, customFieldDefs: model.customFieldDefs, customTaskTypes: model.customTaskTypes,
    importPristine: model.importPristine, minuteModelPending: model.minuteModelPending, recordedSourceFormat: model.recordedSourceFormat,
    modelSource: model.modelSource,
    libraryPool: model.libraryPool && (({ calendars, resources, ...head }: Model) => {
      const item = (id: string) => model.libraryItemIds?.[id] ?? id;
      return { ...head, calendars: calendars.map((calendar: Model) => [calendarKey(calendar.id), item(calendar.id)]),
        resources: resources.map((resource: Model) => [resourceKey(resource.id), item(resource.id)]) };
    })(model.libraryPool),
    linkedElements: Object.fromEntries([...linkedElements(model as Parameters<typeof linkedElements>[0]) ?? []]
      .filter(([id]) => model.tasks.some((task: Model) => task.id === id)).map(([id, links]) => [id, links.map(link => link.target)])),
    literal: literal.map(calendarKey).sort(),
  };
}

export function documentDifferences(given: Given, back: IfcxImportResult, literal: readonly string[]): string[] {
  const intended = intendedGlobalIds(given as never);
  const givenGuid = (kind: string, id: string) => intended.get(`${kind}:${id}`);
  const backGuid = (kind: string, id: string) => back.ifcGlobalIds?.[`${kind}:${id}`];
  const out: string[] = [];
  const backDocument = asDocument(back as Model, backGuid, back.ifcLiteralCalendarIds ?? []);
  backDocument.baselines = backDocument.baselines.map((baseline: Model) => ({ ...baseline, key: undefined }));
  const givenDocument = asDocument(given, givenGuid, literal);
  givenDocument.baselines = givenDocument.baselines.map((baseline: Model) => ({ ...baseline, key: undefined }));
  differences(givenDocument, backDocument, '', out);
  return out;
}

export type RoundTrip = { refused: string } | { problems: string[] };
const clone = (given: Given) => structuredClone(given) as never;


function recalculated(model: Given | IfcxImportResult): Map<string, string> {
  let payload;
  try {
    payload = prepareLoadedPayload(payloadFromImport(structuredClone(model) as ImportResult, null), { recompute: true });
  } catch (error) {
    return new Map([['', `doorrekenen gooit: ${String(error).slice(0, 120)}`]]);
  }
  const { error } = payload.cpmResult ?? {};
  if (error) return new Map([['', `doorrekenen weigert: ${error}`]]);
  return new Map(payload.tasks.map(task => [task.id, [task.time.earlyStart, task.time.earlyFinish, task.time.lateStart, task.time.lateFinish].join(' ')]));
}

function recalculatedDifferences(given: Given, back: IfcxImportResult): string[] {
  const before = recalculated(given), after = recalculated(back);
  return [...new Set([...before.keys(), ...after.keys()])]
    .filter(id => before.get(id) !== after.get(id))
    .slice(0, 5)
    .map(id => `${id || 'planning'}: ${before.get(id) ?? 'afwezig'} → ${after.get(id) ?? 'afwezig'}`);
}

function readAsTheAppOpens(content: string): IfcxImportResult {
  try {
    return readIfcx(new TextEncoder().encode(content));
  } catch (strict) {
    if (!(strict instanceof IfcxReadError) || !(strict.code === 'foreign' || strict.code === 'invalid')) throw strict;
    return readOwnPartOfIfcx(content).planning;
  }
}

export function roundTrip(given: Given): RoundTrip {
  let written: { content: string; literalCalendarIds: string[] };
  try {
    written = writeIfcxWithChoices(clone(given), CLOCK);
  } catch (error) {
    if (error instanceof IfcxWriteRefusedError) return { refused: `${error.code}: ${error.fields.join(', ')}` };
    return { problems: [`de writer gooit iets anders dan een weigering: ${String(error).slice(0, 300)}`] };
  }
  let back: IfcxImportResult;
  try {
    back = readAsTheAppOpens(written.content);
  } catch (error) {
    return { problems: [`de eigen lezer opent de uitvoer niet: ${String(error).slice(0, 300)}`] };
  }
  const problems: string[] = [];
  if (back.ifcPlanningRepairs?.length) problems.push('de lezer moest de uitvoer herstellen');
  const lost = documentDifferences(given, back, written.literalCalendarIds);
  if (lost.length) problems.push(`de planning na heen en terug is niet die van het document: ${lost.join('; ')}`);
  const moved = recalculatedDifferences(given, back);
  if (moved.length) problems.push(`na doorrekenen plant de gelezen planning anders dan het document: ${moved.join('; ')}`);
  let again: string;
  try {
    again = writeIfcx(back, CLOCK);
  } catch (error) {
    if (!(error instanceof IfcxWriteRefusedError)) throw error;
    return { problems: [...problems, `de gelezen planning is niet meer te schrijven: ${error.message.slice(0, 300)}`] };
  }
  if (again !== written.content) {
    let at = 0;
    while (at < again.length && again[at] === written.content[at]) at++;
    problems.push(`een tweede opslag van de gelezen planning geeft een ander bestand: …${written.content.slice(at - 80, at + 60)}… werd …${again.slice(at - 80, at + 60)}…`);
  }
  return { problems };
}

