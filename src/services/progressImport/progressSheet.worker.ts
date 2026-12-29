import { parseProgressXlsx } from './parseProgressXlsx';
import type { ProgressSheet } from './types';

export type SheetRequest = { id: number; bytes?: Uint8Array };
export type SheetReply = { started: true } | { id: number; part: ProgressSheet; done: boolean };

const send = (reply: SheetReply) => self.postMessage(reply);
let sheet: ProgressSheet;
let offset = 0;
const BATCH_SIZE = 512;

self.onmessage = async ({ data }: MessageEvent<SheetRequest>) => {
  if (data.bytes) {
    sheet = await parseProgressXlsx(data.bytes);
    offset = 0;
  }
  const end = offset + BATCH_SIZE;
  const part = {
    fileIssue: sheet.fileIssue,
    rawRows: sheet.rawRows.slice(offset, end),
    detectionCells: sheet.detectionCells.slice(offset, end),
  };
  offset = end;
  send({ id: data.id, part, done: end >= sheet.rawRows.length && end >= sheet.detectionCells.length });
};

send({ started: true });
