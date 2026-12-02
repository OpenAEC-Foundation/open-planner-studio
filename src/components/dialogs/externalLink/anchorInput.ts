/** Waarde voor native date/datetime-local zonder een bestaande canonieke ankerwaarde te muteren. */
export function externalAnchorInputValue(value: string, hourMode: boolean): string {
  if (!value) return '';
  if (!hourMode) return value.slice(0, 10);
  if (/^\d{4}-\d{2}-\d{2}$/.test(value)) return `${value}T00:00`;
  const minute = /^(\d{4}-\d{2}-\d{2}T\d{2}:\d{2})/.exec(value);
  return minute?.[1] ?? value;
}
