import type {
  ConstraintType,
  DurationType,
  MilestoneKind,
  Task,
  TaskConstraint,
  TaskDurationUnit,
  TaskNote,
  TaskType,
} from '@/types/task';
import { TASK_TYPES } from '@/types/task';
import type { CustomTaskType, CustomTaskTypeDraft } from '@/types/taskType';
import { isRecord } from '@/utils/guards';
import { customTaskTypeClashes, sameTaskTypeName } from '@/services/taskTypes/customTaskTypeRules';
import { WORK_RULES, type WorkRule } from '@/types/workRule';
import { milestoneRefusal, type MilestoneRefusal } from '@/engine/taskMilestoneTransition';
import { generateId } from '@/utils/id';
import {
  validateConstraintPair,
  withPrimaryConstraint,
  type ConstraintPairIssue,
} from '@/engine/scheduler/constraintValidation';

interface TaskTimePatch {
  scheduleDuration?: number;
  durationUnit?: 'days' | 'hours';
  durationMinutes?: number;
  durationType?: DurationType;
  clearDurationMinutes?: boolean;
}

export interface TaskFieldPatch {
  top: Partial<Task>;
  time?: TaskTimePatch;
  customTaskType?: CustomTaskTypeDraft;
  workRule?: WorkRule | null;
  start?: string;
  convertUnit?: TaskDurationUnit;
}

export interface TaskFieldContext {
  currentIsMilestone: boolean;
  currentIsHammock: boolean;
  hasChildren: boolean;
  hasAssignments: boolean;
  wbsAutoNumber: boolean;
  currentConstraint?: TaskConstraint;
  currentConstraint2?: TaskConstraint;
  calendarExists: (id: string) => boolean;
  customTaskTypes: readonly Pick<CustomTaskType, 'id' | 'name'>[];
  durationCalendar: (calendarId: string | null | undefined) => { hoursPerDay: number; hasWorkBlocks: boolean };
}

export const SUMMARY_DURATION_READ_ONLY =
  'a summary task duration is derived from its subtasks; change the leaf task durations instead';

const DURATION_TYPES: DurationType[] = ['WORKTIME', 'ELAPSEDTIME'];
const CONSTRAINT_TYPES: ConstraintType[] = ['ASAP', 'ALAP', 'SNET', 'SNLT', 'FNET', 'FNLT', 'MSO', 'MFO'];
const MILESTONE_KINDS: MilestoneKind[] = ['START', 'FINISH'];
const SECONDARY_CONSTRAINT_TYPES: ConstraintType[] = ['SNET', 'FNET', 'SNLT', 'FNLT'];
const DATELESS_CONSTRAINTS: ConstraintType[] = ['ASAP', 'ALAP'];
const HARD_CONSTRAINTS: ConstraintType[] = ['MSO', 'MFO'];

export const TASK_FIELD_NAMES = [
  'name',
  'description',
  'duration',
  'durationUnit',
  'durationType',
  'taskType',
  'customTaskType',
  'isMilestone',
  'milestoneKind',
  'mandatory',
  'priority',
  'constraint',
  'deadline',
  'expectedFinish',
  'calendarId',
  'workRule',
  'start',
  'wbs',
  'isHammock',
  'constraint2',
  'notes',
] as const;

export const TASK_FIELD_HINTS: Readonly<Record<string, string>> = {
  time: 'set the duration with `duration` and its measure with `durationUnit` (`days` = day measure, a fraction such as 2.5 is allowed; `hours` = hour measure) and the duration type with `durationType` (ELAPSEDTIME = calendar time, 1 d = 24 h) — the `time` branch itself is not settable (that would clear CPM dates, floats and actuals); progress goes in `progress`',
  scheduleDuration: 'use `duration` with `durationUnit` (`days` = day measure, a fraction such as 2.5 is allowed; `hours` = hour measure)',
  durationMinutes: 'use `duration` with `durationUnit: "hours"`; the app calculates and stores the exact minute source itself',
  status: 'use `progress` (progress path), not `fields.status`',
  completion: 'use `progress.completion` (0–100)',
  actualStart: 'use `progress.actualStart`',
  actualFinish: 'use `progress.actualFinish`',
  parentId: 'use task.move to re-parent a task',
  childIds: 'the WBS tree changes via task.move / task.add',
  resourceIds: 'use assignment.edit',
  wbsCode: 'use `wbs` (only while WBS auto-numbering is off; otherwise the code is derived)',
  id: 'the task id is fixed',
  scheduleStart: 'use `start`',
  splitGaps: 'work interruptions (splits) are set with task.setInterruptions (`interruptions` on the work axis: afterWorkDays/pauseDays or afterWorkHours/pauseHours), not via `fields`',
  manuallyScheduled: 'manual scheduling is not settable by an assistant (the dates then stay RAW, regardless of calendar/relationships/`duration`)',
  levelingDelayMinutes: 'sub-day leveling delay is not settable by an assistant (no read-tool counterpart, see `levelingDelay`)',
  levelingDelayElapsed: 'sub-day leveling delay is not settable by an assistant (no read-tool counterpart, see `levelingDelay`)',
  mspTaskType: 'MSP\'s own Task Type is not settable by an assistant (pure .mpp import data, no calculation behaviour — see task.get)',
  effortDriven: 'MSP\'s "Effort Driven" flag is not settable by an assistant (pure .mpp import data, no calculation behaviour — see task.get)',
  timephasedContours: 'set the work per day of one assignment with `contour` in assignment.edit (`update`); the raw periods are read-only (task.get).',
  remainingWorkMinutes: 'remaining work belongs to an ASSIGNMENT: assignment.edit `update` with `remainingWorkMinutes`',
  plannedWorkMinutes: 'budgeted work is not settable by an assistant (reference value from an import — see task.get)',
  actualWorkMinutes: 'actual work is not settable by an assistant (a fact from an import; progress goes through `progress`)',
  p6DurationType: 'P6\'s own Duration Type is not settable by an assistant (pure .xer import data, no calculation behaviour — see task.get)',
  p6ActivityType: 'P6\'s own Activity Type is not settable by an assistant (pure .xer import data, no calculation behaviour — see task.get)',
  p6ExplicitTargetWindow: 'the P6 XER provenance for an explicit target window is not settable by an assistant (pure .xer import data, no agent input form — see task.get)',
  p6SuspendResume: 'the P6 suspend/resume provenance flag is not settable by an assistant (pure .xer import data, no agent input form — see task.get)',
  p6ProjectId: 'P6\'s source project id is not settable by an assistant (pure .xer import data, no agent input form — see task.get)',
  p6TaskId: 'P6\'s source activity id is not settable by an assistant (pure .xer import data, no agent input form — see task.get)',
  p6CompletePctType: 'P6\'s Completion Percent Type is not settable by an assistant (pure .xer import data, no agent input form — see task.get)',
  p6ExpectedFinish: 'use `expectedFinish`',
};

type TaskFieldResult =
  | { ok: true; patch: TaskFieldPatch }
  | { ok: false; reason: string; milestoneRefusal?: MilestoneRefusal };

function isCalendarDay(year: number, month: number, day: number): boolean {
  const date = new Date(0);
  date.setUTCFullYear(year, month - 1, day);
  return date.getUTCFullYear() === year && date.getUTCMonth() === month - 1 && date.getUTCDate() === day;
}

function isIsoDate(v: unknown): v is string {
  const parts = typeof v === 'string' ? /^(\d{4})-(\d{2})-(\d{2})([T ].*)?$/.exec(v) : null;
  if (!parts || !isCalendarDay(Number(parts[1]), Number(parts[2]), Number(parts[3]))) return false;
  const text = parts[0];
  const utc = text.length === 10 ? `${text}T00:00Z` : /(Z|[+-]\d{2}:?\d{2})$/i.test(text) ? text : `${text.replace(' ', 'T')}Z`;
  return !Number.isNaN(Date.parse(utc));
}

function parseConstraint(raw: unknown): { ok: true; value: TaskConstraint } | { ok: false; reason: string } {
  if (!isRecord(raw)) return { ok: false, reason: '`constraint` must be an object ({ type, date?, hard? }) or null to clear it' };
  const type = raw.type;
  if (typeof type !== 'string' || !(CONSTRAINT_TYPES as string[]).includes(type)) {
    return { ok: false, reason: `\`constraint.type\` must be one of ${CONSTRAINT_TYPES.join(' | ')}` };
  }
  const ct = type as ConstraintType;
  const needsDate = !DATELESS_CONSTRAINTS.includes(ct);
  if (needsDate && !isIsoDate(raw.date)) {
    return { ok: false, reason: `\`constraint.date\` (ISO date) is required for type ${ct}` };
  }
  if (raw.date !== undefined && !isIsoDate(raw.date)) {
    return { ok: false, reason: '`constraint.date` must be an ISO date (YYYY-MM-DD)' };
  }
  if (raw.hard !== undefined) {
    if (typeof raw.hard !== 'boolean') return { ok: false, reason: '`constraint.hard` must be a boolean' };
    if (raw.hard && !HARD_CONSTRAINTS.includes(ct)) {
      return { ok: false, reason: `\`constraint.hard\` only has meaning for ${HARD_CONSTRAINTS.join('/')}, not for ${ct}` };
    }
  }
  for (const k of Object.keys(raw)) {
    if (k !== 'type' && k !== 'date' && k !== 'hard') {
      return { ok: false, reason: `unknown field '${k}' in \`constraint\`; allowed: type, date, hard` };
    }
  }
  return {
    ok: true,
    value: {
      type: ct,
      ...(isIsoDate(raw.date) ? { date: raw.date } : {}),
      ...(raw.hard === true ? { hard: true } : {}),
    },
  };
}

const CONSTRAINT_PAIR_REASONS: Record<ConstraintPairIssue, string> = {
  'no-secondary-with-mandatory-or-on': 'MSO/MFO (or a hard pin) already fixes start and finish and tolerates no secondary constraint',
  'no-secondary-with-asap-alap': 'ASAP/ALAP carries no date bound and tolerates no secondary constraint',
  'secondary-same-side': 'primary and secondary would then both be a lower bound (SNET/FNET) or both an upper bound (SNLT/FNLT)',
  'secondary-type-invalid': 'the secondary constraint must be SNET, FNET, SNLT or FNLT',
  'secondary-hard-forbidden': 'a secondary constraint may never be hard',
};

function constraintPairReason(
  pair: { constraint: TaskConstraint | undefined; constraint2: TaskConstraint | undefined },
  issues: readonly ConstraintPairIssue[],
): string {
  const primary = pair.constraint?.type ?? 'ASAP';
  const secondary = pair.constraint2 ? `${pair.constraint2.type} ${pair.constraint2.date ?? ''}`.trim() : '?';
  return `\`constraint\` ${primary} does not form a valid pair with the existing secondary constraint (` +
    `${secondary}): ${issues.map(issue => CONSTRAINT_PAIR_REASONS[issue]).join('; ')}. Send \`constraint2\` ` +
    'with it (null clears it), `constraint: null` clears both, or choose a primary type on the other side of the bound';
}

function parseSecondaryConstraint(raw: unknown): { ok: true; value: TaskConstraint | undefined } | { ok: false; reason: string } {
  if (raw === null) return { ok: true, value: undefined };
  if (!isRecord(raw) || typeof raw.type !== 'string' || !(SECONDARY_CONSTRAINT_TYPES as string[]).includes(raw.type)
    || !isIsoDate(raw.date) || Object.keys(raw).some(key => key !== 'type' && key !== 'date')) {
    return { ok: false, reason: `\`constraint2\` must be { type: ${SECONDARY_CONSTRAINT_TYPES.join(' | ')}, date } or null to clear it` };
  }
  return { ok: true, value: { type: raw.type as ConstraintType, date: raw.date } };
}

function parseNotes(raw: unknown): { ok: true; value: TaskNote[] | undefined } | { ok: false; reason: string } {
  if (raw === null) return { ok: true, value: undefined };
  const reason = '`notes` must be a list of { id?, text, done } (the whole list; null or [] clears it)';
  if (!Array.isArray(raw)) return { ok: false, reason };
  const ids = new Set<string>();
  for (const note of raw) {
    if (!isRecord(note) || typeof note.text !== 'string' || typeof note.done !== 'boolean'
      || (note.id !== undefined && (typeof note.id !== 'string' || note.id === ''))
      || Object.keys(note).some(key => key !== 'id' && key !== 'text' && key !== 'done')) return { ok: false, reason };
    if (typeof note.id !== 'string') continue;
    if (ids.has(note.id)) return { ok: false, reason: `\`notes\` has note id '${note.id}' more than once; every note needs its own id` };
    ids.add(note.id);
  }
  const freshId = (): string => {
    let id = generateId('note');
    while (ids.has(id)) id = generateId('note');
    ids.add(id);
    return id;
  };
  const notes: TaskNote[] = (raw as { id?: string; text: string; done: boolean }[])
    .map(({ id, text, done }) => ({ id: id ?? freshId(), text, done }));
  return { ok: true, value: notes.length > 0 ? notes : undefined };
}

export function parseTaskFields(raw: unknown, ctx: TaskFieldContext): TaskFieldResult {
  if (!isRecord(raw)) return { ok: false, reason: '`fields` must be an object' };
  const keys = Object.keys(raw);
  if (keys.length === 0) return { ok: false, reason: '`fields` is empty' };

  const top: Partial<Task> = {};
  const time: TaskTimePatch = {};
  let customTaskType: CustomTaskTypeDraft | undefined;

  const effMilestone = 'isMilestone' in raw ? raw.isMilestone === true : ctx.currentIsMilestone;

  if ('name' in raw) {
    if (typeof raw.name !== 'string' || raw.name.trim() === '') return { ok: false, reason: '`name` must be a non-empty string' };
    top.name = raw.name;
  }
  if ('description' in raw) {
    if (typeof raw.description !== 'string') return { ok: false, reason: '`description` must be a string' };
    top.description = raw.description;
  }
  if ('duration' in raw) {
    if (ctx.hasChildren) return { ok: false, reason: SUMMARY_DURATION_READ_ONLY };
    const d = raw.duration;
    if (typeof d !== 'number' || !Number.isFinite(d) || d < 0) {
      return { ok: false, reason: '`duration` must be a finite number ≥ 0 in the unit of `durationUnit`' };
    }
    if (effMilestone && d > 0) {
      return { ok: false, reason: `a milestone has duration 0 by definition; \`duration\`=${d} is not allowed` };
    }
    const unit = raw.durationUnit ?? 'days';
    if (unit !== 'days' && unit !== 'hours') {
      return { ok: false, reason: '`durationUnit` must be `days` or `hours`' };
    }
    if (unit === 'hours') {
      const cal = ctx.durationCalendar(
        typeof raw.calendarId === 'string' || raw.calendarId === null ? raw.calendarId : undefined,
      );
      if (!cal.hasWorkBlocks) {
        return { ok: false, reason: 'an hour task requires a task calendar with concrete work blocks' };
      }
      const minutes = Math.round(d * 60);
      time.durationUnit = 'hours';
      time.durationMinutes = minutes;
      time.scheduleDuration = cal.hoursPerDay > 0 ? minutes / (cal.hoursPerDay * 60) : 0;
    } else {
      time.scheduleDuration = d;
      time.durationUnit = 'days';
      time.clearDurationMinutes = true;
    }
  }
  let convertUnit: TaskDurationUnit | undefined;
  if ('durationUnit' in raw && !('duration' in raw)) {
    if (raw.durationUnit !== 'days' && raw.durationUnit !== 'hours') {
      return { ok: false, reason: '`durationUnit` must be `days` or `hours`' };
    }
    convertUnit = raw.durationUnit;
  }
  if ('durationType' in raw) {
    if (typeof raw.durationType !== 'string' || !(DURATION_TYPES as string[]).includes(raw.durationType)) {
      return { ok: false, reason: `\`durationType\` must be ${DURATION_TYPES.join(' or ')}` };
    }
    time.durationType = raw.durationType as DurationType;
  }
  if ('taskType' in raw) {
    if (typeof raw.taskType !== 'string' || !(TASK_TYPES as string[]).includes(raw.taskType)) {
      return { ok: false, reason: `\`taskType\` must be one of ${TASK_TYPES.join(' | ')}` };
    }
    top.taskType = raw.taskType as TaskType;
    if (raw.taskType !== 'USERDEFINED') top.customTaskTypeId = undefined;
  }
  if ('customTaskType' in raw && raw.customTaskType === null) {
    top.customTaskTypeId = undefined;
  } else if ('customTaskType' in raw) {
    const value = raw.customTaskType;
    const shape = '`customTaskType` must be { id, name?, color? } with a non-empty id (a name for a new type), or null to clear it';
    if (!isRecord(value) || typeof value.id !== 'string' || value.id.trim() === ''
      || (value.name !== undefined && value.name !== null && typeof value.name !== 'string')
      || (value.color !== undefined && typeof value.color !== 'string')) {
      return { ok: false, reason: shape };
    }
    if ('taskType' in raw && raw.taskType !== 'USERDEFINED') {
      return { ok: false, reason: '`customTaskType` requires taskType USERDEFINED (or leave taskType out)' };
    }
    const id = value.id.trim();
    const name = typeof value.name === 'string' ? value.name.trim() : '';
    const existing = ctx.customTaskTypes.find(type => type.id === id);
    if (existing && name && !sameTaskTypeName(existing.name, name)) {
      return { ok: false, reason: `customTaskType '${id}' is called '${existing.name}' in this project; send only its \`id\`, or rename it with project.renameTaskType` };
    }
    if (!existing) {
      if (!name) return { ok: false, reason: `customTaskType '${id}' is new in this project: give its \`name\`` };
      const { sameNameOtherId } = customTaskTypeClashes(ctx.customTaskTypes, { id, name });
      if (sameNameOtherId) {
        return { ok: false, reason: `customTaskType name '${name}' already exists with id '${sameNameOtherId.id}'` };
      }
      customTaskType = { id, name, ...(typeof value.color === 'string' ? { color: value.color } : {}) };
    }
    top.taskType = 'USERDEFINED';
    top.customTaskTypeId = id;
  }
  if ('isMilestone' in raw) {
    if (typeof raw.isMilestone !== 'boolean') return { ok: false, reason: '`isMilestone` must be a boolean' };
    if (raw.isMilestone) {
      const refusal = ctx.currentIsMilestone ? null : milestoneRefusal(ctx);
      if (refusal === 'summary') return { ok: false, reason: 'a summary task (with children) cannot become a milestone', milestoneRefusal: refusal };
      if (refusal === 'assignments') return { ok: false, reason: 'a task with work or material assignments cannot become a milestone; remove those assignments first (assignments to a COST resource may stay on a milestone)', milestoneRefusal: refusal };
      time.scheduleDuration = 0;
      time.clearDurationMinutes = true;
      if (ctx.currentIsHammock && !('isHammock' in raw)) top.isHammock = undefined;
    }
    top.isMilestone = raw.isMilestone;
  }
  if ('milestoneKind' in raw) {
    const mk = raw.milestoneKind;
    if (mk === null) top.milestoneKind = undefined;
    else if (typeof mk === 'string' && (MILESTONE_KINDS as string[]).includes(mk)) top.milestoneKind = mk as MilestoneKind;
    else return { ok: false, reason: `\`milestoneKind\` must be ${MILESTONE_KINDS.join(' or ')} (or null to clear it)` };
  }
  if ('mandatory' in raw) {
    if (typeof raw.mandatory !== 'boolean') return { ok: false, reason: '`mandatory` must be a boolean' };
    top.mandatory = raw.mandatory;
  }
  if ('priority' in raw) {
    const p = raw.priority;
    if (typeof p !== 'number' || !Number.isInteger(p) || p < 0 || p > 1000) {
      return { ok: false, reason: '`priority` must be an integer 0–1000 (500 = normal, 1000 = do not level)' };
    }
    top.priority = p;
  }
  if ('constraint' in raw || 'constraint2' in raw) {
    let next = ctx.currentConstraint;
    if ('constraint' in raw) {
      next = undefined;
      if (raw.constraint !== null) {
        const c = parseConstraint(raw.constraint);
        if (!c.ok) return { ok: false, reason: c.reason };
        next = c.value;
      }
    }
    let secondary = ctx.currentConstraint2;
    if ('constraint2' in raw) {
      const c2 = parseSecondaryConstraint(raw.constraint2);
      if (!c2.ok) return { ok: false, reason: c2.reason };
      secondary = c2.value;
    }
    const pair = 'constraint' in raw ? withPrimaryConstraint(next, secondary) : { constraint: next, constraint2: secondary };
    if ('constraint2' in raw && secondary && !pair.constraint2) {
      return { ok: false, reason: '`constraint2` needs a primary `constraint` with a date bound (not ASAP/ALAP or none)' };
    }
    const validation = validateConstraintPair(pair.constraint, pair.constraint2);
    if (!validation.ok) return { ok: false, reason: constraintPairReason(pair, validation.issues) };
    if ('constraint' in raw) top.constraint = pair.constraint;
    if ('constraint2' in raw || (ctx.currentConstraint2 && !pair.constraint2)) top.constraint2 = pair.constraint2;
  }
  if ('deadline' in raw) {
    if (raw.deadline === null) top.deadline = undefined;
    else if (isIsoDate(raw.deadline)) top.deadline = raw.deadline;
    else return { ok: false, reason: '`deadline` must be an ISO date (YYYY-MM-DD) or null to clear it' };
  }
  if ('expectedFinish' in raw) {
    if (raw.expectedFinish === null) top.p6ExpectedFinish = undefined;
    else if (isIsoDate(raw.expectedFinish)) top.p6ExpectedFinish = raw.expectedFinish;
    else return { ok: false, reason: '`expectedFinish` must be an ISO date (YYYY-MM-DD) or null to clear it' };
  }
  let workRule: WorkRule | null | undefined;
  if ('workRule' in raw) {
    if (raw.workRule === null) workRule = null;
    else if (typeof raw.workRule === 'string' && (WORK_RULES as readonly string[]).includes(raw.workRule)) workRule = raw.workRule as WorkRule;
    else return { ok: false, reason: `\`workRule\` must be one of ${WORK_RULES.join(' | ')} (or null for the project default)` };
  }
  if ('wbs' in raw) {
    if (typeof raw.wbs !== 'string') return { ok: false, reason: '`wbs` must be a string' };
    if (ctx.wbsAutoNumber) return { ok: false, reason: 'WBS auto-numbering is on, so the WBS code is derived; turn it off first (project.wbsAutoNumber)' };
    top.wbsCode = raw.wbs;
  }
  if ('isHammock' in raw) {
    if (typeof raw.isHammock !== 'boolean') return { ok: false, reason: '`isHammock` must be a boolean' };
    if (raw.isHammock && effMilestone) return { ok: false, reason: 'a milestone cannot be a hammock (level of effort) task' };
    if (raw.isHammock && ctx.hasChildren) return { ok: false, reason: 'a summary task cannot be a hammock (level of effort) task' };
    top.isHammock = raw.isHammock || undefined;
  }
  if ('notes' in raw) {
    const notes = parseNotes(raw.notes);
    if (!notes.ok) return { ok: false, reason: notes.reason };
    top.notes = notes.value;
  }
  let start: string | undefined;
  if ('start' in raw) {
    if (!isIsoDate(raw.start)) return { ok: false, reason: '`start` must be an ISO date or date-time (YYYY-MM-DD or YYYY-MM-DDTHH:mm)' };
    start = raw.start;
  }
  if ('calendarId' in raw) {
    if (raw.calendarId === null) top.calendarId = undefined;
    else if (typeof raw.calendarId !== 'string') return { ok: false, reason: '`calendarId` must be a string (or null for the project calendar)' };
    else if (!ctx.calendarExists(raw.calendarId)) {
      return { ok: false, reason: `unknown calendarId '${raw.calendarId}' (see calendar.list)` };
    } else top.calendarId = raw.calendarId;
  }

  const hasTime = Object.keys(time).length > 0;
  return {
    ok: true,
    patch: {
      top,
      ...(hasTime ? { time } : {}),
      ...(customTaskType ? { customTaskType } : {}),
      ...(workRule !== undefined ? { workRule } : {}),
      ...(start !== undefined ? { start } : {}),
      ...(convertUnit ? { convertUnit } : {}),
    },
  };
}

const PROGRESS_FIELD_NAMES = ['completion', 'actualStart', 'actualFinish'] as const;

export const PROGRESS_FIELD_HINTS: Readonly<Record<string, string>> = {
  percent: 'use `completion` (PERCENT 0–100)',
  percentage: 'use `completion` (PERCENT 0–100)',
  percentComplete: 'use `completion` (PERCENT 0–100)',
  percent_complete: 'use `completion` (PERCENT 0–100)',
  progress: 'use `completion` (PERCENT 0–100)',
  complete: 'use `completion` (PERCENT 0–100)',
  completed: 'use `completion` (PERCENT 0–100)',
  status: 'the status is DERIVED from `completion` and the actuals; it is not directly settable',
  start: 'use `actualStart` (ISO date)',
  finish: 'use `actualFinish` (ISO date)',
  end: 'use `actualFinish` (ISO date)',
  actual_start: 'use `actualStart` (ISO date)',
  actual_finish: 'use `actualFinish` (ISO date)',
  remaining: 'the remaining duration is derived from `completion`',
  remainingTime: 'the remaining duration is derived from `completion`',
};

interface ProgressPatch {
  completion?: number;
  actualStart?: string;
  actualFinish?: string;
}

type ProgressParseResult =
  | { ok: true; value: ProgressPatch; statusDate?: string }
  | { ok: false; reason: string };

export function parseProgress(raw: unknown): ProgressParseResult {
  if (!isRecord(raw)) return { ok: false, reason: '`progress` must be an object ({ completion?, actualStart?, actualFinish?, statusDate? })' };
  const keys = Object.keys(raw).filter(key => key !== 'statusDate');
  const allowed = PROGRESS_FIELD_NAMES.join(', ');
  if (keys.length === 0) {
    return { ok: false, reason: `\`progress\` is empty; give at least one of: ${allowed}` };
  }
  if ('statusDate' in raw && (typeof raw.statusDate !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(raw.statusDate) || !isIsoDate(raw.statusDate))) {
    return { ok: false, reason: '`progress.statusDate` must be an ISO date (YYYY-MM-DD)' };
  }

  const value: ProgressPatch = {};
  if ('completion' in raw) {
    const c = raw.completion;
    if (typeof c !== 'number' || !Number.isFinite(c)) {
      return { ok: false, reason: '`progress.completion` must be a number (PERCENT 0–100)' };
    }
    value.completion = c;
  }
  for (const k of ['actualStart', 'actualFinish'] as const) {
    if (!(k in raw)) continue;
    const v = raw[k];
    if (v === null || v === undefined || v === '') {
      value[k] = undefined;
      continue;
    }
    if (!isIsoDate(v)) {
      return { ok: false, reason: `\`progress.${k}\` must be an ISO date (YYYY-MM-DD) or null to clear it` };
    }
    value[k] = v;
  }
  return { ok: true, value, ...(typeof raw.statusDate === 'string' ? { statusDate: raw.statusDate } : {}) };
}

export const TASK_FIELD_SCHEMA_PROPERTIES: Record<string, unknown> = {
  name: { type: 'string' },
  description: { type: 'string' },
  duration: {
    type: 'number',
    minimum: 0,
    description:
      'In `durationUnit` (default days = working days on the task calendar; a fraction such as 2.5 is kept). ' +
      'FIXED_WORK tasks are stored in hours (days × hours per day). Milestone: 0 (more is refused). Summary task: ' +
      'derived, omit it. Omitted on a new task: the project default for every `durationType` (5 working days, or 5 hours ' +
      'when new tasks are in hours).',
  },
  durationUnit: {
    type: 'string', enum: ['days', 'hours'],
    description: 'Send it with `duration` (omitted = days). `hours` needs a task calendar with working hours. On task.update ' +
      'without `duration` it converts the task to that measure and keeps its work, progress and interruptions.',
  },
  durationType: { type: 'string', enum: ['WORKTIME', 'ELAPSEDTIME'], description: 'Default WORKTIME; ELAPSEDTIME = calendar time (1 d = 24 h). Does not change the default `duration`.' },
  taskType: {
    type: 'string',
    enum: TASK_TYPES,
    description: 'Work category (IFC PredefinedType), not the scheduling task type (`workRule`).',
  },
  customTaskType: {
    type: ['object', 'null'],
    description: 'Own work category; sets taskType USERDEFINED. An existing id keeps its name; a new id needs `name` ' +
      '(`color` optional, #RRGGBB). null clears it.',
    properties: { id: { type: 'string' }, name: { type: ['string', 'null'] }, color: { type: 'string' } },
    required: ['id'], additionalProperties: false,
  },
  isMilestone: {
    type: 'boolean',
    description:
      'true sets duration 0 and ends a hammock (not on a summary task or a task with work/material assignments; COST may stay); false keeps 0 until you send `duration`.',
  },
  milestoneKind: { type: ['string', 'null'], enum: ['START', 'FINISH', null], description: 'null = automatic.' },
  mandatory: { type: 'boolean', description: 'Reporting marker only.' },
  priority: { type: 'integer', minimum: 0, maximum: 1000, description: 'Leveling priority; default 500, 1000 = never shift.' },
  constraint: {
    type: ['object', 'null'],
    description: 'The only way to fix a date; null clears. `date` (ISO) is required except for ASAP/ALAP; `hard` (P6 Mandatory) only for ' +
      'MSO/MFO. null/ASAP/ALAP also clear a secondary constraint; a type that cannot pair with it is refused.',
    properties: {
      type: { type: 'string', enum: ['ASAP', 'ALAP', 'SNET', 'SNLT', 'FNET', 'FNLT', 'MSO', 'MFO'] },
      date: { type: 'string' },
      hard: { type: 'boolean' },
    },
    required: ['type'],
    additionalProperties: false,
  },
  deadline: { type: ['string', 'null'], description: 'Soft (ISO date); only bounds the late finish. null clears.' },
  expectedFinish: { type: ['string', 'null'], description: 'ISO date; while the task is started and unfinished, the task finishes then, whatever its remaining duration. null clears.' },
  calendarId: { type: ['string', 'null'], description: 'Library calendar (calendar.list); null = project calendar.' },
  start: {
    type: 'string',
    description: 'Planned start the user typed (ISO date or date-time), as in the task dialog. A task driven by a ' +
      'predecessor gets a SNET constraint on it (`startEdits`); a binding constraint other than SNET keeps the start. ' +
      'Refused on a started task: use `progress.actualStart`.',
  },
  wbs: { type: 'string', description: 'WBS code; only while WBS auto-numbering is off.' },
  isHammock: { type: 'boolean', description: 'Hammock (level of effort): spans its relationships, duration derived. Not on milestones or summary tasks.' },
  constraint2: {
    type: ['object', 'null'],
    description: 'Secondary constraint (P6): SNET/FNET/SNLT/FNLT with a date, on the other side of the bound from `constraint`. null clears.',
    properties: { type: { type: 'string', enum: ['SNET', 'FNET', 'SNLT', 'FNLT'] }, date: { type: 'string' } },
    required: ['type', 'date'],
    additionalProperties: false,
  },
  notes: {
    type: ['array', 'null'],
    description: 'Checklist notes; replaces the whole list (null or [] clears).',
    items: {
      type: 'object',
      properties: { id: { type: 'string' }, text: { type: 'string' }, done: { type: 'boolean' } },
      required: ['text', 'done'],
      additionalProperties: false,
    },
  },
  workRule: {
    type: ['string', 'null'],
    enum: [...WORK_RULES, null],
    description:
      'Task type: what stays fixed in work = remaining duration × units. ' +
      'FIXED_DURATION_RATE (default) = MSP Fixed Duration; FIXED_DURATION_WORK = P6 Fixed Duration & Units; ' +
      'FIXED_WORK = MSP Fixed Work, P6 Fixed Units; FIXED_RATE = MSP Fixed Units, P6 Fixed Units/Time. ' +
      'Switching changes no number; null = project default. No effect on milestones, summary, hammock or ' +
      'ELAPSEDTIME tasks.',
  },
};

export const TASK_FIELD_SCHEMA_PROPERTIES_BARE: Record<string, unknown> = withoutDescriptions(TASK_FIELD_SCHEMA_PROPERTIES);

function withoutDescriptions(value: unknown): Record<string, unknown> {
  const strip = (v: unknown): unknown => {
    if (Array.isArray(v)) return v.map(strip);
    if (v === null || typeof v !== 'object') return v;
    return Object.fromEntries(
      Object.entries(v as Record<string, unknown>)
        .filter(([k, x]) => !(k === 'description' && typeof x === 'string'))
        .map(([k, x]) => [k, strip(x)]),
    );
  };
  return strip(value) as Record<string, unknown>;
}

export const TASK_FIELDS_DOC =
  '`status`/`parentId`/`resourceIds`: use `progress`/task.move/assignment.edit.';
