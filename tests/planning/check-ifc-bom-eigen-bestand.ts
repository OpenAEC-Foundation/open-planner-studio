import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  atBomVersion, differences, inputHashes, loadFiles, recorded, runBoundaries, runCases, sha256,
  placedNothing, stampSkipped,
  type Recording, type StepTrace,
} from './bomEigenBestand';
import { checkVoltooid } from './checkKit';

const extern = (step: StepTrace | undefined) => (step?.extra as { extern?: string } | undefined)?.extern;

const repo = join(dirname(fileURLToPath(import.meta.url)), '../..');
const recording = JSON.parse(readFileSync(join(repo, 'tests/planning/fixtures/main-bom-eigen-bestand.json'), 'utf8')) as Recording;
const root = mkdtempSync(join(tmpdir(), 'ops-bom-eigen-'));
const only = process.env.OPS_BOM_GEVALLEN ? new RegExp(process.env.OPS_BOM_GEVALLEN) : undefined;
let passed = 0, failed = 0;
function check(name: string, found: readonly string[]) {
  if (found.length === 0) { passed++; console.log(`OK ${name}`); }
  else { failed++; console.error(`XX ${name}: ${found.join(' | ').slice(0, 2000)}`); }
}

interface Expected { readonly outcome: boolean; readonly notices: readonly string[]; readonly disk?: string }
function expect(name: string, side: string, steps: readonly StepTrace[] | undefined, expected: Expected) {
  const last = steps?.at(-1);
  if (!last) return check(`${name} (${side})`, ['geen uitkomst']);
  const found: string[] = [];
  if (last.outcome !== expected.outcome) found.push(`uitkomst ${last.outcome}`);
  const keys = last.notices.map(notice => notice.split(' ')[0]);
  if (JSON.stringify(keys) !== JSON.stringify(expected.notices)) found.push(`meldingen ${JSON.stringify(last.notices)}`);
  if (expected.disk && last.disk !== expected.disk) found.push(`doel ${last.disk}`);
  check(`${name} (${side})`, found);
}

const writtenOnceAsBytes = (steps: readonly StepTrace[] | undefined): StepTrace[] | undefined =>
  steps?.map(step => ({ ...step, events: step.events.replace(/(^| )write_text_file:/g, '$1write_file:') }));
const flagOffOrSwitch = (name: string) => name.includes(', flag uit: ') || / wissel [^;]+$/.test(name);
const UNREADABLE = ['error:notifications.ifcUnreadableTargetSave'];

function earlierMoment(name: string): string | null {
  const at = /bij (lezing-(\d+)|bomversie)(?=;|$)/.exec(name);
  if (!at) return null;
  const to = at[1] === 'bomversie' ? 'lezing-1' : Number(at[2]) > 1 ? `lezing-${Number(at[2]) - 1}` : null;
  return to && name.split(`bij ${at[1]}`).join(`bij ${to}`);
}

function keptAtProofRead(pr: Record<string, StepTrace[]>, name: string, i: number): string | null {
  let at: string | null = name;
  while (at && pr[at]?.[i]?.openingProof && placedNothing(pr[at][i])) at = earlierMoment(at);
  if (at && !pr[at] && at.includes(' | worker | ')) at = at.replace(' | worker | ', ' | hier | ');
  const step = at ? pr[at]?.[i] : undefined;
  if (!at || !step) return `${name}: geen poging bij de lezing van het bewijs van openen`;
  return step.outcome === false && extern(step) === 'byte voor byte' ? null : `${name} → ${at}: uitkomst ${step.outcome}, extern ${extern(step)}`;
}
function keptBeforeStamp(pr: Record<string, StepTrace[]>, name: string, i: number): string | null {
  const at = name.replace(/bij lezing-\d+/g, 'bij rekenen');
  const step = pr[at]?.[i];
  if (at === name || !step) return `${name}: geen poging met de ingreep vóór de stempel`;
  return step.outcome === false && extern(step) === 'byte voor byte' ? null : `${name} → ${at}: uitkomst ${step.outcome}, extern ${extern(step)}`;
}
const CHANGED = ['error:notifications.ifcForeignTargetChanged'];

try {
  const files = await loadFiles(repo);
  const inputs = inputHashes(files);
  const changed = [...new Set([...Object.keys(recording.inputs), ...Object.keys(inputs)])].filter(k => recording.inputs[k] !== inputs[k]);
  check(`2212 de invoer is die van de opname van main ${recording.basis.slice(0, 9)}`,
    changed.map(k => `${k} is veranderd; maak de opname opnieuw met scripts/proef/maak-main-bom-eigen-bestand.mjs`));
  if (changed.length === 0) {
    const pr = await runCases(root, files, true, only);
    const names = only ? Object.keys(pr) : [...new Set([...Object.keys(recording.cases).filter(name => !flagOffOrSwitch(name)), ...Object.keys(pr)])];
    const expectation = (name: string) => recorded(recording, name);
    for (const name of names) {
      const mine = pr[name];
      if (atBomVersion(name)) {
        check(`2212 ${name}: wat er bij de hash van de BOM-versie op het doel komt, wordt niet overschreven`,
          !mine ? ['niet gedraaid'] : mine.flatMap(step => (extern(step) === 'overschreven' ? [`${step.step}: overschreven`] : [])));
        continue;
      }
      const main = name.includes(' | hier | ') ? writtenOnceAsBytes(expectation(name)) : expectation(name);
      check(`2212 ${name}: met BOM zoals main zonder BOM`,
        !main ? ['niet in de opname van main'] : !mine ? ['niet gedraaid'] : differences(main, mine));
    }

    const left = names.flatMap(name => {
      if (atBomVersion(name)) return [];
      return (expectation(name) ?? []).flatMap((step, i) => (extern(step) === 'byte voor byte' ? [{ name, i }] : []));
    });
    check(`2212 waar main de bytes van een ander liet staan, staan ze er na de PR byte voor byte nog (${left.length} gevallen)`,
      left.flatMap(({ name, i }) => {
        if (extern(pr[name]?.[i]) === 'byte voor byte') return [];
        const step = pr[name]?.[i], main = expectation(name)?.[i];
        if (main && stampSkipped(main, step) && placedNothing(step)) {
          const kept = keptBeforeStamp(pr, name, i);
          return kept ? [kept] : [];
        }
        if (!step?.openingProof || !placedNothing(step)) return [name];
        const kept = keptAtProofRead(pr, name, i);
        return kept ? [kept] : [];
      }));

    const kinds = ['pad', 'handle'] as const, routes = ['Ctrl+S', 'Automatisch opslaan'] as const;
    const roundThree = kinds.flatMap(kind => routes.map(how =>
      `LF | ${kind} | hier | ${how}, geopend, flag aan: een andere planning met BOM bij lezing-1`));
    if (!only) {
      check('2212 de gevallen van de review van ronde 3: weigeren en de andere planning met BOM laten staan, op main en de PR',
        roundThree.flatMap(name => [expectation(name), pr[name]].flatMap((steps, side) => {
          const last = steps?.at(-1);
          return last && last.outcome === false && extern(last) === 'byte voor byte' ? [] : [`${side ? 'PR' : 'main'} ${name}`];
        })));
      const atHash = names.filter(atBomVersion).map(name => extern(pr[name]?.at(-1)) ?? 'geen');
      console.log(`..  ingreep bij de hash van de BOM-versie: ${atHash.length} gevallen, ${atHash.filter(e => e === 'byte voor byte').length} met de bytes van de ander nog op het doel, ${atHash.filter(e => e === 'niet geplaatst').length} zonder die hash`);
    }

    const edges = await runBoundaries(root, files, true);
    const opened = sha256(files.lf), other = sha256(files.other);
    for (const kind of kinds) {
      const at = (name: string) => `${kind} | ${name}`;
      const wereld = at('extern een andere planning met BOM, in de wereld van het bestand');
      expect(`2212 grens ${wereld}: main weigert het als gewijzigd doel`, 'main', recording.boundaries[wereld], { outcome: false, notices: CHANGED, disk: other });
      expect(`2212 grens ${wereld}: de PR weigert het als onleesbaar doel`, 'PR', edges[wereld], { outcome: false, notices: UNREADABLE, disk: other });
      const terug = at('extern de geopende planning terug zonder BOM');
      expect(`2212 grens ${terug}: main schrijft`, 'main', recording.boundaries[terug], { outcome: true, notices: [] });
      expect(`2212 grens ${terug}: de PR weigert het als gewijzigd doel`, 'PR', edges[terug], { outcome: false, notices: CHANGED, disk: opened });
    }
    const kiezer = 'handle | recht geweigerd, een andere planning met BOM in de wereld van het bestand';
    expect(`2358 grens ${kiezer}: main opent de kiezer en slaat op`, 'main', recording.boundaries[kiezer],
      { outcome: true, notices: ['info:notifications.browserCannotOverwrite'] });
    expect(`2358 grens ${kiezer}: de PR weigert het oude bestand als onleesbaar doel`, 'PR', edges[kiezer], { outcome: false, notices: UNREADABLE });
    expect('2359 grens site: main slaat een nieuwe versie op', 'main', recording.boundaries['site | Ctrl+S'], { outcome: true, notices: [] });
    expect('2359 grens site: de PR weigert het als onleesbaar doel', 'PR', edges['site | Ctrl+S'], { outcome: false, notices: UNREADABLE });
    check('2212 de grensgevallen staan allemaal in de opname', Object.keys(edges).filter(name => !(name in recording.boundaries)));
  }
} finally { rmSync(root, { recursive: true, force: true }); }
console.log(`Eigen bestand met een BOM tegen main ${recording.basis.slice(0, 9)}: ${passed} geslaagd, ${failed} mislukt.`);
if (failed) process.exitCode = 1;
checkVoltooid();
