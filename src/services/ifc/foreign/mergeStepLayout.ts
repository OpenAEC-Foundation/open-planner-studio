import { readIndexedIfcEntity } from '../ifcReader';
import { refsOutsideText } from './lossCheck';
import { MAX_STEP_ID, StepIndex, type StepIndexData } from './stepScanner';

export type StepPlacement = { readonly original: number; readonly shift: number }
  | { readonly id: number; readonly start: number; readonly entityStart: number; readonly end: number };

const decode = new TextDecoder('utf-8', { fatal: true });

export function stepIndexForPlacement(bytes: Uint8Array, source: StepIndexData, placements: readonly StepPlacement[],
  entityKind: number): StepIndex | undefined {
  const count = placements.length;
  const kind = new Uint8Array(count);
  const start = new Int32Array(count), end = new Int32Array(count), entStart = new Int32Array(count);
  const typeCode = new Int32Array(count), idNum = new Int32Array(count);
  const names = [...source.typeNames], typeIds = new Map(names.map((name, i) => [name, i]));
  const byNum = new Map<number, number>();
  const outOff = new Int32Array(count + 1), rawTargets: number[] = [], rawArgs: number[] = [];
  for (let i = 0; i < count; i++) {
    const piece = placements[i];
    outOff[i] = rawTargets.length;
    if ('original' in piece) {
      const { original, shift } = piece;
      kind[i] = source.kind[original];
      start[i] = source.start[original] + shift;
      end[i] = source.end[original] + shift;
      entStart[i] = source.entStart[original] < 0 ? -1 : source.entStart[original] + shift;
      typeCode[i] = source.typeCode[original];
      idNum[i] = source.idNum[original];
      for (let k = source.outOff[original]; k < source.outOff[original + 1]; k++) {
        rawTargets.push(source.idNum[source.outTarget[k]]);
        rawArgs.push(source.outArg[k]);
      }
    } else {
      const entity = readIndexedIfcEntity(decode.decode(bytes.subarray(piece.entityStart, piece.end)));
      if (!entity || entity.id !== String(piece.id)) return undefined;
      let code = typeIds.get(entity.type);
      if (code === undefined) {
        code = names.length;
        names.push(entity.type);
        typeIds.set(entity.type, code);
      }
      kind[i] = entityKind;
      start[i] = piece.start;
      entStart[i] = piece.entityStart;
      end[i] = piece.end;
      typeCode[i] = code;
      idNum[i] = piece.id;
      entity.args.forEach((value, argument) => {
        if (!value.includes('#')) return;
        for (const id of refsOutsideText(value)) {
          rawTargets.push(id);
          rawArgs.push(argument);
        }
      });
    }
    const id = idNum[i];
    if (id >= 0) {
      if (id > MAX_STEP_ID || byNum.has(id)) return undefined;
      byNum.set(id, i);
    }
    if (i > 0 && start[i] !== end[i - 1] || end[i] <= start[i] || end[i] > bytes.length) return undefined;
  }
  if (start[0] !== 0 || end[count - 1] !== bytes.length) return undefined;
  outOff[count] = rawTargets.length;
  const outTarget = new Int32Array(rawTargets.length), outArg = Int32Array.from(rawArgs);
  const inOff = new Int32Array(count + 1);
  for (let k = 0; k < rawTargets.length; k++) {
    const target = byNum.get(rawTargets[k]);
    if (target === undefined) return undefined;
    outTarget[k] = target;
    inOff[target + 1]++;
  }
  for (let k = 0; k < count; k++) inOff[k + 1] += inOff[k];
  const fill = inOff.slice(0, count);
  const inSource = new Int32Array(inOff[count]), inArg = new Int32Array(inOff[count]);
  for (let k = 0; k < count; k++) {
    for (let r = outOff[k]; r < outOff[k + 1]; r++) {
      const at = fill[outTarget[r]]++;
      inSource[at] = k;
      inArg[at] = outArg[r];
    }
  }
  return new StepIndex({ bytes, kind, start, end, entStart, typeCode, typeNames: names, idNum, byNum,
    outOff, outTarget, outArg, inOff, inSource, inArg, lineEnding: source.lineEnding, danglingRefCount: 0 });
}
