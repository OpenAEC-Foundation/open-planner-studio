export class CsvDateImportError extends Error {
  constructor(readonly row: number, readonly column: string, readonly value: string) {
    super(`CSV record ${row}, column ${JSON.stringify(column)}: unrecognised date ${JSON.stringify(value)}. Use YYYY-MM-DD, DD-MM-YYYY or DD/MM/YYYY.`);
    this.name = 'CsvDateImportError';
  }
}
