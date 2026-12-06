import { castDraft } from 'immer';
import { buildWriteIFCInput } from '@/services/documentData';
import { survivingUnreadableJson } from '@/services/ifc/ifcWriter';
import type { AppState } from './appStore';
import { currentAppState } from './immerDraft';

export function markSupersededJson(state: AppState): void {
  if (!state.ifcUnreadableJson?.some(entry => entry.values.some(value => !value.superseded))) return;
  const input = buildWriteIFCInput(currentAppState(state), 'merge');
  const marked = survivingUnreadableJson(input, true);
  if (marked !== input.ifcUnreadableJson) state.ifcUnreadableJson = castDraft(marked ?? null);
}
