import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { scanForeignStep } from '@/services/ifc/foreign/oldOwnHeader';
import { checkVoltooid } from './checkKit';
import { mergeProblems } from './ifcMergeKern';
import {
  expectedReading, historyMatrixCases, matrixHistoryOf, matrixSource, runMatrixCase, MATRIX_SECOND_EDIT, MATRIX_TASK, type MatrixOpen,
  type MatrixReading,
} from './ifcHistoryMatrix';

const root = join(dirname(fileURLToPath(import.meta.url)), '../..');
const decode = (bytes: Uint8Array) => new TextDecoder().decode(bytes);

interface MainRound { readonly ok: boolean; readonly refusal?: string; readonly histories?: readonly number[]; readonly aan?: MatrixOpen; readonly uit?: MatrixOpen }
interface MainOutcome { readonly id: string; readonly opened: MatrixReading; readonly first: MainRound; readonly second?: MainRound }
const main = JSON.parse(readFileSync(join(root, 'tests/planning/fixtures/historie-matrix/main.json'), 'utf8')) as { basis: string; gevallen: MainOutcome[] };
const mainById = new Map(main.gevallen.map(m => [m.id, m]));

const lineOf = (bytes: Uint8Array, id: number) => new RegExp(`^#${id}=.*$`, 'm').exec(decode(bytes))?.[0];
const historyOf = (bytes: Uint8Array, id: number) => Number(new RegExp(`^#${id}=IFC\\w+\\('[^']*',#(\\d+),`, 'm').exec(decode(bytes))?.[1] ?? -1);
const refAt = (bytes: Uint8Array, id: number, arg: number) => Number((lineOf(bytes, id) ?? '').replace(/^#\d+=\w+\(/, '').split(',')[arg]?.replace('#', '') ?? -1);
const appVersionOf = (bytes: Uint8Array, history: number, arg = 1) => /^#\d+=IFCAPPLICATION\(#\d+,'([^']*)'/.exec(lineOf(bytes, refAt(bytes, history, arg)) ?? '')?.[1];
const historyArgs = (bytes: Uint8Array, id: number) => (lineOf(bytes, id) ?? '').replace(/^#\d+=IFCOWNERHISTORY\(/, '').replace(/\);$/, '').split(',');

function rawControlOutsideSource(source: Uint8Array, out: Uint8Array): string[] {
  const s = scanForeignStep(source), o = scanForeignStep(out);
  const text = (bytes: Uint8Array, index: typeof s, c: number) => decode(bytes.subarray(index.entityStart(c), index.end(c))).trim();
  const bad: string[] = [];
  for (let c = 0; c < o.count; c++) {
    if (!o.isEntity(c) || !/[\x00-\x1f\x7f]/.test(text(out, o, c))) continue;
    const sc = s.chunkOf(o.id(c));
    if (sc < 0 || text(source, s, sc) !== text(out, o, c)) bad.push(`#${o.id(c)}`);
  }
  return bad;
}

const cases = historyMatrixCases();
assert.deepEqual([...mainById.keys()].sort(), cases.map(c => c.id).sort(), 'de opname van main heeft precies de gevallen van de matrix');
let passed = 0, failed = 0, mainRefused = 0, mainCompared = 0;
const mainRefusals = new Map<string, number>();
const mainWrong: string[] = [];

for (const c of cases) {
  try {
    const outcome = await runMatrixCase(root, c);
    const source = new TextEncoder().encode(matrixSource(root, c));
    const recorded = matrixHistoryOf(c);
    const moves = c.history.endsWith('0.1') && (c.state === 'bewerkt' || c.state === 'hernoemd');
    const want = expectedReading(c, outcome.opened);
    const mainOutcome = mainById.get(c.id)!;
    let previous: Uint8Array = source;
    let twin: number | undefined;
    for (const [label, round, expected, mainRound] of [
      ['opslag 1', outcome.first, want, mainOutcome.first],
      ['opslag 2', outcome.second, { ...want, project: MATRIX_SECOND_EDIT }, mainOutcome.second],
    ] as const) {
      assert(round?.ok, `${label} weigert: ${round && !round.ok ? round.refusal : 'geen tweede opslag'}`);
      for (const flag of ['aan', 'uit'] as const) {
        const reading: MatrixOpen = round[flag];
        if ('blocked' in reading) assert(c.family === 'model' && flag === 'uit' && reading.blocked === 'building-model', `${label}, flag ${flag}: ${reading.blocked}`);
        else assert.deepEqual(reading, expected, `${label}, flag ${flag}: leest terug wat de planner zag`);
      }
      assert.equal(lineOf(round.bytes, recorded), lineOf(source, recorded), `${label}: de vastgelegde history #${recorded} is byte-gelijk`);
      for (const arg of [0, 1]) {
        const target = refAt(source, recorded, arg);
        assert.equal(lineOf(round.bytes, target), lineOf(source, target), `${label}: #${target} van de vastgelegde history is byte-gelijk`);
      }
      const mirror = (args: string[]) => args.filter((_, k) => k !== 1 && k !== 6).join(',');
      const twins = (decode(round.bytes).match(/^#\d+(?==IFCOWNERHISTORY\()/gm) ?? []).map(id => Number(id.slice(1)))
        .filter(id => id !== recorded && mirror(historyArgs(round.bytes, id)) === mirror(historyArgs(source, recorded)));
      assert(twins.length <= 1, `${label}: hooguit één verse history per vastgelegde history (${twins.map(id => `#${id}`).join(', ')})`);
      const history = historyOf(round.bytes, MATRIX_TASK);
      if (moves) {
        assert.notEqual(history, recorded, `${label}: de bewerkte taak verlaat de 0.1-history`);
        assert.equal(appVersionOf(round.bytes, history), '0.2', `${label}: haar verse history noemt de 0.2-applicatie`);
        assert.equal(appVersionOf(round.bytes, history, 6), '0.2', `${label}: ook als laatste wijziger`);
        assert.deepEqual(historyArgs(round.bytes, history).filter((_, k) => k !== 1 && k !== 6), historyArgs(source, recorded).filter((_, k) => k !== 1 && k !== 6),
          `${label}: de verse history draagt gebruiker, status, actie en datums van #${recorded}`);
        if (twin !== undefined) assert.equal(history, twin, `${label}: de taak houdt na heropenen dezelfde verse history`);
        twin = history;
      } else assert.equal(history, recorded, `${label}: de taak houdt haar vastgelegde history`);
      assert.deepEqual(mergeProblems(previous, round.bytes), [], `${label}: de uitvoercontrole keurt goed`);
      assert.deepEqual(rawControlOutsideSource(source, round.bytes), [], `${label}: een rauw stuurteken staat alleen in een byte-gelijk bronrecord`);
      if (mainRound?.ok) {
        const kept = new Set(round.histories);
        assert.deepEqual(mainRound.histories!.filter(h => !kept.has(h)), [], `${label}: elke history die main houdt, staat er ook`);
        for (const flag of ['aan', 'uit'] as const) {
          if (JSON.stringify(mainRound[flag]) === JSON.stringify(round[flag])) mainCompared++;
          else mainWrong.push(`${c.id}, ${label}, flag ${flag}`);
        }
      }
      previous = round.bytes;
    }
    if (!mainOutcome.first.ok) {
      mainRefused++;
      const kind = mainOutcome.first.refusal!.replace(/^merge-needs-phase2: /, '').replace(/ \(\d+\)$/, '');
      mainRefusals.set(kind, (mainRefusals.get(kind) ?? 0) + 1);
    }
    passed++;
  } catch (error) {
    failed++;
    console.log(`XX ${c.id}: ${error instanceof Error ? error.message : String(error)}`);
  }
}

const mainWrongCases = new Set(mainWrong.map(w => w.split(',')[0]));
for (const id of mainWrongCases) {
  assert(id.startsWith('pset|gedeeld-0.1|'), `${id}: main leest daar anders dan de planner zag, en alleen in het gemengde 0.1-bestand met de flag uit`);
}
console.log(`   ${cases.length} gevallen × flag aan en uit × twee opslagen = ${cases.length * 4} lezingen`);
console.log(`   main (${main.basis.slice(0, 9)}) weigert ${mainRefused} gevallen: ${[...mainRefusals].map(([k, n]) => `${k} ${n}`).join(', ')}`);
console.log(`   waar main slaagt: ${mainCompared} lezingen gelijk aan main, ${mainWrong.length} waar main iets anders leest dan de planner zag (${mainWrongCases.size} gevallen)`);
console.log(`Historiematrix: ${passed} geslaagd, ${failed} mislukt.`);
if (failed) process.exitCode = 1;
checkVoltooid();
