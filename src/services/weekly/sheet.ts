import { csvSheet, parseCSVLine } from '@/services/csv/csvSheet';
import { rowTexts } from '@/services/progressImport/parseProgressXlsx';
import { PROGRESS_IMPORT_LIMITS } from '@/services/progressImport/types';
import { readXlsxSheet, XLSX_LIMITS } from '@/services/xlsx/readXlsxSheet';
import { extensionOf } from '@/utils/filePath';

export interface WeeklySheet {
  name: string;
  headers: string[];
  rows: { number: number; cells: string[] }[];
}

export async function readWeeklySheet(file: { name: string; content: string; bytes?: Uint8Array }): Promise<WeeklySheet> {
  const { maxBytes, maxRows, maxCellChars } = PROGRESS_IMPORT_LIMITS;
  const extension = extensionOf(file.name);
  let rows: WeeklySheet['rows'];
  if (extension === 'xlsx' && file.bytes) {
    const sheet = await readXlsxSheet(file.bytes, { ...XLSX_LIMITS, maxBytes, maxRows: maxRows + 1 });
    rows = sheet.rows.map(row => {
      const cells = rowTexts(row, sheet.epoch1904);
      while (cells.length && !cells[cells.length - 1].trim()) cells.pop();
      return { number: row.rowNumber, cells };
    });
  } else if (extension === 'csv' && new TextEncoder().encode(file.content).length <= maxBytes) {
    const limits = { maxRows, maxCellChars, maxCols: XLSX_LIMITS.maxCols };
    const { lines, delimiter, headers } = csvSheet(file.content, limits);
    rows = lines.map((line, i) => ({ number: i + 1, cells: i ? parseCSVLine(line, delimiter, limits) : headers }));
  } else {
    throw new Error('Unsupported weekly list');
  }
  return weeklySheet(file.name, rows, extension === 'csv');
}

export function weeklySheet(name: string, sheetRows: WeeklySheet['rows'], everyRowFull = false): WeeklySheet {
  const { maxRows, maxCellChars } = PROGRESS_IMPORT_LIMITS;
  const rows = sheetRows.filter(row => row.cells.some(value => value.trim()));
  const headers = rows.shift()?.cells.map(value => value.trim()) ?? [];
  if (!rows.length || rows.length > maxRows || headers.length > XLSX_LIMITS.maxCols
    || headers.some(header => !header || header.length > maxCellChars)
    || new Set(headers).size !== headers.length
    || rows.some(row => row.cells.length > headers.length || (everyRowFull && row.cells.length !== headers.length)
      || row.cells.some(cell => cell.length > maxCellChars))) {
    throw new Error('Invalid weekly list');
  }
  return { name, headers, rows };
}
