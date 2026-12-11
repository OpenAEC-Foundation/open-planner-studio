import type { WriteIFCInput } from '@/services/ifc/ifcWriter';
import type { ImportResult } from '@/services/importTypes';
import { RECORDED_SLOT_KEYS, RECORDED_SPAN_SLOT_KEYS, type RecordedFieldKey } from '@/services/ifc/ifcTaskSlots';
import { createScratchDocumentContext } from './runtime/scratchDocument';
import type { StoreRuntimeOptions } from './runtime/storeRuntime';
import { buildWriteIFCInput } from './ifcSaveInput';
import { MINUTE_MODEL_TIME_MODEL } from './migrations/minuteModel';

export function openMergePlanning(
  input: WriteIFCInput,
  side: 'uitvoer' | 'domein',
  documentIds?: StoreRuntimeOptions['documentIds'],
): WriteIFCInput {
  const parsed = structuredClone(input) as ImportResult;
  if (side === 'domein') {
    parsed.timeModel = MINUTE_MODEL_TIME_MODEL;
    parsed.resourceCalendars = parsed.resourceCalendars?.filter(c => c.id !== parsed.project.calendarId);
    if (input.recordedSourceFormat) {
      parsed.recordedTimesOrigin = 'ifc-own';
      parsed.recordedFields = recordedFieldsWritten(input);
    }
  }
  const { store } = createScratchDocumentContext({ documentIds });
  store.getState().openAsDocument(parsed, { name: 'mergecontrole.ifc', ref: null });
  return structuredClone(buildWriteIFCInput(store.getState(), 'merge'));
}

export function openMergePlanningForVerification(input: WriteIFCInput, side: 'uitvoer' | 'domein' = 'uitvoer'): WriteIFCInput {
  let next = 0;
  return openMergePlanning(input, side, prefix => `mergecontrole-${prefix}-${++next}`);
}

function recordedFieldsWritten(input: WriteIFCInput): Record<string, RecordedFieldKey[]> {
  const out: Record<string, RecordedFieldKey[]> = {};
  for (const task of input.tasks) {
    const withheld = input.withheldTaskTimeFields?.[task.id] ?? [];
    out[task.id] = [...RECORDED_SLOT_KEYS.filter(key => !withheld.includes(key)), ...RECORDED_SPAN_SLOT_KEYS];
  }
  return out;
}
