import type { WriteIFCInput } from '@/services/ifc/ifcWriter';
import type { ImportResult } from '@/services/importTypes';
import { ALL_RECORDED_SLOT_KEYS, RECORDED_SPAN_SLOT_KEYS, type RecordedFieldKey } from '@/services/ifc/ifcTaskSlots';
import { createScratchDocumentContext } from './runtime/scratchDocument';
import { buildWriteIFCInput } from './ifcSaveInput';
import { MINUTE_MODEL_TIME_MODEL } from './migrations/minuteModel';
import { ownValue, recordById } from '@/utils/collections';

export function openMergePlanning(input: WriteIFCInput, side: 'uitvoer' | 'domein'): WriteIFCInput {
  const parsed = structuredClone(input) as ImportResult;
  if (side === 'domein') {
    parsed.timeModel = input.minuteModelPending ? undefined : MINUTE_MODEL_TIME_MODEL;
    parsed.resourceCalendars = parsed.resourceCalendars?.filter(c => c.id !== parsed.project.calendarId);
    for (const { time } of parsed.tasks) {
      delete time.interferingFloat;
      delete time.isNearCritical;
      delete time.floatPath;
    }
    if (input.recordedSourceFormat) {
      parsed.recordedTimesOrigin = 'ifc-own';
      parsed.recordedFields = recordedFieldsWritten(input);
    }
  }
  const { store } = createScratchDocumentContext();
  store.getState().openAsDocument(parsed, { name: 'mergecontrole.ifc', ref: null });
  return structuredClone(buildWriteIFCInput(store.getState(), 'merge'));
}

function recordedFieldsWritten(input: WriteIFCInput): Record<string, RecordedFieldKey[]> {
  const out: Record<string, RecordedFieldKey[]> = recordById();
  for (const task of input.tasks) {
    const withheld: readonly RecordedFieldKey[] = ownValue(input.withheldTaskTimeFields, task.id) ?? [];
    out[task.id] = [...ALL_RECORDED_SLOT_KEYS.filter(key => !withheld.includes(key)), ...RECORDED_SPAN_SLOT_KEYS];
  }
  return out;
}
