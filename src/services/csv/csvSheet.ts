export const CSV_PLAN_COLUMNS = [
  'OPS Task ID',
  'WBS', 'Outline Level', 'Name', 'Duration (days)', 'Start', 'Finish',
  'Predecessors', 'Task Type', 'OPS Custom Task Type ID', 'Status', 'Completion (%)',
  'Actual Start', 'Actual Finish',
  'Critical', 'Total Float', 'Description',
] as const;

export function hasCsvPlanColumns(headers: readonly string[]) {
  return CSV_PLAN_COLUMNS.every((name, i) => headers[i] === name);
}

function detectDelimiter(content: string): string {
  let quoted = false;
  let semicolons = 0;
  let commas = 0;
  for (const ch of content) {
    if (ch === '"') quoted = !quoted;
    if (quoted) continue;
    if (ch === '\n' || ch === '\r') break;
    if (ch === ';') semicolons++;
    if (ch === ',') commas++;
  }
  return semicolons >= commas ? ';' : ',';
}

interface CsvLimits {
  maxRows: number;
  maxCols: number;
  maxCellChars: number;
}

function splitCSVRecords(content: string, delimiter: string, limits?: CsvLimits): string[] {
  const records: string[] = [];
  let inQuotes = false;
  let fieldStart = true;
  let start = 0;
  for (let i = 0; i < content.length; i++) {
    const ch = content[i];
    if (inQuotes) {
      if (ch === '"') {
        if (content[i + 1] === '"') i++;
        else inQuotes = false;
      }
    } else if (ch === '"' && fieldStart) {
      inQuotes = true;
      fieldStart = false;
    } else if (ch === '\n' || ch === '\r') {
      if (limits && records.length > limits.maxRows) throw new Error('Too many records');
      records.push(content.slice(start, i));
      if (ch === '\r' && content[i + 1] === '\n') i++;
      start = i + 1;
      fieldStart = true;
    } else {
      fieldStart = ch === delimiter || (fieldStart && (ch === ' ' || ch === '\t'));
    }
  }
  if (limits && inQuotes) throw new Error('Unclosed quote');
  records.push(content.slice(start));
  return records.filter(r => r.trim());
}

export function parseCSVLine(line: string, delimiter: string, limits?: CsvLimits): string[] {
  const fields: string[] = [];
  let current = '';
  let inQuotes = false;
  let fieldStart = true;

  for (let i = 0; i < line.length; i++) {
    const ch = line[i];
    const atFieldStart = fieldStart;
    fieldStart = false;
    if (inQuotes) {
      if (ch === '"') {
        if (i + 1 < line.length && line[i + 1] === '"') {
          current += '"';
          i++;
        } else {
          inQuotes = false;
        }
      } else {
        current += ch;
      }
    } else {
      if (ch === '"' && atFieldStart) {
        inQuotes = true;
      } else if (ch === delimiter) {
        if (limits && fields.length + 1 >= limits.maxCols) throw new Error('Too many columns');
        fields.push(current);
        current = '';
        fieldStart = true;
      } else {
        current += ch;
        if (atFieldStart && (ch === ' ' || ch === '\t')) fieldStart = true;
      }
    }
    if (limits && current.length > limits.maxCellChars) throw new Error('Cell too long');
  }
  fields.push(current);
  return fields;
}

export function csvSheet(content: string, limits?: CsvLimits) {
  const clean = content.replace(/^\uFEFF/, '');
  const delimiter = detectDelimiter(clean.trimStart());
  const lines = splitCSVRecords(clean, delimiter, limits);
  if (lines.length < 2) throw new Error('CSV file must have at least a header and one data row');
  return { headers: parseCSVLine(lines[0], delimiter, limits), lines, delimiter };
}
