import { collectProgressRows, mapColumnIndex, progressHeaderIssue, refuseSheet } from '@/services/progressImport/sheetColumns';
import { PROGRESS_IMPORT_LIMITS, type ProgressImportLimits, type ProgressSheet } from '@/services/progressImport/types';

interface TextRow { rowNumber: number; texts: string[] }

function textRows(text: string): TextRow[] {
  return text.split(/\r?\n/)
    .map((line, index) => ({ rowNumber: index + 1, line }))
    .filter(({ line }) => line.trim().length > 0)
    .map(({ rowNumber, line }) => ({ rowNumber, texts: line.split(';') }));
}

export function sheetFromText(text: string, limits: ProgressImportLimits = PROGRESS_IMPORT_LIMITS): ProgressSheet {
  const [header, ...data] = textRows(text);
  if (header === undefined) return refuseSheet('noKeyColumn');
  const colMap = mapColumnIndex(header.texts);
  const issue = progressHeaderIssue(colMap, data.length, limits);
  return issue ? refuseSheet(issue) : collectProgressRows(data, colMap, limits);
}
