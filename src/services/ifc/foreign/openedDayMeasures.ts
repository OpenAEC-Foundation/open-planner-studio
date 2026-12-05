import { DAY_MEASURE_DURATIONS_PROP, parseDayMeasureDurations } from '../dayMeasureIo';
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

export function openedDayMeasuresHold(index: StepIndex, source: IfcSource): boolean {
  const opened = source.opened;
  if (!opened) return false;
  for (const task of opened.tasks) {
    const id = source.stepIds[`task:${task.id}`];
    const part = id === undefined ? -1 : index.chunkOf(String(id));
    if (part < 0) return false;
    const records = dayMeasuresOfTask(index, part);
    if (!records) continue;
    const time = task.time;
    if (records.ScheduleDuration && records.ScheduleDuration[0] !== time.scheduleDuration
      || records.RemainingTime && records.RemainingTime[0] !== time.remainingTime
      || records.ActualDuration && records.ActualDuration[0] !== time.actualDuration) return false;
  }
  return true;
}
