import { DAY_MEASURE_DURATIONS_PROP, parseDayMeasureDurations, roundDays } from '../dayMeasureIo';
import { PSET } from '../ifcPsets';
import type { IfcSource } from './ifcSource';
import { DEFINES } from './ownLine';
import type { StepIndex } from './stepScanner';

export function dayMeasuresOfTask(index: StepIndex, task: number): ReturnType<typeof parseDayMeasureDurations> {
  let token: string | undefined;
  for (let ref = index.inStart(task); ref < index.inEnd(task); ref++) {
    const relation = index.inSource(ref);
    if (index.inArg(ref) !== 4 || index.type(relation) !== DEFINES || index.refsAt(relation, 4).length !== 1) continue;
    const pset = index.refAt(relation, 5);
    if (index.type(pset) !== 'IFCPROPERTYSET' || index.name(pset) !== PSET.WorkRule) continue;
    for (const property of index.refsAt(pset, 4)) {
      if (index.type(property) !== 'IFCPROPERTYSINGLEVALUE' || index.name(property) !== DAY_MEASURE_DURATIONS_PROP) continue;
      if (token !== undefined) return undefined;
      token = index.propertyText(property);
    }
  }
  return parseDayMeasureDurations(token);
}

export function openedAtFileDayPrecision(index: StepIndex, source: IfcSource): IfcSource | undefined {
  const opened = source.opened;
  if (!opened) return undefined;
  let rebased = false;
  const tasks = opened.tasks.map(task => {
    if (FIELDS.every(([, field]) => atFilePrecision(task.time[field]))) return task;
    const id = source.stepIds[`task:${task.id}`];
    const part = id === undefined ? -1 : index.chunkOf(String(id));
    if (part < 0) return undefined;
    const records = dayMeasuresOfTask(index, part);
    if (!records) return task;
    let time = task.time;
    for (const [key, field] of FIELDS) {
      const record = records[key], value = time[field];
      if (!record || record[0] === value) continue;
      if (typeof value !== 'number' || roundDays(value) !== record[0]) return undefined;
      time = { ...time, [field]: record[0] };
    }
    if (time === task.time) return task;
    rebased = true;
    return { ...task, time };
  });
  if (tasks.some(task => task === undefined)) return undefined;
  return rebased ? { ...source, opened: { ...opened, tasks: tasks as typeof opened.tasks } } : source;
}

const atFilePrecision = (value: unknown) => typeof value !== 'number' || roundDays(value) === value;

const FIELDS = [['ScheduleDuration', 'scheduleDuration'], ['RemainingTime', 'remainingTime'], ['ActualDuration', 'actualDuration']] as const;
