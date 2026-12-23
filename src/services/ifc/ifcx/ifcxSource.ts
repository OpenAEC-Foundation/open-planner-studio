import type { WriteIFCInput } from '../ifcWriter';
import { loadIfcxSave } from './ifcxSave';
import { writeIfcx, writeIfcxWithChoices } from './ifcxWriter';

export interface IfcxSource {
  readonly text: string;
  readonly opened: WriteIFCInput;
}

const PINNED = new Date(0);
const KEPT_BASES = 4;
const bases: { text: string; base: string }[] = [];

function baseOf(source: IfcxSource): string {
  const known = bases.find(entry => entry.text === source.text);
  if (known) return known.base;
  const base = writeIfcx(source.opened, PINNED);
  bases.unshift({ text: source.text, base });
  bases.length = Math.min(bases.length, KEPT_BASES);
  return base;
}

const stamped = (timestamp: string) => JSON.stringify({ header: { timestamp } });

export async function writeIntoIfcxSource(
  input: WriteIFCInput, source: IfcxSource, writtenAt: Date = new Date(),
): Promise<{ content: string; literalCalendarIds: string[] }> {
  const ifcxSave = await loadIfcxSave();
  const ours = writeIfcxWithChoices(input, PINNED);
  const merged = ifcxSave.save(source.text, baseOf(source), ours.content);
  const content = merged === source.text ? merged
    : ifcxSave.save(merged, stamped(PINNED.toISOString()), stamped(writtenAt.toISOString()));
  return { content, literalCalendarIds: ours.literalCalendarIds };
}
