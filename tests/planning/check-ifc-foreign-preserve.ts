// #804 fase 1b: de writer behoudt het vreemde deel (ontwerp "Gebouwmodel behouden in IFC en IFCX", §4.3, §4.4, §4.6,
// §4.10 eerste drie alinea's). Headless tegen `writeIfcMerge`; Opslaan gebruikt die nog niet (dat is 1c). Bewaakt:
//   1. elk corpusbestand met een vreemd deel, zonder wijziging: de merge schrijft, of weigert getypeerd
//      (`merge-needs-phase2`) met precies de verwachte gevallen. Schrijft hij, dan: kop, staart en elk niet-P-stuk
//      byte-gelijk met hetzelfde `#id` en in dezelfde volgorde; geen ander niet-P-stuk erbij; geen dubbel `#id`; hetzelfde
//      regeleinde; de herlezing geeft dezelfde planning en dezelfde bron-ids (`stepIds`); een tweede ronde is byte-gelijk;
//      geen object krijgt een tweede `Decomposes`, `Nests` of `HasContext`; niet meer `IfcProject` dan de bron;
//   2. varianten met een eigen planning (de structuur van Bonsai, maar zonder vreemde herkomst):
//      a. een tweede live-schema van een ander programma met een eigen taak: het schema en zijn relaties byte-gelijk,
//         de taak niet in het D-schema, een nieuwe taak wel, heropenen kiest hetzelfde D-schema;
//      b. het D-schema onder een vreemd werkplan (`r6opus-twee-werkplannen.na.ifc`): geen tweede `Decomposes`;
//      c. 'Proj' en 'Plan' (§4.4): het project is niet P; 'Proj' staat in `OPS_ProjectSettings` en blijft na herlezen;
//      d. een eigen bestand van v2026.7.2 met een los `IfcProject` (ook met een extra eenheid, millimeter of een model
//         onder het project): project, eenheden en context byte-gelijk, één `IfcProject`, daarna C, tweede ronde byte-gelijk;
//      e. CRLF met commentaar, een rauw Latin-1-byte en twee taken met dezelfde GlobalId;
//   3. de keuzes "de eerste X" van de lezer: na de merge dezelfde auteur en hetzelfde bedrijf (ook leeg), werkplan,
//      werkschema en projectkalender;
//   4. de bewerkingen van 1b (taak erbij, hernoemen, duur, toewijzing erbij): het vreemde deel blijft byte-gelijk en de
//      herlezing is gelijk aan dezelfde bewerking zonder vreemd deel;
//   5. elk geval van `merge-needs-phase2` met een kleine proef: de fout heeft de vaste code en de gevallen; met de
//      leesverliestoets (fixronde 2 van #867) de negen tegenvoorbeelden van ronde 2 en de normalisaties; met fixronde 3
//      (besluiten van Trias, 10 november 2026) de bronwaarden van (b) per soort slot (5h), de GlobalId van een eigen
//      hulpstuk (besluit 1, 5i) en de drie smalle soorten lay-out, schrijfvelden en toevoegingen (besluit 3, 5f);
//   6. de invarianten zelf: een uitvoer met een weggelaten, verschoven, verwisseld of gewijzigd vreemd stuk is rood.
// Exit 0 = alles groen.
import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { installDeterminism } from './ifcPariteitKern';
import {
  applyEdit, fixedCatalogEdits, savedCatalogStart, fixedSequenceEdits, savedSequenceStart, basicEdits, canon, cloneDomain, concat, doubleMemberships, firstDiff, mergeProblems, openForeign, openForeignRaw, plannerEdits, sameBytes, settle,
  lossProbe, reopenPlain, shownAfterOpen, tryMerge,
  type Domain, type Opened,
} from './ifcMergeKern';
import { applyTaskProgress, loadStore, openInStore, storeEdit } from './ifcAppRoute';
import { assignmentOrigin } from '@/services/ifc/foreign/assignmentOrigin';
import { MergeNeedsPhase2Error, checkMergeOutput, prepareIfcWrite, mergeIdPlan, writeIfcMerge, type OwnOutputCheck } from '@/services/ifc/foreign/mergeWriter';
import { planningDifference, sameWrittenPlanning } from '@/services/ifc/foreign/planningCanon';
import { changedScopes, lossCheck, parseOutLine, pristineDomain, sameDuration, sameNumber, type OutLine } from '@/services/ifc/foreign/lossCheck';
import { scanStep, type StepIndex } from '@/services/ifc/foreign/stepScanner';
import type { Task } from '@/types/task';
import { classify } from '@/services/ifc/foreign/classify';
import { slotTableNamed } from '@/services/ifc/ifcSlotTables';
import { sourceFormWhereUnchanged } from '@/services/ifc/foreign/sourceForm';
import { readIFC } from '@/services/ifc/ifcReader';
import { writeIFC } from '@/services/ifc/ifcWriter';
import { ifcJson, ifcStr } from '@/services/ifc/ifcPsets';
import { decodeStepText } from '@/services/ifc/stepText';
import { projectInfoPatch } from '@/state/projectInfoPatch';
import { checkVoltooid } from './checkKit';
import { TINY_PNG } from './houseStyleFixture';
import { logoFromStored } from '@/utils/houseStyle';
import type { Project } from '@/types/project';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..', '..');
const reseed = installDeterminism();
const FOREIGN = join(ROOT, 'tests/fixtures/ifc-foreign');

let checks = 0;
const diffs: string[] = [];
const ok = (label: string, cond: boolean) => { checks++; if (!cond) diffs.push(label); };
const eq = (label: string, got: unknown, want: unknown) => {
  checks++;
  const g = JSON.stringify(got);
  const w = JSON.stringify(want);
  if (g !== w) diffs.push(`${label}: ${g?.slice(0, 300)} ≠ ${w?.slice(0, 300)}`);
};
const enc = new TextEncoder();
/** Byte ↔ teken één op één (geen `TextDecoder('latin1')`: dat is windows-1252 en verandert 0x80–0x9F). */
const latin1 = (s: string) => Uint8Array.from(s, c => c.charCodeAt(0));
const text = (b: Uint8Array) => {
  let s = '';
  for (let i = 0; i < b.length; i += 8192) s += String.fromCharCode(...b.subarray(i, i + 8192));
  return s;
};
const read = (rel: string) => new Uint8Array(readFileSync(join(ROOT, rel)));

// Na stuk 1 vraagt een proef op herschrijven om een echte bewerking. De projectbeschrijving
// veranderen laat de naam/structuur van de getoetste objecten ongemoeid; de hele apppayload komt terug.
const rewrite = (d: Domain) => storeEdit(d, state => {
  state.setProject({ description: `${d.project.description} (herschrijfproef)` });
});

// ── Hulp: lidmaatschappen en tellingen in een bestand ──

const countType = (bytes: Uint8Array, type: string) => {
  const index = scanStep(bytes);
  let n = 0;
  for (let i = 0; i < index.count; i++) if (index.isEntity(i) && index.type(i) === type) n++;
  return n;
};
/** De regel (zonder regeleinde) van entiteit `#id`, of ''. */
function lineOf(bytes: Uint8Array, id: string): string {
  const index = scanStep(bytes);
  for (let i = 0; i < index.count; i++) {
    if (index.isEntity(i) && index.id(i) === id) return text(bytes.subarray(index.entityStart(i), index.end(i))).trim();
  }
  return '';
}
/** De relaties van een type in een bestand, als `relating → [related]`. */
function relationsOf(bytes: Uint8Array, type: string, relatingArg: number, relatedArg: number): { id: string; relating: string; related: string[] }[] {
  const index: StepIndex = scanStep(bytes);
  const out: { id: string; relating: string; related: string[] }[] = [];
  for (let i = 0; i < index.count; i++) {
    if (!index.isEntity(i) || index.type(i) !== type) continue;
    const relating = index.refAt(i, relatingArg);
    out.push({ id: index.id(i), relating: relating >= 0 ? index.id(relating) : '', related: index.refsAt(i, relatedArg).filter(x => x >= 0).map(x => index.id(x)) });
  }
  return out;
}

/** Eén volledige ronde: openen, merge zonder wijziging (of met `edit`), alle invarianten, herlezen en een tweede ronde. */
async function roundTrip(label: string, bytes: Uint8Array, edit?: (d: Domain) => void | Promise<Domain | void>): Promise<{ out: Uint8Array; reread: Opened; opened: Opened } | undefined> {
  const opened = await openForeign(bytes);
  const source = opened.ifcSource;
  if (!source?.foreign) { diffs.push(`${label}: geen vreemd deel na openen`); checks++; return undefined; }
  let d = cloneDomain(opened);
  const next = await edit?.(d);
  if (next) d = next;
  let out: Uint8Array;
  try { out = await writeIfcMerge(d, source); } catch (e) {
    diffs.push(`${label}: de merge weigert (${e instanceof MergeNeedsPhase2Error ? e.cases.map(c => `${c.kind}: ${c.detail}`).slice(0, 3).join(' | ') : (e as Error).message})`);
    checks++;
    return undefined;
  }
  ok(`${label}: de uitvoer is één Uint8Array`, out instanceof Uint8Array && out.length > 0);
  eq(`${label}: invarianten`, mergeProblems(bytes, out), []);
  ok(`${label}: geen nieuw dubbel lidmaatschap`, doubleMemberships(out).every(k => doubleMemberships(bytes).includes(k)));
  ok(`${label}: niet meer IfcProject dan de bron`, countType(out, 'IFCPROJECT') <= Math.max(1, countType(bytes, 'IFCPROJECT')));
  const reread = await openForeign(out);
  // De planning die de planner zag, zoals de app haar na openen toont (vervolg-PR van #867): zonder bewerking het domein na
  // openen, met een bewerking hetzelfde domein na de herberekening bij openen (`shownAfterOpen`). Of wat een gewone opslag
  // en heropenen geeft (`reopenPlain`): de lezer leidt bij heropenen soms iets af dat niet in het domein stond (een rest uit
  // het percentage), en dat doet hij ook na een gewone opslag.
  const want = canon(edit ? await shownAfterOpen(d) : opened, reseed);
  const got = canon(reread, reseed);
  const same = got === want || (edit !== undefined && got === canon(await reopenPlain(d), reseed));
  ok(`${label}: herlezen geeft dezelfde planning${same ? '' : ` (${firstDiff(got, want)})`}`, same);
  if (!edit) {
    const kept = Object.entries(source.stepIds).filter(([k, v]) => reread.ifcSource?.stepIds[k] !== v);
    eq(`${label}: herlezen geeft dezelfde bron-ids (stepIds)`, kept.slice(0, 5), []);
  }
  const second = reread.ifcSource ? await tryMerge(cloneDomain(reread), reread.ifcSource) : undefined;
  if (!second?.ok) {
    diffs.push(`${label}: tweede ronde ${second ? `weigert (${second.kinds.join(', ')})` : 'zonder bron'}`);
    checks++;
  } else {
    ok(`${label}: tweede ronde byte-gelijk${sameBytes(second.bytes, out) ? '' : ` (${firstDiff(text(second.bytes), text(out))})`}`, sameBytes(second.bytes, out));
  }
  return { out, reread, opened };
}

// ── 1. Het corpus, zonder wijziging ──

/** De modellen met een kleine eigen planning die al vóór fixronde 3 schreven (geen oud eigen bestand). */
const WRITES_FOREIGN_PLANNING: ReadonlySet<string> = new Set(['complexe-instanties.ifc', 'model-ifc4.ifc', 'model-ifc4x3.ifc']);
const BONSAI_WRITES: ReadonlySet<string> = new Set(['bonsai-4d.ifc', 'crlf-commentaar.ifc', 'dubbele-globalids.ifc', 'latin1.ifc',
  'twee-werkplannen.ifc']);
const BONSAI = ['niet-gedragen', 'vreemde-herkomst'];
/** Bestanden van een ander programma: ze weigeren met deze gevallen. */
const REFUSED: Readonly<Record<string, readonly string[]>> = {
  'council/proef-bonsai-achtig.ifc': BONSAI, 'council/r5sol-parallelle-relaties.ifc': BONSAI,
  'council/r6opus-twee-werkplannen.ifc': BONSAI, 'council/r6opus-twee-werkplannen.na.ifc': BONSAI,
  'council/r6sol-herkomst-na-eerste-opslag.ifc': BONSAI, 'council/r7fable-eigen-oh-planning.ifc': BONSAI,
  'council/fix2-vendor-ops.ifc': ['niet-gedragen', 'vreemde-herkomst'],
  'council/r6sol-losse-bonsai-toewijzing.ifc': BONSAI,
};
/** Wat de lezer naast de planning geeft (de vorm van het bestand) en de store na openen zet (de omzetting is gedaan, de
 *  herkomst van een import): geen planning, en de writer leidt het niet uit het domein af. */
const READ_ONLY_KEYS: ReadonlySet<string> = new Set([
  'timeModel', 'milestonesAtDayEnd', 'recordedFields', 'recordedTimesOrigin', 'minuteModelPending', 'importPristine', 'ifcPlanningRepairs',
]);
const corpus = [
  ...readdirSync(FOREIGN).filter(f => f.endsWith('.ifc')),
  ...readdirSync(join(FOREIGN, 'council')).filter(f => f.endsWith('.ifc')).map(f => `council/${f}`),
].sort();
let written = 0;
let refused = 0;
let ownWritten = 0;
for (const file of corpus) {
  const bytes = new Uint8Array(readFileSync(join(FOREIGN, file)));
  let opened: Opened;
  try { opened = await openForeign(bytes); } catch { continue; } // het IFC2X3-model blijft geweigerd bij openen
  if (!opened.ifcSource?.foreign) continue;
  const foreignWant = REFUSED[file];
  if (foreignWant) {
    const unchanged = await tryMerge(cloneDomain(opened), opened.ifcSource);
    ok(`${file}: zonder bewerking schrijft dezelfde bronbytes`, unchanged.ok && sameBytes(unchanged.bytes, bytes));
    const outcome = await tryMerge(await rewrite(cloneDomain(opened)), opened.ifcSource);
    if (outcome.ok) { diffs.push(`${file}: met gewijzigde projectbeschrijving werd weigeren verwacht`); checks++; continue; }
    eq(`${file}: de gevallen van de weigering`, outcome.kinds, foreignWant);
    eq(`${file}: de vaste code`, outcome.error.code, 'merge-needs-phase2');
    ok(`${file}: elk geval heeft een id en een uitleg`, outcome.error.cases.every(c => c.detail.length > 0));
    ok(`${file}: elk niet-gedragen geval heeft het veld`, outcome.error.cases.every(c => c.kind !== 'niet-gedragen' || c.field !== undefined));
    refused++;
    continue;
  }
  // Elk ander bestand schrijft: een model met een eigen planning, ook van een oudere versie (fixronde 3).
  if (!await roundTrip(file, bytes)) continue;
  written++;
  if (BONSAI_WRITES.has(file)) {
    const edited = await roundTrip(`${file} met gewijzigde projectbeschrijving`, bytes, rewrite);
    if (edited) {
      const before = classify(scanStep(bytes)).foreignOrigin.map(c => scanStep(bytes).id(c));
      const outIndex = scanStep(edited.out);
      eq(`${file}: elk stuk van Bonsai houdt na opslaan zijn herkomst`, classify(outIndex).foreignOrigin.map(c => outIndex.id(c)).filter(id => before.includes(id)).length,
        before.filter(id => outIndex.chunkOf(id) >= 0).length);
    }
    const leaf = opened.tasks.find(t => t.childIds.length === 0);
    const renamed = leaf && await roundTrip(`${file} met een hernoemde taak`, bytes, d => storeEdit(d, s => { s.updateTask(leaf.id, { name: `${leaf.name} (hernoemd)` }); }));
    if (renamed) {
      const sourceIndex = scanStep(bytes), outIndex = scanStep(renamed.out);
      const KEPT: Readonly<Record<string, readonly string[]>> = { IfcTask: ['ownerHistory', 'status'], IfcWorkPlan: ['ownerHistory', 'creators'],
        'IfcWorkSchedule (live)': ['ownerHistory', 'creators'], IfcRelAssignsToProcess: ['ownerHistory', 'quantityInProcess'] };
      for (const [id, piece] of opened.ifcSource.sourceSlots ?? []) {
        const o = outIndex.chunkOf(String(id));
        for (const key of KEPT[piece.table] ?? []) {
          if (o >= 0 && outIndex.type(o) === sourceIndex.type(sourceIndex.chunkOf(String(id)))) {
            const k = slotTableNamed(piece.table)!.slots.findIndex(slot => slot.key === key);
            eq(`${file} met een hernoemde taak: #${id}.${key} byte-gelijk`, outIndex.argTokens(o)![k].trim(), piece.slots.get(key)!.trim());
          }
        }
      }
    }
  } else if (!WRITES_FOREIGN_PLANNING.has(file)) ownWritten++;
  // O1 is niet leeg: zonder bewerking is het domein dat de merge schrijft (`sourceFormWhereUnchanged`: wat alleen het openen
  // veranderde, in de vorm van de bron) gelijk aan het domein van de toets (`changedScopes`).
  const index = scanStep(bytes);
  const pristine = await pristineDomain(index, classify(index), opened.ifcSource);
  // Velden van de lezing die geen planning zijn en die de writer niet uit het domein schrijft, tellen niet.
  const changed = [...changedScopes(sourceFormWhereUnchanged(cloneDomain(opened), opened.ifcSource.opened, pristine).input, pristine).keys]
    .filter(k => !READ_ONLY_KEYS.has(k));
  eq(`${file}: zonder bewerking verandert er niets (O1)`, changed.slice(0, 3), []);
}
eq('corpus: elk bestand uit REFUSED en BONSAI_WRITES bestaat',
  [...Object.keys(REFUSED), ...BONSAI_WRITES].filter(f => !corpus.includes(f)), []);
ok(`corpus: minstens negentien eigen bestanden schrijven zonder wijziging (${ownWritten})`, ownWritten >= 19);

// ── 2. Varianten met een eigen planning ──

const BASE = 'tests/fixtures/ifc-foreign/council/r6sol-twee-werkplannen.ifc';
// De bronnen van de proeven, zoals de huidige writer ze schrijft (`settle`, fixronde 2 van #867): zonder wijziging komen
// ze door de leesverliestoets, dus meet elke proef hieronder alleen haar eigen waarde.
const settledText = async (bytes: Uint8Array) => new TextDecoder().decode(await settle(bytes));
const baseText = await settledText(read(BASE));
const eigen = await settledText(read('tests/fixtures/ifc-foreign/eigen-plus-model.ifc'));
const r4 = await settledText(read('tests/fixtures/ifc-foreign/council/r4-k1.ifc'));
/** Een wand van Revit, zodat een eigen voorbeeld een vreemd deel heeft. */
const REVIT_WALL = [
  "#90001=IFCORGANIZATION($,'Arch',$,$,$);",
  "#90002=IFCAPPLICATION(#90001,'1','Revit','RVT');",
  "#90003=IFCPERSON($,'Ontwerper',$,$,$,$,$,$);",
  '#90004=IFCPERSONANDORGANIZATION(#90003,#90001,$);',
  '#90005=IFCOWNERHISTORY(#90004,#90002,$,.ADDED.,$,$,$,1);',
  "#90006=IFCWALL('2O2Fr$t4X7Zf8NOew3FLOX',#90005,'Wand',$,$,$,$,$,$);",
];
/** Voeg regels toe vóór de laatste `ENDSEC;`. */
const withLines = (src: string, lines: readonly string[]) => {
  const at = src.lastIndexOf('ENDSEC;');
  return `${src.slice(0, at)}${lines.map(l => `${l}\n`).join('')}${src.slice(at)}`;
};
/** Vervang de regel die met `prefix` begint (of haal hem weg met `null`). */
const replaceLine = (src: string, prefix: string, line: string | null) => {
  const lines = src.split('\n');
  const k = lines.findIndex(l => l.startsWith(prefix));
  if (k < 0) throw new Error(`geen regel ${prefix}`);
  if (line === null) lines.splice(k, 1); else lines[k] = line;
  return lines.join('\n');
};
/** De showcase met een wand van Revit, zoals de writer haar schrijft. */
const showcaseApp = await settledText(enc.encode(withLines(new TextDecoder().decode(read('public/examples/showcase-appartementencomplex.ifc')), REVIT_WALL)));

// 2a. Een tweede live-schema van Revit (#907) met een eigen taak (#909) in zijn eigen IfcRelNests en
// IfcRelAssignsToControl, onder het tweede werkplan (#906). Zoals het tweede schema in `bonsai-4d.ifc`.
// De nieuwe eigen taken hieronder hebben de tijden van taak #57 (#56): met een dag van 07:00 tot 16:00 zou de lezer de
// kalender als uurkalender van 9 uur lezen, en dan draagt hij `HoursPerDay` van de bron niet (de leesverliestoets weigert).
const SECOND_SCHEDULE = [
  "#907=IFCWORKSCHEDULE('3tweedeSchema000000000',#903,'Schema van Revit',$,$,$,'2026-08-26T20:21:10',$,$,$,$,$,'2026-09-01T07:00:00','2026-09-02T07:00:00',.PLANNED.);",
  "#908=IFCTASKTIME('Taak van het tweede schema Time',.PREDICTED.,$,.WORKTIME.,'P0Y0M2D','2026-09-01T07:00:00','2026-09-02T07:00:00','2026-09-01T07:00:00','2026-09-02T07:00:00','2026-09-01T07:00:00','2026-09-02T07:00:00','P0Y0M0D','P0Y0M0D',.F.,$,$,$,$,$,$);",
  "#909=IFCTASK('3tweedeTaak00000000000',#6,'Taak van het tweede schema',$,$,'2',$,$,$,.F.,$,#908,.CONSTRUCTION.);",
  "#910=IFCRELNESTS('0tweedeNest00000000000',#903,'WBS van Revit','Twee leden',#907,(#909));",
  "#911=IFCRELASSIGNSTOCONTROL('1tweedeCtrl00000000000',#903,$,$,(#909),$,#907);",
  "#912=IFCRELAGGREGATES('2tweedeAgg000000000000',#903,$,$,#906,(#907));",
];
const secondSchedule = enc.encode(withLines(baseText, SECOND_SCHEDULE));
{
  const label = 'tweede live-schema';
  const r = await roundTrip(label, secondSchedule);
  if (r) {
    const taskIds = new Set(r.opened.tasks.map(t => t.name));
    ok(`${label}: de taak van het tweede schema staat in de planning`, taskIds.has('Taak van het tweede schema'));
    const ownOf54 = [
      ...relationsOf(r.out, 'IFCRELASSIGNSTOCONTROL', 6, 4).filter(x => x.relating === '54'),
      ...relationsOf(r.out, 'IFCRELNESTS', 4, 5).filter(x => x.relating === '54'),
    ];
    ok(`${label}: het D-schema heeft een eigen control en nest`, ownOf54.length >= 2);
    eq(`${label}: de taak van het tweede schema staat niet in het D-schema`, ownOf54.filter(x => x.related.includes('909')).map(x => x.id), []);
    eq(`${label}: heropenen kiest hetzelfde D-schema`, r.reread.ifcSource?.stepIds[Object.keys(r.reread.ifcSource.stepIds).find(k => k.startsWith('ws:')) ?? ''], 54);
  }
  // Een nieuwe taak komt onder het eerste schema.
  const added = await roundTrip(`${label} + nieuwe taak`, secondSchedule, async (d) => basicEdits(d).find(e => e.kind === 'taak-erbij')!.apply(d));
  if (added) {
    const newId = /#(\d+)=IFCTASK\('[^']*',#\d+,'Nieuwe taak 1b'/.exec(text(added.out))?.[1] ?? '';
    ok(`${label} + nieuwe taak: de nieuwe taak staat in de uitvoer`, newId !== '');
    ok(`${label} + nieuwe taak: onder het D-schema (nest en control)`,
      relationsOf(added.out, 'IFCRELNESTS', 4, 5).some(x => x.relating === '54' && x.related.includes(newId))
      && relationsOf(added.out, 'IFCRELASSIGNSTOCONTROL', 6, 4).some(x => x.relating === '54' && x.related.includes(newId)));
  }
}

// 2b. Het D-schema hangt alleen onder het tweede (vreemde) werkplan, zoals in `r6opus-twee-werkplannen.na.ifc`.
{
  const label = 'D-schema onder een vreemd werkplan';
  const src = withLines(replaceLine(baseText, '#55=', null), ["#907=IFCRELAGGREGATES('0schemaOnderTweede0000',#903,$,$,#906,(#54));"]);
  const r = await roundTrip(label, enc.encode(src));
  if (r) {
    eq(`${label}: geen object met twee Decomposes of Nests`, doubleMemberships(r.out), []);
    eq(`${label}: geen eigen aggregatie van het D-schema`, relationsOf(r.out, 'IFCRELAGGREGATES', 4, 5).filter(x => x.related.includes('54')).map(x => x.id), ['907']);
  }
}

// 2c. 'Proj' (§4.4): een eigen planning onder het project van een model. Het project is C, dus niet P. Het eigen werkplan
// heet zoals het project (de writer leidt die naam af). Een werkplan 'Plan' naast project 'Proj' heeft een naam die de
// writer niet terugschrijft; sinds fixronde 3 zet (b) hem terug (sectie 5b).
{
  const label = "project 'Proj'";
  const src = eigen.replace(/^(#\d+=IFCPROJECT\('[^']*',#\d+,)'[^']*'/m, "$1'Proj'").replace(/^(#\d+=IFCWORKPLAN\('[^']*',#\d+,)'[^']*'/m, "$1'Proj'");
  const bytes = enc.encode(src);
  const sourceIndex = scanStep(bytes);
  const sourceCls = classify(sourceIndex);
  let projectChunk = -1;
  for (let i = 0; i < sourceIndex.count; i++) if (sourceIndex.isEntity(i) && sourceIndex.type(i) === 'IFCPROJECT') projectChunk = i;
  ok(`${label}: in de bron is het project niet P`, projectChunk >= 0 && sourceCls.classes[projectChunk] !== 1);
  const r = await roundTrip(`${label} na een bewerking`, bytes, rewrite);
  if (r) {
    eq(`${label}: na openen`, r.opened.project.name, 'Proj');
    eq(`${label}: één IfcProject, byte-gelijk aan de bron`, [countType(r.out, 'IFCPROJECT'), lineOf(r.out, sourceIndex.id(projectChunk))], [1, lineOf(bytes, sourceIndex.id(projectChunk))]);
    ok(`${label}: de naam staat in OPS_ProjectSettings`, text(r.out).includes("IFCPROPERTYSINGLEVALUE('ProjectName',$,IFCTEXT('Proj'),$)"));
    eq(`${label}: na herlezen`, r.reread.project.name, 'Proj');
  }
}

// 2d. Een eigen bestand van v2026.7.2 met een los IfcProject (fixronde 1 van #867, BLOKKEERT 2; besluit wrakko 9 november
// 2026). Project, eenheden en context zijn in de bron V; de gewone merge laat ze byte-gelijk staan. Na het eerste opslaan
// is het project C (`classify`: `ProjectName` in OPS_ProjectSettings), dus ook de tweede ronde is een merge: byte-gelijk,
// met één IfcProject. Met de proeven van Sol (een massa-eenheid erbij) en Terra (millimeter in plaats van meter), en die
// van wrakko: een model van een ander programma onder dat project, zoals Bonsai het schrijft.
const OLD_OWN = 'tests/planning/fixtures/oude-tags/v2026.7.2-woongebouw-nieuwbouw.ifc';
await roundTrip('v2026.7.2 zoals opgeslagen', read(OLD_OWN));
// Voor de proeven hieronder: de resources in de lay-out van nu (LongDescription, Usage, BaseCosts en BaseQuantity leeg),
// daarna `settle`.
const oldText = text(await settle(latin1(text(read(OLD_OWN)).split(',$,$,$,$,.USERDEFINED.);').join(',$,$,$,$,$,$,.USERDEFINED.);'))));
const OLD_MODEL = [
  "#9100=IFCPERSON($,'Modelleur',$,$,$,$,$,$);",
  "#9101=IFCORGANIZATION($,'IfcOpenShell',$,$,$);",
  '#9102=IFCPERSONANDORGANIZATION(#9100,#9101,$);',
  "#9103=IFCAPPLICATION(#9101,'0.8.0','Bonsai','Bonsai');",
  '#9104=IFCOWNERHISTORY(#9102,#9103,.READWRITE.,.ADDED.,1767268800,#9102,#9103,1767268800);',
  "#9105=IFCSITE('1hmdB8sWkqNaYGbHVTqH7m',#9104,'Terrein',$,$,$,$,$,.ELEMENT.,$,$,$,$,$);",
  "#9106=IFCBUILDING('0nzaF7HzRLQiJzWJUv7jb9',#9104,'Gebouw',$,$,$,$,$,.ELEMENT.,$,$,$);",
  "#9107=IFCBUILDINGSTOREY('2Yu_ER7xRbKmEePdDO4n3l',#9104,'Begane grond',$,$,$,$,$,.ELEMENT.,0.);",
  "#9108=IFCWALL('242F3AJ$ylGv3IUzUFH5GA',#9104,'Wand A',$,$,$,$,$,$);",
  "#9109=IFCRELAGGREGATES('1CzF1RtKY7Mk4G4G19UaJf',#9104,$,$,#13,(#9105));",
  "#9110=IFCRELAGGREGATES('086uMHkomrXvegkmkDXq7n',#9104,$,$,#9105,(#9106));",
  "#9111=IFCRELAGGREGATES('086uMHkomrXvegkmkDXq7o',#9104,$,$,#9106,(#9107));",
  "#9112=IFCRELCONTAINEDINSPATIALSTRUCTURE('3e_i_5xIJ8piwr$BUMaHmD',#9104,$,$,(#9108),#9107);",
];
const OLD_VARIANTS: readonly { label: string; src: string; keep: readonly string[] }[] = [
  { label: 'v2026.7.2 met een los IfcProject', src: oldText, keep: ['7', '8', '9', '12', '13'] },
  {
    label: 'v2026.7.2 + massa-eenheid (Sol)',
    src: withLines(oldText.replace('#9=IFCUNITASSIGNMENT((#7,#8));', '#9=IFCUNITASSIGNMENT((#7,#8,#9001));'), ['#9001=IFCSIUNIT(*,.MASSUNIT.,.KILO.,.GRAM.);']),
    keep: ['7', '8', '9', '9001', '12', '13'],
  },
  {
    label: 'v2026.7.2 in millimeter (Terra)',
    src: oldText.replace('#7=IFCSIUNIT(*,.LENGTHUNIT.,$,.METRE.);', '#7=IFCSIUNIT(*,.LENGTHUNIT.,.MILLI.,.METRE.);'),
    keep: ['7', '8', '9', '12', '13'],
  },
  {
    label: 'v2026.7.2 met een model onder het project (wrakko)',
    src: withLines(oldText, OLD_MODEL),
    keep: ['7', '8', '9', '12', '13', ...OLD_MODEL.map(l => /^#(\d+)=/.exec(l)![1])],
  },
];
for (const v of OLD_VARIANTS) {
  ok(`${v.label}: de proef verandert de bron`, v === OLD_VARIANTS[0] || v.src !== oldText);
  const bytes = latin1(v.src);
  const r = await roundTrip(`${v.label} na een bewerking`, bytes, rewrite);
  if (!r) continue;
  eq(`${v.label}: één IfcProject`, countType(r.out, 'IFCPROJECT'), 1);
  // Project, eenheden, context (en het model) byte-gelijk, met hetzelfde #id. Het project is hetzelfde object: de eigen
  // psets van het project (OPS_Project en OPS_ProjectSettings) wijzen naar #13.
  eq(`${v.label}: byte-gelijk met hetzelfde #id`, v.keep.filter(id => lineOf(r.out, id) !== lineOf(bytes, id) || !lineOf(bytes, id)), []);
  ok(`${v.label}: de psets van het project hangen aan het project van de bron (#13)`,
    relationsOf(r.out, 'IFCRELDEFINESBYPROPERTIES', 5, 4).filter(x => x.related.includes('13')).length >= 2);
  const outIndex = scanStep(r.out);
  const outCls = classify(outIndex);
  const classOf = (id: string) => { for (let i = 0; i < outIndex.count; i++) if (outIndex.isEntity(i) && outIndex.id(i) === id) return outCls.classes[i]; return -1; };
  eq(`${v.label}: na het eerste opslaan is het project C, net als eenheden en context`, ['13', '9', '12'].map(classOf), [2, 2, 2]);
  ok(`${v.label}: na herlezen nog een vreemd deel (de tweede ronde is een merge)`, r.reread.ifcSource?.foreign === true);
  eq(`${v.label}: de naam blijft`, r.reread.project.name, 'Nieuwbouw Woongebouw Parkzicht');
}
// Ook met een bewerking: hernoemen en een taak erbij, twee rondes.
{
  const bytes = latin1(oldText);
  const opened = await openForeign(bytes);
  for (const edit of basicEdits(opened).filter(e => !e.notApplicable)) await roundTrip(`v2026.7.2 · ${edit.label}`, bytes, edit.apply);
}

/** Een tweede taak (#908, met #907) met de GlobalId van taak #57, in dezelfde nest en control. */
function withDuplicateGuid(src: string): string {
  return withLines(src.replace(/^(#58=IFCRELNESTS\(.*,#54,)\(#57\)\);/m, '$1(#57,#908));').replace(/^(#59=IFCRELASSIGNSTOCONTROL\(.*)\(#57\),\$,#54\);/m, '$1(#57,#908),$$,#54);'),
    ["#907=IFCTASKTIME('Tweede taak met dezelfde GlobalId Time',.PREDICTED.,$,.WORKTIME.,'P0Y0M2D','2026-09-01T07:00:00','2026-09-02T07:00:00','2026-09-01T07:00:00','2026-09-02T07:00:00','2026-09-01T07:00:00','2026-09-02T07:00:00','P0Y0M0D','P0Y0M0D',.F.,$,$,$,$,$,$);",
      "#908=IFCTASK('urgPb5NfMvjfZ9SFNfwJQl',#6,'Tweede taak met dezelfde GlobalId',$,$,'2',$,$,$,.F.,$,#907,.CONSTRUCTION.);"]);
}

// 2e. CRLF met commentaar, een rauw Latin-1-byte en twee taken met dezelfde GlobalId.
{
  const crlf = baseText
    .replace("#904=IFCWALL('2O2Fr$t4X7Zf8NOew3FLOH',#903,'Wand'", "#904=IFCWALL('2O2Fr$t4X7Zf8NOew3FLOH',#903,/* een opmerking */'Wand'")
    .replace('#905=', '/* tussen twee stukken */\n#905=')
    .replace(/\n/g, '\r\n');
  const r = await roundTrip('CRLF met commentaar', enc.encode(crlf));
  if (r) {
    ok('CRLF met commentaar: geen los LF in de uitvoer', !/[^\r]\n/.test(text(r.out)));
    eq('CRLF met commentaar: dezelfde planning als met LF', canon(r.opened, reseed), canon(await openForeign(enc.encode(baseText)), reseed));
  }
  const [before, after] = baseText.split("#903,'Wand'");
  const raw = concat([enc.encode(`${before}#903,'Wand`), Uint8Array.of(0xe9), enc.encode(`'${after}`)]);
  const l = await roundTrip('Latin-1-byte in het model', raw);
  if (l) ok('Latin-1-byte in het model: het rauwe byte staat er nog', lineOf(l.out, '904').includes('Wandé'));

  const dup = enc.encode(withDuplicateGuid(baseText));
  eq('dubbele GlobalId: twee taken na openen', (await openForeign(dup)).tasks.length, 2);
  const repaired = await roundTrip('twee taken met dezelfde GlobalId', dup, rewrite);
  if (repaired) {
    const index = scanStep(repaired.out);
    eq('dubbele GlobalId: het model houdt beide GlobalIds van de bron',
      [index.globalId(index.chunkOf('57')), index.globalId(index.chunkOf('908'))], ['urgPb5NfMvjfZ9SFNfwJQl', 'urgPb5NfMvjfZ9SFNfwJQl']);
  }
}

// ── 3. "De eerste X": auteur en bedrijf, ook leeg ──
{
  const r = await roundTrip('model-ifc4 (eerste owner history)', read('tests/fixtures/ifc-foreign/model-ifc4.ifc'));
  if (r) {
    eq('model-ifc4: auteur en bedrijf na openen', [r.opened.project.author, r.opened.project.company], ['', '']);
    eq('model-ifc4: auteur en bedrijf na herlezen, ook leeg', [r.reread.project.author, r.reread.project.company], ['', '']);
  }
  const named = await roundTrip('model-ifc4 met auteur', read('tests/fixtures/ifc-foreign/model-ifc4.ifc'), (x) => { x.project.author = 'Ethan'; x.project.company = 'OpenAEC'; });
  if (named) eq('model-ifc4 met auteur: na herlezen', [named.reread.project.author, named.reread.project.company], ['Ethan', 'OpenAEC']);
}

// ── 4. De bewerkingen van 1b ──
// Elk zoals de writer het schrijft (`settle`); een bestand dat al schrijft, blijft zoals het is. Met fixronde 3 ook een
// eigen bestand van v0.1: de bewerkingen met de bronwaarden van (b) erin.
const EDIT_FILES = [
  'tests/fixtures/ifc-foreign/eigen-plus-model.ifc',
  'tests/fixtures/ifc-foreign/oud-eigen-0.1-plus-model.ifc',
  'tests/fixtures/ifc-foreign/council/r4-k1.ifc',
  'tests/fixtures/ifc-foreign/council/r5sol-gedeelde-calendar-pset.ifc',
  'tests/fixtures/ifc-foreign/council/fix1-leeg-live-bl.ifc',
];
let edited = 0;
for (const rel of [...EDIT_FILES, 'tweede live-schema']) {
  let bytes: Uint8Array;
  try { bytes = rel === 'tweede live-schema' ? secondSchedule : await settle(read(rel)); } catch (e) {
    diffs.push(`${rel}: settle lukt niet (${(e as Error).message.slice(0, 200)})`); checks++; continue;
  }
  const opened = await openForeign(bytes);
  for (const edit of basicEdits(opened).filter(e => !e.notApplicable)) {
    const r = await roundTrip(`${rel.split('/').pop()} · ${edit.label}`, bytes, edit.apply);
    if (!r) continue;
    edited++;
    if (edit.kind === 'hernoemen') ok(`${rel} · hernoemen: zichtbaar na herlezen`, r.reread.tasks.some(t => t.name === 'Hernoemd in 1b'));
    if (edit.kind === 'taak-erbij') ok(`${rel} · taak erbij: zichtbaar na herlezen`, r.reread.tasks.some(t => t.name === 'Nieuwe taak 1b'));
  }
}

// ── 5. Elk geval van merge-needs-phase2 ──
/** De merge weigert met `kind` (en een geval dat `detail` noemt). Met `only`: elk geval `niet-gedragen` noemt `only`, dus de
 *  proef meet alleen haar eigen waarde. */
async function expectRefusal(label: string, bytes: Uint8Array, kind: string, edit?: (d: Domain) => void, detail?: RegExp, only?: RegExp) {
  let opened: Opened;
  try { opened = await openForeign(bytes); } catch (e) { diffs.push(`${label}: openen faalt (${(e as Error).message.slice(0, 120)})`); checks++; return; }
  if (!opened.ifcSource?.foreign) { diffs.push(`${label}: geen vreemd deel`); checks++; return; }
  let d = cloneDomain(opened);
  if (edit) await edit(d);
  else d = await rewrite(d); // Een weigering betreft gewijzigde invoer; ongewijzigd = bronbytes.
  let error: unknown;
  let written: Uint8Array | undefined;
  try { written = await writeIfcMerge(d, opened.ifcSource); } catch (e) { error = e; }
  ok(`${label}: geeft niets terug`, written === undefined);
  ok(`${label}: MergeNeedsPhase2Error met code merge-needs-phase2`, error instanceof MergeNeedsPhase2Error && error.code === 'merge-needs-phase2');
  if (error instanceof MergeNeedsPhase2Error) {
    eq(`${label}: het geval`, error.cases.some(c => c.kind === kind), true);
    if (detail) ok(`${label}: het geval noemt ${detail} (${error.cases.map(c => c.detail).slice(0, 3).join(' | ')})`, error.cases.some(c => c.kind === kind && (detail.test(c.detail) || detail.test(unnamed(c.detail)))));
    if (only) {
      const other = error.cases.filter(c => c.kind === 'niet-gedragen' && !only.test(c.detail) && !only.test(unnamed(c.detail))).map(c => c.detail);
      eq(`${label}: alleen ${only}`, other.slice(0, 3), []);
    }
  }
}
/** Een melding zonder de naam van het stuk: `IFCTASK #51 (Set up site), argument 7` → `IFCTASK #51, argument 7`. */
function unnamed(detail: string): string { return detail.replace(/^([A-Z0-9]+ #\d+) \(.*?\)(?=[,:] )/, '$1'); }
/** `only` voor een proef op één stuk: het begin van `detail` (`^IFCTASK #51`). */
const pieceOf = (detail: RegExp) => new RegExp(`${/^\^[A-Z0-9]+ #\d+/.exec(detail.source)?.[0] ?? '^$'}\\b`);
await expectRefusal('vreemde herkomst in een lay-out die de kaart niet draagt (taak met 12 argumenten)',
  read('tests/fixtures/ifc-foreign/council/proef-bonsai-achtig.ifc'), 'vreemde-herkomst', undefined, /^IFCTASK #30\b/);
// Een veld dat de lezer niet draagt, op een P-stuk: sinds fixronde 3 zet de merge de bronwaarde terug (b, sectie 5h).
{
  const r = await roundTrip('LongDescription op een eigen taak', enc.encode(replaceLine(baseText, '#57=',
    "#57=IFCTASK('urgPb5NfMvjfZ9SFNfwJQl',#6,'Externe bronactiviteit',$,$,'1','Lange omschrijving',$,$,.F.,$,#56,.CONSTRUCTION.);")));
  if (r) ok('LongDescription op een eigen taak: blijft staan', lineOf(r.out, '57').includes("'1','Lange omschrijving',"));
  const json = await roundTrip('onbekende JSON-sleutel', enc.encode(eigen.replace(
    `#259=IFCPROPERTYSINGLEVALUE('ExactFloat',$,IFCTEXT('{"TotalFloat":[3,1440],"FreeFloat":[0,0]}'),$);`,
    `#259=IFCPROPERTYSINGLEVALUE('ExactFloat',$,IFCTEXT('{"TotalFloat":[3,1440],"FreeFloat":[0,0],"vendorCoordinationId":7}'),$);`)));
  if (json) ok('onbekende JSON-sleutel: blijft staan', text(json.out).includes('"FreeFloat":[0,0],"vendorCoordinationId":7}'));
}
{
  const twoKeys = await roundTrip('twee sleutels voor dezelfde resource', enc.encode(withLines(
    replaceLine(eigen, '#154=', "#154=IFCPROPERTYSET('26EUCC2ORYjlLXgzsMT4U9',#6,'OPS_Assignments',$,(#152,#153,#9001));"),
    ["#9001=IFCPROPERTYSINGLEVALUE('3LKE2mEiGfOR4VMIq3h_xv#5',$,IFCTEXT('1|UNIFORM'),$);"])), rewrite);
  if (twoKeys) {
    ok('twee sleutels voor dezelfde resource: de ongebruikte sleutel blijft staan (fase 2, check-ifc-foreign-ongebruikte-sleutels.ts)',
      /^#\d+=IFCPROPERTYSINGLEVALUE\('3LKE2mEiGfOR4VMIq3h_xv#5',\$,IFCTEXT\('1\|UNIFORM'\),\$\);$/m.test(text(twoKeys.out)));
  }
}
async function expectDeletion(label: string, bytes: Uint8Array, edit: (d: Domain) => void, dropped: string[], kept: string[]) {
  const opened = await openForeign(bytes);
  const d = cloneDomain(opened);
  edit(d);
  const r = await tryMerge(d, opened.ifcSource!);
  ok(`${label}: schrijft (§4.7)${r.ok ? '' : `, maar weigert: ${r.kinds.join(', ')}`}`, r.ok);
  if (!r.ok) return;
  eq(`${label}: de wijzigingslijst`, r.changes.map(c => `${c.kind} #${c.id}`), dropped.map(id => `vervallen #${id}`));
  eq(`${label}: invarianten met de wijzigingslijst`, mergeProblems(bytes, r.bytes, r.changes), []);
  for (const id of kept) ok(`${label}: #${id} staat er nog, byte-gelijk (regel 4)`, lineOf(r.bytes, id) === lineOf(bytes, id) && lineOf(bytes, id) !== '');
}
async function expectRelease(label: string, bytes: Uint8Array, edit: (d: Domain) => void, changes: string[], check: (out: Uint8Array, reread: Opened) => void) {
  const opened = await openForeign(bytes);
  const d = cloneDomain(opened);
  edit(d);
  const r = await tryMerge(d, opened.ifcSource!);
  ok(`${label}: schrijft (§4.6)${r.ok ? '' : `, maar weigert: ${r.error.cases.slice(0, 2).map(c => `${c.kind}: ${c.detail}`).join(' | ')}`}`, r.ok);
  if (!r.ok) return;
  eq(`${label}: de wijzigingslijst`, r.changes.map(c => `${c.kind} #${c.id}`), changes);
  eq(`${label}: invarianten met de wijzigingslijst`, mergeProblems(bytes, r.bytes, r.changes), []);
  eq(`${label}: geen object met twee Nests of Decomposes`, doubleMemberships(r.bytes), []);
  const reread = await openForeign(r.bytes);
  eq(`${label}: herlezen geeft dezelfde planning`, canon(reread, reseed), canon(await shownAfterOpen(d), reseed));
  check(r.bytes, reread);
  const second = reread.ifcSource ? await tryMerge(cloneDomain(reread), reread.ifcSource) : undefined;
  ok(`${label}: een tweede opslag is byte-gelijk`, second?.ok === true && sameBytes(second.bytes, r.bytes));
}
await expectDeletion('taak wissen met een wand eraan', enc.encode(r4), (d) => {
  d.tasks = []; d.assignments = []; d.sequences = [];
}, ['905'], ['904']);
// Een vreemd stuk dat naar een R-stuk wijst (de eigen IfcRelNests #58, dat bij opslaan een nieuw id krijgt, §4.3). Met
// besluit 1 ook: de GlobalId van #58 mag dan niet veranderen, want een stuk dat niet P is, wijst ernaar (sectie 5i).
{
  const src = enc.encode(withLines(baseText, [
    "#907=IFCRELDEFINESBYPROPERTIES('0verwijzingNaarRel0000',#903,$,$,(#904,#58),#908);",
    "#908=IFCPROPERTYSET('0vreemdePset0000000000',#903,'Pset_Vreemd',$,(#909));",
    "#909=IFCPROPERTYSINGLEVALUE('Waarde',$,IFCLABEL('x'),$);",
  ]));
  await expectRefusal('een vreemd stuk wijst naar een eigen relatie', src, 'verwijzing-naar-p');
  await expectRefusal('een vreemd stuk wijst naar een eigen relatie: de GlobalId (besluit 1)', src, 'niet-gedragen', undefined, /^IFCRELNESTS #58, argument 0: /);
}
{
  const rel = "#907=IFCRELDEFINESBYPROPERTIES('0verwijzingNaarPset000',#903,$,$,(#904),#65);";
  const src = enc.encode(withLines(baseText, [rel]));
  const pset = text(src).split('\n').find(l => l.startsWith('#65='))!;
  const r = await roundTrip('een vreemde relatie naar een eigen pset', src, (d) => { d.project.name = 'Andere projectnaam'; });
  if (r) {
    const out = text(r.out).split('\n');
    eq('een vreemde relatie naar een eigen pset: de vreemde relatie staat er precies één keer', out.filter(l => l === rel).length, 1);
    eq('een vreemde relatie naar een eigen pset: de pset houdt #65 en haar GlobalId', out.filter(l => l.startsWith(pset.slice(0, pset.indexOf(',')))).length, 1);
    eq('een vreemde relatie naar een eigen pset: heropend met de nieuwe naam', r.reread.project.name, 'Andere projectnaam');
  }
}
await expectRelease('een taak uit het tweede schema verplaatsen', secondSchedule, (d) => {
  const first = d.tasks.find(t => t.name === 'Externe bronactiviteit')!;
  const second = d.tasks.find(t => t.name === 'Taak van het tweede schema')!;
  second.parentId = first.id;
  first.childIds = [second.id];
}, ['vervallen #910'], (out, reread) => {
  const second = reread.tasks.find(t => t.name === 'Taak van het tweede schema');
  ok('een taak uit het tweede schema verplaatsen: na heropenen onder de gekozen ouder', reread.tasks.find(t => t.id === second?.parentId)?.name === 'Externe bronactiviteit');
  eq('een taak uit het tweede schema verplaatsen: de control van het tweede schema blijft staan, zoals op main', lineOf(out, '911'), lineOf(secondSchedule, '911'));
});
await expectRefusal('de gedeelde kalender wijzigen', await settle(read('tests/fixtures/ifc-foreign/council/r5sol-gedeelde-calendar-pset.ifc')), 'gemengde-relatie', (d) => {
  d.calendar.hoursPerDay = 7;
});
{
  // Een vreemd property-template in het eigen template `OPS_CustomFields` (een vreemd lid, §4.2). Zonder wijziging hangt
  // het weer aan het template; wist de planner alle eigen velden, dan schrijft de writer het template niet meer.
  const src = enc.encode(withLines(replaceLine(showcaseApp, '#1572=',
    "#1572=IFCPROPERTYSETTEMPLATE('21BEfWwU0ulhEEz0WA5oeQ',#6,'OPS_CustomFields',$,.PSET_OCCURRENCEDRIVEN.,'IfcTask',(#1569,#1570,#1571,#9001));"),
  ["#9001=IFCSIMPLEPROPERTYTEMPLATE('0vreemdVeld00000000000',#6,'VendorVeld',$,.P_SINGLEVALUE.,'IfcLabel',$,$,$,$,$,$);"]));
  const r = await roundTrip('vreemd lid in een eigen template', src);
  if (r) ok('vreemd lid in een eigen template: het eigen template noemt het lid', /IFCPROPERTYSETTEMPLATE\('21BEfWwU0ulhEEz0WA5oeQ'[^;]*#9001\)/.test(text(r.out)));
  await expectRefusal('vreemd lid in een template dat de writer niet meer schrijft', src, 'vreemd-lid', (d) => {
    d.customFieldDefs = [];
    for (const t of d.tasks) delete t.customFields;
  });
}
{
  // Een wand van het model wijst naar de resource 'Bricklayers' (#110, IfcLaborResource). Zonder wijziging blijft die
  // verwijzing staan; maakt de planner er materieel van, dan zou op #110 een ander entiteittype komen.
  const src = enc.encode(withLines(eigen, ["#9001=IFCRELASSIGNSTOPRODUCT('0vreemdNaarResource000',#331,$,$,(#110),$,#354);"]));
  await roundTrip('een wand wijst naar een resource', src);
  await expectRefusal('een resource met een verwijzing van buiten wordt materieel', src, 'entiteittype', (d) => {
    d.resources.find(r => r.name === 'Bricklayers')!.type = 'EQUIPMENT';
  });
}
{
  // Een veld met de naam van het vreemde lid ("Zone", §10): na opslaan zou de lezer het als eigen waarde lezen.
  const src = enc.encode(withLines(replaceLine(showcaseApp, '#1572=',
    "#1572=IFCPROPERTYSETTEMPLATE('21BEfWwU0ulhEEz0WA5oeQ',#6,'OPS_CustomFields',$,.PSET_OCCURRENCEDRIVEN.,'IfcTask',(#1569,#1570,#1571,#9001));"),
  ["#9001=IFCSIMPLEPROPERTYTEMPLATE('0vreemdVeld00000000000',#6,'VendorVeld',$,.P_SINGLEVALUE.,'IfcLabel',$,$,$,$,$,$);"]));
  await expectRelease('de planner maakt een veld met de naam van een vreemd lid', src, (d) => {
    d.customFieldDefs = [...(d.customFieldDefs ?? []), { ...structuredClone(d.customFieldDefs![0]), id: 'veld-1b', name: 'VendorVeld' }];
  }, ['vervallen #9001'], (out, reread) => {
    ok('vreemd lid met de naam van een nieuw veld: het eigen template noemt het lid niet meer', !/IFCPROPERTYSETTEMPLATE\('21BEfWwU0ulhEEz0WA5oeQ'[^;]*#9001[,)]/.test(text(out)));
    ok('vreemd lid met de naam van een nieuw veld: na heropenen is het veld van de planner', reread.customFieldDefs?.some(f => f.name === 'VendorVeld') === true);
  });
}
{
  const src = enc.encode(withLines(replaceLine(showcaseApp, '#1572=',
    "#1572=IFCPROPERTYSETTEMPLATE('21BEfWwU0ulhEEz0WA5oeQ',#6,'OPS_CustomFields',$,.PSET_OCCURRENCEDRIVEN.,'IfcTask',(#1569,#1570,#1571,#9001));"),
  ["#9001=IFCSIMPLEPROPERTYTEMPLATE('0vreemdVeld00000000000',#6,'VendorVeld',$,.P_SINGLEVALUE.,'IfcLabel',$,$,$,$,$,$);",
    "#9003=IFCPROPERTYSETTEMPLATE('0tweedeVeldTemplate000',#90005,'OPS_CustomFields',$,.PSET_OCCURRENCEDRIVEN.,'IfcTask',(#9001));"]));
  await expectRefusal('een veld met de naam van een vreemd lid in twee gelijknamige templates', src, 'uitvoer-controle', (d) => {
    d.customFieldDefs = [...(d.customFieldDefs ?? []), { ...structuredClone(d.customFieldDefs![0]), id: 'veld-1d', name: 'VendorVeld' }];
  }, /#9001 vervalt, maar geen verwijderd stuk laat het vervallen/);
}
{
  const src = enc.encode(withLines(replaceLine(replaceLine(showcaseApp, '#1588=',
    "#1588=IFCPROPERTYSET('3mAZv15nM_xFcVBM3NvzzE',#6,'OPS_CustomFields',$,(#1587,#9002));"), '#1589=',
  "#1589=IFCRELDEFINESBYPROPERTIES('188lZ8h7Yy31YDHz5LPkqd',#6,$,$,(#58,#60),#1588);"), ["#9002=IFCPROPERTYSINGLEVALUE('VendorVeld',$,IFCLABEL('Revit'),$);"]));
  await expectRefusal('een vreemd lid in een pset met twee eigenaren, en een veld met zijn naam', src, 'gemengde-relatie', (d) => {
    d.customFieldDefs = [...(d.customFieldDefs ?? []), { ...structuredClone(d.customFieldDefs![0]), id: 'veld-1c', name: 'VendorVeld' }];
  }, /^IFCRELDEFINESBYPROPERTIES #1589: de pset OPS_CustomFields van IFCTASK #58 veranderde/);
  const twoRels = enc.encode(withLines(replaceLine(showcaseApp, '#1588=',
    "#1588=IFCPROPERTYSET('3mAZv15nM_xFcVBM3NvzzE',#6,'OPS_CustomFields',$,(#1587,#9002));"),
  ["#9002=IFCPROPERTYSINGLEVALUE('VendorVeld',$,IFCLABEL('Revit'),$);", "#9004=IFCRELDEFINESBYPROPERTIES('0tweedeEigenaarRel0000',#6,$,$,(#60),#1588);"]));
  await expectRelease('een vreemd lid in een pset die een tweede relatie deelt met een andere taak: de projectnaam wijzigen', twoRels, (d) => {
    d.project.name = 'Andere projectnaam';
  }, [], (out) => {
    ok('tweede relatie: de pset houdt haar vreemde lid', /\n#1588=IFCPROPERTYSET\('3mAZv15nM_xFcVBM3NvzzE',[^\n]*#9002\)\);/.test(text(out)));
    ok('tweede relatie: de vreemde relatie staat er ongewijzigd', text(out).includes("\n#9004=IFCRELDEFINESBYPROPERTIES('0tweedeEigenaarRel0000',#6,$,$,(#60),#1588);"));
  });
  await expectRefusal('een vreemd lid in een pset die een tweede relatie deelt met een andere taak: de waarde van de eerste taak wijzigen', twoRels, 'gemengde-relatie', (d) => {
    const task = d.tasks.find(t => t.name === 'Obtain building permit')!;
    task.customFields = Object.fromEntries(Object.keys(task.customFields ?? {}).map(k => [k, 'nieuw']));
  }, /#9004: de pset OPS_CustomFields van IFCTASK #60 veranderde/);
  await expectRefusal('een vreemd lid in een pset met twee eigen relaties, en een veld met zijn naam', twoRels, 'uitvoer-controle', (d) => {
    d.customFieldDefs = [...(d.customFieldDefs ?? []), { ...structuredClone(d.customFieldDefs![0]), id: 'veld-1e', name: 'VendorVeld' }];
  }, /#9002 vervalt, maar geen verwijderd stuk laat het vervallen/);
}
{
  // De laatste notitie van de taak met een vreemd lid in OPS_TaskNotes wissen: de writer schrijft die pset dan niet, en
  // de merge zet een pset met alleen het vreemde lid op dezelfde taak (met de GlobalId van de bron). De bron van de raad
  // heeft een lege lijst (`'[]'`), die de writer niet schrijft (sectie 1); hier staat er één notitie in.
  const bytes = await settle(enc.encode(new TextDecoder().decode(read('tests/fixtures/ifc-foreign/council/r7sol-vreemd-lid-bij-notitie.ifc'))
    .replace("IFCTEXT('[]')", `IFCTEXT('[{"id":"n1","text":"Bouwhek plaatsen","done":false}]')`)));
  const source = scanStep(bytes);
  const cls = classify(source);
  const member = cls.foreignMembers[0];
  const memberId = member === undefined ? '' : source.id(member);
  const r = await roundTrip('de laatste notitie wissen bij een vreemd lid', bytes, (d) => { for (const t of d.tasks) delete t.notes; });
  if (r) {
    const pset = new RegExp(`^#(\\d+)=IFCPROPERTYSET\\('[^']*',#\\d+,'OPS_TaskNotes',\\$,\\(#${memberId}\\)\\);`, 'm').exec(text(r.out));
    ok('de laatste notitie wissen: het vreemde lid staat in een eigen OPS_TaskNotes', memberId !== '' && pset !== null);
    const second = await roundTrip('de laatste notitie wissen, heropenen en opnieuw opslaan', r.out);
    if (second) ok('de laatste notitie wissen: na heropenen hangt het lid nog aan de taak', text(second.out).includes(`(#${memberId}));`));
  }
}
{
  const { buildWriteIFCInput } = await loadStore();
  type NotesStore = Awaited<ReturnType<typeof openInStore>>['store'];
  const attempt = async (label: string, action: () => Promise<void>) => {
    checks++;
    try { await action(); } catch (error) { diffs.push(`${label}: ${(error instanceof Error ? error.message : String(error)).slice(0, 900)}`); }
  };
  const refusal = (error: unknown) => error instanceof MergeNeedsPhase2Error
    ? `${[...new Set(error.cases.map(c => c.kind))].sort().join(', ')}: ${error.cases.map(c => c.detail).join(' | ').slice(0, 900)}`
    : String(error);
  const save = async (store: NotesStore, observe?: (own: OwnOutputCheck) => void) => {
    const state = store.getState();
    try { return text((await prepareIfcWrite(buildWriteIFCInput(state, 'merge'), state.ifcSource!, undefined, observe)).bytes); }
    catch (error) { throw new Error(`de merge weigerde: ${refusal(error)}`); }
  };
  const lineAt = (all: string, id: number) => all.split('\n').find(line => line.startsWith(`#${id}=`));
  const notesLines = (all: string) => all.split('\n').filter(line => line.includes("'OPS_TaskNotes'"));
  const relationsTo = (all: string, pset: string) => all.split('\n').filter(line => line.includes('IFCRELDEFINESBYPROPERTIES') && line.endsWith(`,${pset});`));
  const notesTask = (store: NotesStore) => {
    const id = Object.entries(store.getState().ifcSource!.stepIds).find(([, step]) => step === 52)?.[0] ?? '';
    assert(id.startsWith('task:'), 'de taak met de notitiepset');
    return id.slice('task:'.length);
  };
  const reopensEqual = async (store: NotesStore, written: string) => {
    const { store: reopened } = await openInStore(latin1(written), 'bron.ifc');
    const a = buildWriteIFCInput(store.getState(), 'merge'), b = buildWriteIFCInput(reopened.getState(), 'merge');
    assert(sameWrittenPlanning(a, b), `heropend gelijk: ${planningDifference(a, b)}`);
    return reopened;
  };
  const keptAsSource = (source: string, written: string, ids: readonly number[] = []) => {
    for (const id of [9110, 9111, 9112, ...ids]) assert.equal(lineAt(written, id), lineAt(source, id), `#${id} bytegelijk`);
    assert.deepEqual(notesLines(written), [lineAt(source, 9111)], 'precies één OPS_TaskNotes');
    assert.deepEqual(relationsTo(written, '#9111'), [lineAt(source, 9112)], 'precies één relatie naar de pset');
  };
  const NOTITIE = text(read('tests/fixtures/ifc-foreign/council/r7sol-vreemd-lid-bij-notitie.ifc'));
  const TOEWIJZING = text(read('tests/fixtures/ifc-foreign/council/r7sol-vreemd-lid-bij-toewijzing.ifc'));
  const changed = (before: string, after: string) => { assert.notEqual(after, before); return after; };
  const withoutList = (all: string) => all.split('\n').filter(line => !/^#911[012]=/.test(line))
    .map(line => line.replace('(#9110,#9100)', '(#9100)')).join('\n');
  const EDITS: Readonly<Record<string, (store: NotesStore) => void>> = {
    'projectbeschrijving': store => store.getState().setProject({ description: 'Lege notitielijst' }),
    'een andere taak hernoemen': store => {
      const s = store.getState(), task = s.tasks.find(t => t.childIds.length === 0 && t.id !== notesTask(store))!;
      s.updateTask(task.id, { name: `${task.name} (hernoemd)` });
    },
    'de taak met de lege lijst hernoemen': store => {
      const s = store.getState(), id = notesTask(store);
      s.updateTask(id, { name: `${s.tasks.find(t => t.id === id)!.name} (hernoemd)` });
    },
  };
  const ALL = Object.keys(EDITS);
  interface NotesSource {
    readonly name: string; readonly text: string; readonly edits: readonly string[]; readonly kept?: readonly number[];
    readonly lifecycle?: true; readonly mayRefuseElsewhere?: true; readonly asFullList?: true;
  }
  const SOURCES: readonly NotesSource[] = [
    { name: 'r7sol-vreemd-lid-bij-notitie', text: NOTITIE, edits: ['een andere taak hernoemen'], lifecycle: true },
    { name: 'r7sol-vreemd-lid-bij-toewijzing', text: TOEWIJZING, edits: ['projectbeschrijving', 'een andere taak hernoemen'], lifecycle: true },
    { name: '2914-patroon (TimeModel MINUTES-0)', edits: ALL, lifecycle: true, mayRefuseElsewhere: true,
      text: changed(NOTITIE, NOTITIE.replace("IFCLABEL('MINUTES-1')", "IFCLABEL('MINUTES-0')")
        .replace("'2027-03-11T07:00:00','2027-03-17T16:00:00'", "'2027-03-12T07:00:00','2027-03-18T16:00:00'")) },
    { name: "lege lijst als '[ ]'", edits: ALL, lifecycle: true,
      text: changed(TOEWIJZING, TOEWIJZING.replace("IFCTEXT('[]')", "IFCTEXT('[ ]')")) },
    { name: 'vreemd lid vóór Notes', edits: ['projectbeschrijving'], kept: [9100], lifecycle: true,
      text: changed(NOTITIE, NOTITIE.replace('(#9110,#9100));', '(#9100,#9110));')) },
    { name: 'gedeeld door #52 en #54', edits: ['projectbeschrijving', 'de taak met de lege lijst hernoemen'],
      text: changed(TOEWIJZING, TOEWIJZING.replace('$,$,(#52),#9111);', '$,$,(#52,#54),#9111);')) },
    { name: 'gedeeld door #52 en #54, met een vreemd lid', edits: ALL, kept: [9100], asFullList: true,
      text: changed(NOTITIE, NOTITIE.replace('$,$,(#52),#9111);', '$,$,(#52,#54),#9111);')) },
    { name: 'gemengd: #52, #54 en een wand', edits: ALL, kept: [9900],
      text: changed(TOEWIJZING, TOEWIJZING.replace('$,$,(#52),#9111);', '$,$,(#52,#54,#9900),#9111);')
        .replace(/^(#9112=.*\n)/m, "$1#9900=IFCWALL('3wall00000000000000000',#6,'Wand',$,$,$,$,$,$);\n")) },
  ];
  const sameRefusal = async (source: NotesSource, store: NotesStore, steps: (store: NotesStore) => void) => {
    if (!source.mayRefuseElsewhere) return false;
    const { store: bare } = await openInStore(latin1(withoutList(source.text)), 'bron.ifc');
    steps(bare);
    const elsewhere = await save(bare).then(() => undefined, (error: unknown) => (error as Error).message);
    if (elsewhere === undefined) return false;
    const here = await save(store).then(() => 'schrijft', (error: unknown) => (error as Error).message);
    assert.equal(here, elsewhere, 'dezelfde weigering als zonder de lege lijst');
    assert.doesNotMatch(here, /#911[012]/, 'de lege lijst is niet de reden');
    return true;
  };
  const NOTE = { id: 'n1', text: 'Bouwhek plaatsen', done: false };
  const asWithFullList = async (source: NotesSource, steps: (store: NotesStore) => void) => {
    const outcomes: string[] = [];
    for (const text of [source.text, changed(source.text, source.text.replace("IFCTEXT('[]')", `IFCTEXT('${JSON.stringify([NOTE])}')`))]) {
      const { store } = await openInStore(latin1(text), 'bron.ifc');
      steps(store);
      outcomes.push(await save(store).then(() => 'schrijft', (error: unknown) => (error as Error).message));
    }
    assert.equal(outcomes[0], outcomes[1], 'dezelfde uitkomst als met een volle notitielijst');
  };
  for (const source of SOURCES) {
    for (const edit of source.edits) {
      await attempt(`lege notitielijst, ${source.name}, ${edit}: bytegelijk, heropent gelijk`, async () => {
        if (source.asFullList) return asWithFullList(source, EDITS[edit]);
        const { store } = await openInStore(latin1(source.text), 'bron.ifc');
        EDITS[edit](store);
        if (await sameRefusal(source, store, EDITS[edit])) return;
        const written = await save(store);
        keptAsSource(source.text, written, source.kept);
        const reopened = await reopensEqual(store, written);
        assert.equal(reopened.getState().tasks.find(t => t.id === notesTask(store))?.notes, undefined, 'geen notities na heropenen');
      });
    }
    if (!source.lifecycle) continue;
    await attempt(`lege notitielijst, ${source.name}: notitie erbij en weer weg in één sessie houdt de bronbytes`, async () => {
      const { store } = await openInStore(latin1(source.text), 'bron.ifc');
      const id = notesTask(store), addNote = (s: NotesStore) => s.getState().updateTask(id, { notes: [NOTE] });
      addNote(store);
      if (await sameRefusal(source, store, addNote)) return;
      const withNote = await save(store);
      assert.match(lineAt(withNote, 9110) ?? '', /^#9110=IFCPROPERTYSINGLEVALUE\('Notes',\$,IFCTEXT\('\[\{"id":"n1","text":"Bouwhek plaatsen","done":false\}\]'\),\$\);$/);
      for (const step of [9111, 9112, ...source.kept ?? []]) assert.equal(lineAt(withNote, step), lineAt(source.text, step), `#${step} houdt id, GlobalId en leden`);
      assert.equal(notesLines(withNote).length, 1);
      assert.deepEqual((await reopensEqual(store, withNote)).getState().tasks.find(t => t.id === id)?.notes, [NOTE]);
      store.getState().updateTask(id, { notes: [] });
      assert.equal(await save(store), source.text, 'zonder andere wijziging blijven de bronbytes');
      EDITS['een andere taak hernoemen'](store);
      const renamed = await save(store);
      assert.notEqual(renamed, source.text, 'de hernoeming schrijft');
      keptAsSource(source.text, renamed, source.kept);
      await reopensEqual(store, renamed);
    });
  }
  const taskAt = (store: NotesStore, step: number) => Object.entries(store.getState().ifcSource!.stepIds).find(([, id]) => id === step)![0].slice('task:'.length);
  for (const source of [SOURCES[5], SOURCES[6]]) {
    for (const gone of [54, 52]) {
      await attempt(`lege notitielijst, ${source.name}: #${gone} wissen geeft dezelfde uitkomst als met een volle lijst`, () => asWithFullList(source, store => {
        store.getState().deleteTask(taskAt(store, gone));
        store.getState().runCPM();
      }));
    }
  }
  await attempt('lege notitielijst, r7sol-vreemd-lid-bij-toewijzing: notitie erbij, opslaan, heropenen, alle notities weg laat de pset vervallen', async () => {
    const { store } = await openInStore(latin1(TOEWIJZING), 'bron.ifc');
    const id = notesTask(store);
    store.getState().updateTask(id, { notes: [NOTE] });
    const { store: next } = await openInStore(latin1(await save(store)), 'bron.ifc');
    next.getState().updateTask(id, { notes: [] });
    const without = await save(next);
    assert.equal(without.split('\n').filter(line => line.includes("'Notes'")).length, 0, 'geen Notes meer');
    assert.deepEqual([notesLines(without), relationsTo(without, '#9111')], [[], []], 'de lege pset vervalt');
    assert.equal((await reopensEqual(next, without)).getState().tasks.find(t => t.id === id)?.notes, undefined);
  });
  const extraLink = (owner: number) => (all: string) => all.replace(/^(#9112=.*)$/m, `$1\n#99990=IFCRELDEFINESBYPROPERTIES('0extra0000000000000000',#6,$,$,(#${owner}),#9111);`);
  const LIST = /^uitvoer-controle: de gedragen lege eigen waarde #/, CLASS = /^uitvoer-controle: (extra )?niet-P-stuk /;
  const MUTATIONS: readonly (readonly [string, string, (all: string) => string, RegExp])[] = [
    ['zonder #9110-#9112', TOEWIJZING, (all: string) => all.split('\n').filter(line => !/^#911[012]=/.test(line)).join('\n'), LIST],
    ['met een tweede relatie van #54 naar de pset', TOEWIJZING, extraLink(54), CLASS],
    ['met #54 niet meer in de gedeelde relatie', SOURCES[5].text, (all: string) => all.replace(/^(#9112=IFCRELDEFINESBYPROPERTIES\(.*)\(#52,#54\)/m, '$1(#52)'), CLASS],
    ['met #54 erbij in de relatie van #52', TOEWIJZING, (all: string) => all.replace(/^(#9112=IFCRELDEFINESBYPROPERTIES\(.*)\(#52\)/m, '$1(#52,#54)'), CLASS],
    ['met een ander GlobalId van de relatie', TOEWIJZING, (all: string) => all.replace("#9112=IFCRELDEFINESBYPROPERTIES('1rel200000000000000000'", "#9112=IFCRELDEFINESBYPROPERTIES('1rel200000000000000001'"), LIST],
    ['met een ander GlobalId van de pset', TOEWIJZING, (all: string) => all.replace("#9111=IFCPROPERTYSET('1pset20000000000000000'", "#9111=IFCPROPERTYSET('1pset20000000000000001'"), LIST],
  ];
  for (const [name, source, cut, expected] of MUTATIONS) {
    await attempt(`lege notitielijst: de uitvoercontrole weigert een uitvoer ${name}`, async () => {
      const { store } = await openInStore(latin1(source), 'bron.ifc');
      EDITS.projectbeschrijving(store);
      let own: OwnOutputCheck | undefined;
      const written = await save(store, o => { own = o; }), state = store.getState();
      const mutated = cut(written);
      assert(own && mutated !== written, 'controledata en een echte mutatie');
      const outcome = await checkMergeOutput(latin1(mutated), buildWriteIFCInput(state, 'merge'), state.ifcSource!, own)
        .then(() => 'geaccepteerd', refusal);
      assert.match(outcome, expected);
    });
  }
}
{
  // Alle taken wissen in een bestand met een Bonsai-baselineboom: de boom blijft (hij is niet P).
  const bytes = await settle(read('tests/fixtures/ifc-foreign/council/r5-eigen-plus-bonsai-baseline.ifc'));
  const r = await roundTrip('alle taken wissen naast een Bonsai-baseline', bytes, (d) => { d.tasks = []; d.sequences = []; d.assignments = []; });
  if (r) eq('alle taken wissen: de baselineboom staat er nog (invarianten)', mergeProblems(bytes, r.out), []);
}
{
  // Een kostenpost (5D) met een IfcRelAssignsToControl naar een taak: nooit gemengd, blijft A (§4.6). Taak wissen: §4.7.
  const src = enc.encode(withLines(baseText, [
    "#907=IFCCOSTITEM('0kostenpost00000000000',#903,'Kostenpost',$,$,$,.NOTDEFINED.,$,$);",
    "#908=IFCRELASSIGNSTOCONTROL('0kostenNaarTaak0000000',#903,$,$,(#57),$,#907);",
  ]));
  const r = await roundTrip('een kostenpost wijst naar een taak', src);
  if (r) ok('kostenpost: de taak blijft ook in het D-schema', relationsOf(r.out, 'IFCRELASSIGNSTOCONTROL', 6, 4).some(x => x.relating === '54' && x.related.includes('57')));
  await expectDeletion('kostenpost: de taak wissen', src, (d) => { d.tasks = []; d.assignments = []; d.sequences = []; }, ['905', '908'], ['904', '907']);
}
{
  // Een gemengde IfcRelNests: de eigen taak #57 met als leden een eigen kind (#909) en een vreemde gebeurtenis (#910).
  const src = enc.encode(withLines(baseText.replace(/^(#59=IFCRELASSIGNSTOCONTROL\(.*)\(#57\),\$,#54\);/m, '$1(#57,#909),$$,#54);'), [
    "#908=IFCTASKTIME('Kind Time',.PREDICTED.,$,.WORKTIME.,'P0Y0M2D','2026-09-01T07:00:00','2026-09-02T07:00:00','2026-09-01T07:00:00','2026-09-02T07:00:00','2026-09-01T07:00:00','2026-09-02T07:00:00','P0Y0M0D','P0Y0M0D',.F.,$,$,$,$,$,$);",
    "#909=IFCTASK('3kindTaak0000000000000',#6,'Kind',$,$,'1.1',$,$,$,.F.,$,#908,.CONSTRUCTION.);",
    "#910=IFCEVENT('0vreemdEvent0000000000',#903,'Gebeurtenis',$,$,$,$,.NOTDEFINED.,.NOTDEFINED.,$,$);",
    "#911=IFCRELNESTS('0gemengdNest0000000000',#903,$,$,#57,(#909,#910));",
  ]));
  const r = await roundTrip('gemengde IfcRelNests', src);
  if (r) {
    eq('gemengde IfcRelNests: geen object met twee Nests', doubleMemberships(r.out), []);
    const kind = r.reread.tasks.find(t => t.name === 'Kind');
    ok('gemengde IfcRelNests: het kind houdt zijn ouder', !!kind?.parentId && r.reread.tasks.find(t => t.id === kind.parentId)?.name === 'Externe bronactiviteit');
  }
  const addChild = (before: boolean) => (d: Domain) => {
    const parent = d.tasks.find(t => t.name === 'Externe bronactiviteit')!;
    const kind = d.tasks.find(t => t.name === 'Kind')!;
    const task: Task = { ...structuredClone(kind), id: 'kind-1b', name: 'Nieuw kind', wbsCode: '1.2', resourceIds: [] };
    d.tasks.splice(d.tasks.indexOf(kind) + (before ? 0 : 1), 0, task);
    parent.childIds = before ? [task.id, ...parent.childIds] : [...parent.childIds, task.id];
  };
  const before = await roundTrip('gemengde IfcRelNests + kind vooraan', src, addChild(true));
  if (before) {
    eq('gemengde IfcRelNests + kind vooraan: geen object met twee Nests', doubleMemberships(before.out), []);
    const parent = before.reread.tasks.find(t => t.name === 'Externe bronactiviteit');
    eq('gemengde IfcRelNests + kind vooraan: de volgorde na herlezen', parent?.childIds.map(id => before.reread.tasks.find(t => t.id === id)?.name), ['Nieuw kind', 'Kind']);
  }
  await expectRelease('gemengde IfcRelNests + kind achteraan', src, addChild(false), ['gewijzigd #911'], (out, reread) => {
    eq('gemengde IfcRelNests + kind achteraan: de gebeurtenis blijft in de relatie van het andere programma', lineOf(out, '911'), lineOf(src, '911').replace('(#909,#910)', '(#910)'));
    const parent = reread.tasks.find(t => t.name === 'Externe bronactiviteit');
    eq('gemengde IfcRelNests + kind achteraan: de volgorde na herlezen', parent?.childIds.map(id => reread.tasks.find(t => t.id === id)?.name), ['Kind', 'Nieuw kind']);
  });
}
{
  // Een nieuwe wortel bovenaan in een bestand met model (§10, volgorde; Opus ronde 7).
  const bytes = enc.encode(eigen);
  await roundTrip('eigen-plus-model + nieuwe wortel bovenaan', bytes, (d) => {
    const base = d.tasks.find(t => t.childIds.length === 0)!;
    d.tasks.unshift({ ...structuredClone(base), id: 'wortel-1b', name: 'Nieuwe wortel', parentId: null, childIds: [], wbsCode: '0', resourceIds: [] });
  });
}
await expectRefusal('twee IfcProject', enc.encode(withLines(baseText, ["#907=IFCPROJECT('0tweedeProject00000000',#903,'Ander project',$,$,$,$,$,$);"])), 'meer-projecten');

// ── 5b. De verliesbewaking vergelijkt met de bron (fixronde 1 van #867, `lossCheck.ts`) ──
const LONG_57 = "#57=IFCTASK('urgPb5NfMvjfZ9SFNfwJQl',#6,'Externe bronactiviteit',$,$,'1','Lange omschrijving',$,$,.F.,$,#56,.CONSTRUCTION.);";
const longWithDuplicate = await roundTrip('LongDescription op een taak met een dubbele GlobalId',
  enc.encode(replaceLine(withDuplicateGuid(baseText), '#57=', LONG_57)), rewrite);
if (longWithDuplicate) {
  ok('LongDescription op een taak met een dubbele GlobalId: #57 houdt GlobalId en LongDescription',
    /^#57=IFCTASK\('urgPb5NfMvjfZ9SFNfwJQl',#\d+,'Externe bronactiviteit',\$,\$,'1','Lange omschrijving',/.test(lineOf(longWithDuplicate.out, '57')));
  eq('LongDescription op een taak met een dubbele GlobalId: #908 houdt de GlobalId van de bron',
    lineOf(longWithDuplicate.out, '908').startsWith("#908=IFCTASK('urgPb5NfMvjfZ9SFNfwJQl',"), true);
}
// BLOKKEERT 4: een hulpentiteit via haar eigenaar (taak → IfcTaskTime, volgorde → IfcLagTime).
const TASKTIME_56 = "#56=IFCTASKTIME('Externe bronactiviteit Time',.USERDEFINED.,'Extern berekend',.WORKTIME.,'P0Y0M2D','2026-09-01T07:00:00','2026-09-02T07:00:00','2026-09-01T07:00:00','2026-09-02T07:00:00','2026-09-01T07:00:00','2026-09-02T07:00:00','P0Y0M0D','P0Y0M0D',.F.,$,$,$,$,$,$);";
// Sinds fixronde 3 blijven beide staan (b): de lezer draagt ze niet, de planner wijzigde ze niet.
{
  const r = await roundTrip('IfcTaskTime #56 met de DataOrigin van een ander', enc.encode(replaceLine(baseText, '#56=', TASKTIME_56)));
  if (r) ok('IfcTaskTime #56 met de DataOrigin van een ander: blijft staan', text(r.out).includes("IFCTASKTIME('Externe bronactiviteit Time',.USERDEFINED.,'Extern berekend',"));
  const u = await roundTrip('IfcTaskTime #56 met UserDefinedDataOrigin', enc.encode(replaceLine(baseText, '#56=', TASKTIME_56.replace('.USERDEFINED.', '.PREDICTED.'))));
  if (u) ok('IfcTaskTime #56 met UserDefinedDataOrigin: blijft staan', text(u.out).includes("IFCTASKTIME('Externe bronactiviteit Time',.PREDICTED.,'Extern berekend',"));
}
const withLag = (lag: string) => enc.encode(withLines(
  replaceLine(eigen, '#91=', "#91=IFCRELSEQUENCE('3PojQSwT308F3rahVEzxwR',#6,$,$,#47,#51,#9001,.FINISH_START.,$);"), [lag]));
await roundTrip('een eigen IfcLagTime', withLag("#9001=IFCLAGTIME('Lag',.PREDICTED.,$,IFCDURATION('P1D'),.WORKTIME.);"));
{
  const r = await roundTrip('IfcLagTime met de DataOrigin van een ander', withLag("#9001=IFCLAGTIME('Lag',.USERDEFINED.,'Extern berekend',IFCDURATION('P1D'),.WORKTIME.);"));
  if (r) ok('IfcLagTime met de DataOrigin van een ander: blijft staan', text(r.out).includes("IFCLAGTIME('Lag',.USERDEFINED.,'Extern berekend',"));
  const n = await roundTrip('IfcLagTime met een andere naam', withLag("#9001=IFCLAGTIME('Vertraging leverancier',.PREDICTED.,$,IFCDURATION('P1D'),.WORKTIME.);"));
  if (n) ok('IfcLagTime met een andere naam: blijft staan', text(n.out).includes("IFCLAGTIME('Vertraging leverancier',"));
}
// BLOKKEERT 5: een property (en haar pset) die de writer weglaat. Een onbekende JSON-sleutel is verlies; een sleutel die
// de writer kent en weglaat omdat het standaardveld alles zegt (`dayMeasureIo.ts`), niet.
const analysis = (json: string) => enc.encode(withLines(baseText, [
  `#9001=IFCPROPERTYSINGLEVALUE('ExactFloat',$,IFCTEXT('${json}'),$);`,
  "#9002=IFCPROPERTYSET('0analyse00000000000000',#6,'OPS_Analysis',$,(#9001));",
  "#9003=IFCRELDEFINESBYPROPERTIES('0analyseRel00000000000',#6,$,$,(#57),#9002);",
]));
await expectRefusal('OPS_Analysis met een onbekende sleutel, die de writer weglaat', analysis('{"vendorCoordinationId":7}'),
  'niet-gedragen', undefined, /^IFCPROPERTYSINGLEVALUE #9001: ontbreekt in de uitvoer \('ExactFloat'\)/, /^IFC[A-Z]+ #900[123]\b/);
// Ook met alleen bekende sleutels: de writer laat de property weg omdat het standaardveld de hele dagen draagt, maar de
// property zelf komt niet terug (fixronde 2: geen vrijstelling meer voor bekende sleutels).
await expectRefusal('OPS_Analysis met alleen bekende sleutels, die de writer weglaat', analysis('{"TotalFloat":[2,null]}'),
  'niet-gedragen', undefined, /^IFCPROPERTYSINGLEVALUE #9001: ontbreekt in de uitvoer \('ExactFloat'\)/, /^IFC[A-Z]+ #900[123]\b/);
await expectRefusal('een weggelaten property met een Description', enc.encode(withLines(baseText, [
  `#9001=IFCPROPERTYSINGLEVALUE('ExactFloat','Uitleg van een ander',IFCTEXT('{"TotalFloat":[2,null]}'),$);`,
  "#9002=IFCPROPERTYSET('0analyse00000000000000',#6,'OPS_Analysis',$,(#9001));",
  "#9003=IFCRELDEFINESBYPROPERTIES('0analyseRel00000000000',#6,$,$,(#57),#9002);",
])), 'niet-gedragen', undefined, /^IFCPROPERTYSINGLEVALUE #9001: ontbreekt in de uitvoer \('ExactFloat'\)/, /^IFC[A-Z]+ #900[123]\b/);
// Het werkplan heet zoals het project; een andere naam schrijft de writer niet terug (zie 2c). Sinds fixronde 3 blijft de
// naam staan (b); hernoemt de planner het project, dan krijgt het werkplan zijn naam (de writer leidt hem af).
{
  const src = enc.encode(eigen.replace(/^(#\d+=IFCPROJECT\('[^']*',#\d+,)'[^']*'/m, "$1'Proj'").replace(/^(#\d+=IFCWORKPLAN\('[^']*',#\d+,)'[^']*'/m, "$1'Plan'"));
  const r = await roundTrip("werkplan 'Plan' naast project 'Proj'", src);
  if (r) ok("werkplan 'Plan' naast project 'Proj': het werkplan heet nog 'Plan'", /^#\d+=IFCWORKPLAN\('[^']*',#\d+,'Plan',/m.test(text(r.out)));
  const renamed = await roundTrip("werkplan 'Plan' naast project 'Proj', project hernoemd", src, (d) => { d.project.name = 'Nieuw'; });
  if (renamed) ok("werkplan 'Plan', project hernoemd: het werkplan heet 'Nieuw'", /^#\d+=IFCWORKPLAN\('[^']*',#\d+,'Nieuw',/m.test(text(renamed.out)));
}
// #804 fase 1c E8 / 1022: Projectgegevens gebruikt applyProjectInfo. Twee echte bewerkingen, elk gevolgd door merge en
// de normale heropening. De oorspronkelijke gedeelde C-keten blijft ook in de tweede ronde letterlijk gelijk.
for (const file of ['fix1-leeg-live', 'fix1-leeg-live-bl', 'r4-k2', 'r4-k3', 'r5-eigen-plus-bonsai-baseline',
  'r5sol-gedeelde-calendar-pset', 'r6sol-twee-werkplannen', 'r7sol-twee-werkplannen-bronplek']) {
  const original = read(`tests/fixtures/ifc-foreign/council/${file}.ifc`);
  const index = scanStep(original);
  const classes = classify(index).classes;
  const contextTypes = new Set(['IFCOWNERHISTORY', 'IFCPERSONANDORGANIZATION', 'IFCPERSON', 'IFCORGANIZATION', 'IFCAPPLICATION']);
  const shared = Array.from({ length: index.count }, (_, i) => i)
    .filter(i => classes[i] === 2 && contextTypes.has(index.type(i)));
  ok(`${file}: een gedeelde owner history in C`, shared.some(i => index.type(i) === 'IFCOWNERHISTORY'));
  let bytes: Uint8Array = original;
  for (const round of [1, 2]) {
    const { store, snapshot } = await openInStore(bytes, `${file}.ifc`);
    const source = store.getState().ifcSource;
    if (!source?.foreign) { ok(`${file}: bron met vreemd deel`, false); break; }
    const wanted = {
      author: `Auteur ronde ${round}`, company: `Bedrijf ronde ${round}`,
      contact: round === 1
        ? { addressLines: ['Straat 1', 'Gebouw B'], postalCode: '2611 AB', town: 'Delft', country: 'NL', phone: '+31 15 123', email: 'plan@example.nl' }
        : { addressLines: ['Weg 2'], town: 'Gouda', website: 'https://example.nl' },
      logo: round === 1 ? logoFromStored('image/png', TINY_PNG) : undefined,
    };
    const patch = projectInfoPatch(store.getState().project, { ...store.getState().project, ...wanted });
    ok(`${file}, ronde ${round}: Projectgegevens past de wijziging toe`, store.getState().applyProjectInfo(patch, undefined).changed);
    eq(`${file}, ronde ${round}: Projectgegevens wijzigt beide velden`,
      [store.getState().project.author, store.getState().project.company], [wanted.author, wanted.company]);
    const merged = await tryMerge(snapshot(store), source);
    if (!merged.ok) {
      ok(`${file}, ronde ${round}: auteur en bedrijf schrijven (${merged.kinds.join(', ')})`, false);
      console.log(`BEWIJS auteur-bedrijf ${file} ronde ${round}: weigert ${merged.kinds.join(', ')}`);
      break;
    }
    bytes = merged.bytes;
    const reopened = await openForeign(bytes, `${file}.ifc`);
    eq(`${file}, ronde ${round}: auteur en bedrijf na heropenen`,
      [reopened.project.author, reopened.project.company], [wanted.author, wanted.company]);
    eq(`${file}, ronde ${round}: contactgegevens en logo na heropenen`,
      [reopened.project.contact, reopened.project.logo?.data], [wanted.contact, wanted.logo?.data]);
    eq(`${file}, ronde ${round}: alle vreemde stukken blijven gelijk`, mergeProblems(original, bytes), []);
    const after = scanStep(bytes);
    const byId = new Map(Array.from({ length: after.count }, (_, i) => [after.id(i), i]));
    for (const i of shared) {
      const j = byId.get(index.id(i));
      ok(`${file}, ronde ${round}: C-keten #${index.id(i)} bytegelijk`, j !== undefined
        && sameBytes(original.subarray(index.start(i), index.end(i)), bytes.subarray(after.start(j), after.end(j))));
    }
    console.log(`BEWIJS auteur-bedrijf ${file} ronde ${round}: heropend, auteur=${reopened.project.author}, bedrijf=${reopened.project.company}, C-keten=${shared.length}`);
  }
}

{
  const file = 'r4-k2';
  const editContact = async (bytes: Uint8Array, contact: Project['contact']) => {
    const { store, snapshot } = await openInStore(bytes, `${file}.ifc`);
    const source = store.getState().ifcSource;
    const patch = projectInfoPatch(store.getState().project, { ...store.getState().project, contact });
    ok(`${file}: contact ${contact?.town} toegepast`, !!source?.foreign && store.getState().applyProjectInfo(patch, undefined).changed);
    return source ? tryMerge(snapshot(store), source) : undefined;
  };
  const first = await editContact(read(`tests/fixtures/ifc-foreign/council/${file}.ifc`), { addressLines: ['Straat 1'], town: 'Delft', postalCode: '2611 AB' });
  if (!first?.ok) ok(`${file}: contact Delft schrijft`, false);
  else {
    const boxed = text(first.bytes).replace(/(=IFCPOSTALADDRESS\(\.OFFICE\.,\$,\$,\$,\([^)]*\)),\$,('Delft'),\$,/, "$1,'Postbus 12',$2,'Zuid-Holland',");
    ok(`${file}: postbus en regio staan in de bron`, boxed.includes("'Postbus 12','Delft','Zuid-Holland'"));
    const kept = await editContact(enc.encode(boxed), { addressLines: ['Straat 1'], town: 'Gouda', postalCode: '2611 AB' });
    if (!kept?.ok) ok(`${file}: alleen de plaats wijzigen schrijft (${kept?.ok === false ? kept.kinds.join(', ') : 'geen bron'})`, false);
    else {
      ok(`${file}: postbus en regio blijven staan als alleen de plaats verandert`, text(kept.bytes).includes("'Postbus 12','Gouda','Zuid-Holland'"));
      eq(`${file}: de nieuwe plaats na heropenen`, (await openForeign(kept.bytes, `${file}.ifc`)).project.contact?.town, 'Gouda');
    }
  }
  const townOnly = await editContact(read(`tests/fixtures/ifc-foreign/council/${file}.ifc`), { town: 'Delft' });
  if (!townOnly?.ok) ok(`${file}: alleen de plaats Delft schrijft`, false);
  else {
    const boxed = text(townOnly.bytes).replace(/(=IFCPOSTALADDRESS\(\.OFFICE\.,\$,\$,\$,\$),\$,('Delft'),\$,/, "$1,'Postbus 12',$2,'Zuid-Holland',");
    ok(`${file}: postbus en regio staan naast alleen een plaats`, boxed.includes("'Postbus 12','Delft','Zuid-Holland'"));
    const cleared = await editContact(enc.encode(boxed), undefined);
    if (!cleared?.ok) ok(`${file}: de plaats wissen schrijft (${cleared?.ok === false ? cleared.kinds.join(', ') : 'geen bron'})`, false);
    else {
      ok(`${file}: postbus en regio blijven staan als de plaats gewist is`,
        /=IFCPOSTALADDRESS\(\.OFFICE\.,\$,\$,\$,\$,'Postbus 12',\$,'Zuid-Holland',\$,\$\);/.test(text(cleared.bytes)));
      eq(`${file}: geen plaats na heropenen`, (await openForeign(cleared.bytes, `${file}.ifc`)).project.contact?.town, undefined);
    }
  }
}

// §4.4: de aanwezige velden in OPS_ProjectSettings winnen van de eigen werkplaneigenaar, ook bewust leeg.
{
  const original = readFileSync(join(ROOT, 'tests/fixtures/ifc-project-owner/vreemde-eerste-eigenaar.ifc'), 'utf8');
  const selected = await openForeign(enc.encode(original));
  const context = selected.ifcSource;
  ok('bytes-route: de eerste OTHER-eigenaar blijft C-context in de leesinvoer', !!context
    && context.classes[context.chunkIds.indexOf(90006)] === 2);
  eq('bytes-route: de eigen werkplaneigenaar bepaalt auteur en bedrijf',
    [selected.project.author, selected.project.company], ['Eigen auteur', 'Eigen bedrijf']);
  const input = original
    .replace(/('OPS_ProjectSettings',\$,\()([^)]*)\)/, '$1$2,#90101,#90102)');
  ok('projectgegevens: de twee voorrangsvelden hangen aan de bestaande settings', input.includes('#90101,#90102'));
  const settings = await openForeign(enc.encode(withLines(input, [
    "#90101=IFCPROPERTYSINGLEVALUE('Author',$,$,$);",
    "#90102=IFCPROPERTYSINGLEVALUE('Organization',$,IFCLABEL('Bedrijf uit settings'),$);",
  ])));
  eq('projectgegevens: settings winnen, een lege auteur blijft leeg',
    [settings.project.author, settings.project.company], ['', 'Bedrijf uit settings']);
}

// ── 5d. Eigen zoektocht (fixronde 1 van #867): per P-entiteittype dat de writer opnieuw schrijft een proef ──
// Elke proef zet in een eigen bestand met een vreemd deel één waarde die de writer niet terugschrijft. Tot fixronde 2
// weigerde de merge met het juiste geval op het stuk en het argument (`detail`). Sinds fixronde 3 zet (b) de bronwaarde
// terug: de merge schrijft, en de uitvoer heeft de waarde (`keep`). Wat (b) niet kan terugzetten (een stuk zonder
// tegenhanger, een eigen pset die anders wordt), weigert nog: daar staat geen `keep`.
const showcaseWithWall = (prefix: string, line: string) => enc.encode(replaceLine(showcaseApp, prefix, line));
const SEARCH: readonly { label: string; bytes: Uint8Array; kind: string; detail: RegExp; only?: RegExp; keep?: string | RegExp }[] = [
  { label: 'IfcTask: ObjectType', keep: "'Type van Bonsai'",  kind: 'niet-gedragen', detail: /^IFCTASK #51, argument 4/,
    bytes: enc.encode(replaceLine(eigen, '#51=', "#51=IFCTASK('2bl5huCqaJNQoiPDoJLdX4',#6,'Set up site',$,'Type van Bonsai','2.1',$,$,$,.F.,$,#50,.LOGISTIC.);")) },
  { label: 'IfcRelSequence: Name', keep: "'Relatie van Bonsai'",  kind: 'niet-gedragen', detail: /^IFCRELSEQUENCE #91, argument 2/,
    bytes: enc.encode(replaceLine(eigen, '#91=', "#91=IFCRELSEQUENCE('3PojQSwT308F3rahVEzxwR',#6,'Relatie van Bonsai',$,#47,#51,$,.FINISH_START.,$);")) },
  { label: 'resource: LongDescription', keep: "'Bricklayers',$,$,$,'Lange omschrijving',",  kind: 'niet-gedragen', detail: /^IFCLABORRESOURCE #110, argument 6/,
    bytes: enc.encode(replaceLine(eigen, '#110=', "#110=IFCLABORRESOURCE('34SuBObt1dKPNSent0osWG',#6,'Bricklayers',$,$,$,'Lange omschrijving',$,$,$,.NOTDEFINED.);")) },
  { label: 'IfcWorkCalendar: ObjectType', keep: "'Kalender van Bonsai'",  kind: 'niet-gedragen', detail: /^IFCWORKCALENDAR #38, argument 4/,
    bytes: enc.encode(eigen.replace("#38=IFCWORKCALENDAR('2GA09wPbkE$RrSwEmUNTsf',#6,'Construction calendar NL','Standard construction calendar: Mon-Fri 07:00-16:00',$,",
      "#38=IFCWORKCALENDAR('2GA09wPbkE$RrSwEmUNTsf',#6,'Construction calendar NL','Standard construction calendar: Mon-Fri 07:00-16:00','Kalender van Bonsai',")) },
  { label: 'IfcWorkTime: label van de werkweek', keep: "IFCWORKTIME('Werkweek van Bonsai',",  kind: 'niet-gedragen', detail: /^IFCWORKTIME #19, argument 0/,
    bytes: enc.encode(replaceLine(eigen, '#19=', "#19=IFCWORKTIME('Werkweek van Bonsai',.PREDICTED.,$,#18,$,$);")) },
  { label: 'IfcRecurrencePattern: Interval', keep: '(1,2,3,4,5),$,$,2,$,(',  kind: 'niet-gedragen', detail: /^IFCRECURRENCEPATTERN #18, argument 5/,
    bytes: enc.encode(replaceLine(eigen, '#18=', '#18=IFCRECURRENCEPATTERN(.WEEKLY.,$,(1,2,3,4,5),$,$,2,$,(#17));')) },
  // De lezer sorteert de blokken; die volgorde zet (b) terug. Maar hij leest de kalender dan met 8,5 uur als uurkalender,
  // en `HoursPerDay` (8) komt niet terug: een eigen pset die anders wordt, zet (b) niet terug (structuur).
  { label: 'IfcTimePeriod: de volgorde van de blokken', kind: 'niet-gedragen', detail: /^IFCPROPERTYSINGLEVALUE #39: ontbreekt in de uitvoer \('HoursPerDay'\)/,
    only: /^IFC(RECURRENCEPATTERN #18|PROPERTYSET #40|PROPERTYSINGLEVALUE #39)\b/,
    bytes: enc.encode(withLines(replaceLine(replaceLine(eigen, '#17=', "#17=IFCTIMEPERIOD('12:30:00','16:00:00');"),
      '#18=', '#18=IFCRECURRENCEPATTERN(.WEEKLY.,$,(1,2,3,4,5),$,$,$,$,(#17,#9001));'), ["#9001=IFCTIMEPERIOD('07:00:00','12:00:00');"])) },
  { label: 'live IfcWorkSchedule: Name', keep: /#43=IFCWORKSCHEDULE\('1xkfxg8DBe_v6M7NKbP40\$',#\d+,'Uitvoering',/,  kind: 'niet-gedragen', detail: /^IFCWORKSCHEDULE #43, argument 2/,
    // `split`/`join`, geen `replace`: in een vervangtekst is `$'` een patroon (het GlobalId eindigt op `$`).
    bytes: enc.encode(eigen.split("#43=IFCWORKSCHEDULE('1xkfxg8DBe_v6M7NKbP40$',#6,'Construction schedule v1.0',").join("#43=IFCWORKSCHEDULE('1xkfxg8DBe_v6M7NKbP40$',#6,'Uitvoering',")) },
  { label: 'baseline (IfcWorkSchedule .BASELINE.): Purpose', keep: "'Contract'",  kind: 'niet-gedragen', detail: /^IFCWORKSCHEDULE #44, argument 8/,
    bytes: enc.encode(eigen.replace("'Baseline plan',$,$,$,'2026-10-26T11:31:06.855Z',$,$,", "'Baseline plan',$,$,$,'2026-10-26T11:31:06.855Z',$,'Contract',")) },
  { label: 'IfcRelNests: Name', keep: "'Indeling van Bonsai'",  kind: 'niet-gedragen', detail: /^IFCRELNESTS #86, argument 2/,
    bytes: enc.encode(replaceLine(eigen, '#86=', "#86=IFCRELNESTS('019zaG0nTwHMAjntv3hgaB',#6,'Indeling van Bonsai',$,#49,(#51,#53));")) },
  { label: 'IfcRelAssignsToProcess: Description', keep: "'Toewijzing van Bonsai'",  kind: 'niet-gedragen', detail: /^IFCRELASSIGNSTOPROCESS #145, argument 3/,
    bytes: enc.encode(replaceLine(eigen, '#145=', "#145=IFCRELASSIGNSTOPROCESS('0qaSpDMFm3_b9f8mO9$CFm',#6,$,'Toewijzing van Bonsai',(#109,#110),$,#63,$);")) },
  { label: 'IfcRelAggregates: Name', keep: /IFCRELAGGREGATES\('[^']*',#\d+,'Indeling',/,  kind: 'niet-gedragen', detail: /^IFCRELAGGREGATES #45, argument 2/,
    bytes: enc.encode(replaceLine(eigen, '#45=', "#45=IFCRELAGGREGATES('3r_tvuxgJO4K6Bs7LAtOAp',#6,'Indeling',$,#42,(#43,#44));")) },
  { label: 'IfcOwnerHistory: State', keep: '.READWRITE.,.NOCHANGE.',  kind: 'niet-gedragen', detail: /^IFCOWNERHISTORY #6, argument 2/,
    bytes: enc.encode(replaceLine(r4, '#6=', '#6=IFCOWNERHISTORY(#3,#5,.READWRITE.,.NOCHANGE.,$,$,$,1787775670);')) },
  // In r4-k1 is de persoon C (ook een vreemde IfcPersonAndOrganization wijst ernaar); in de showcase is hij P.
  { label: 'IfcPerson: GivenName', keep: "'Project director','Jan'",  kind: 'niet-gedragen', detail: /^IFCPERSON #1, argument 2/,
    bytes: showcaseWithWall('#1=', "#1=IFCPERSON($,'Project director','Jan',$,$,$,$,$);") },
  { label: 'IfcPersonAndOrganization: Roles', keep: ',(#90007));',  kind: 'niet-gedragen', detail: /^IFCPERSONANDORGANIZATION #3, argument 2/,
    bytes: enc.encode(withLines(replaceLine(showcaseApp, '#3=', '#3=IFCPERSONANDORGANIZATION(#1,#2,(#90007));'), ['#90007=IFCACTORROLE(.ARCHITECT.,$,$);'])) },
  { label: 'IfcApplication: ApplicationFullName', keep: "'Open Planner Studio (bewerkt)'",  kind: 'niet-gedragen', detail: /^IFCAPPLICATION #5, argument 2/,
    bytes: enc.encode(replaceLine(r4, '#5=', "#5=IFCAPPLICATION(#4,'0.1','Open Planner Studio (bewerkt)','OPS');")) },
  { label: 'IfcProject (P): LongName', keep: "'Lange naam'",  kind: 'niet-gedragen', detail: /^IFCPROJECT #13, argument 5/,
    bytes: enc.encode(replaceLine(r4, '#13=', "#13=IFCPROJECT('Q$fb4XQXzz2tLNCnyhvp85',#6,'Review bronproject',$,$,'Lange naam',$,(#12),#9);")) },
  { label: 'eenheden van een eigen project: een eenheid erbij', kind: 'niet-gedragen', detail: /^IFCSIUNIT #9001: ontbreekt in de uitvoer/,
    only: /^IFC(SIUNIT #9001|UNITASSIGNMENT #9)\b/,
    bytes: enc.encode(withLines(replaceLine(r4, '#9=', '#9=IFCUNITASSIGNMENT((#7,#8,#9001));'), ['#9001=IFCSIUNIT(*,.MASSUNIT.,.KILO.,.GRAM.);'])) },
  { label: 'context van een eigen project: Precision', keep: "'Plan',3,1.0E-03,",  kind: 'niet-gedragen', detail: /^IFCGEOMETRICREPRESENTATIONCONTEXT #12, argument 3/,
    bytes: enc.encode(replaceLine(r4, '#12=', "#12=IFCGEOMETRICREPRESENTATIONCONTEXT($,'Plan',3,1.0E-03,#11,$);")) },
  { label: 'IfcPropertySet: Description', keep: "'OPS_Analysis','Uitleg van een ander'",  kind: 'niet-gedragen', detail: /^IFCPROPERTYSET #260, argument 3/,
    bytes: enc.encode(replaceLine(eigen, '#260=', "#260=IFCPROPERTYSET('01AsvZxUljmG1vHQZTRE5x',#6,'OPS_Analysis','Uitleg van een ander',(#259));")) },
  { label: 'property: Unit', keep: /'ExactFloat',\$,IFCTEXT\('\{"TotalFloat":\[3,1440\],"FreeFloat":\[0,0\]\}'\),#\d+\);/,  kind: 'niet-gedragen', detail: /^IFCPROPERTYSINGLEVALUE #259, argument 3/,
    bytes: enc.encode(replaceLine(eigen, '#259=', `#259=IFCPROPERTYSINGLEVALUE('ExactFloat',$,IFCTEXT('{"TotalFloat":[3,1440],"FreeFloat":[0,0]}'),#7);`)) },
  { label: 'IfcSimplePropertyTemplate: Description', keep: "'Cost estimate','Uitleg van een ander'",  kind: 'niet-gedragen', detail: /^IFCSIMPLEPROPERTYTEMPLATE #1569, argument 3/,
    bytes: showcaseWithWall('#1569=', "#1569=IFCSIMPLEPROPERTYTEMPLATE('0aOuJjC800sy1ONQtwIfSB',#6,'Cost estimate','Uitleg van een ander',.P_SINGLEVALUE.,'IfcMonetaryMeasure',$,$,$,$,$,$);") },
  { label: 'IfcPropertySetTemplate: ApplicableEntity', keep: "'IfcTask,IfcProcedure'",  kind: 'niet-gedragen', detail: /^IFCPROPERTYSETTEMPLATE #1572, argument 5/,
    bytes: showcaseWithWall('#1572=', "#1572=IFCPROPERTYSETTEMPLATE('21BEfWwU0ulhEEz0WA5oeQ',#6,'OPS_CustomFields',$,.PSET_OCCURRENCEDRIVEN.,'IfcTask,IfcProcedure',(#1569,#1570,#1571));") },
  { label: 'IfcPropertyEnumeration: Unit', keep: /IFCPROPERTYENUMERATION\('Tower',\(IFCLABEL\('A'\),IFCLABEL\('B'\),IFCLABEL\('C'\),IFCLABEL\('GEN'\)\),#\d+\);/,  kind: 'niet-gedragen', detail: /^IFCPROPERTYENUMERATION #1573, argument 2/,
    bytes: showcaseWithWall('#1573=', "#1573=IFCPROPERTYENUMERATION('Tower',(IFCLABEL('A'),IFCLABEL('B'),IFCLABEL('C'),IFCLABEL('GEN')),#7);") },
  { label: 'IfcPropertyEnumeratedValue: Description', keep: "'Tower',IFCTEXT('Uitleg van een ander'),",  kind: 'niet-gedragen', detail: /^IFCPROPERTYENUMERATEDVALUE #1579, argument 1/,
    bytes: showcaseWithWall('#1579=', "#1579=IFCPROPERTYENUMERATEDVALUE('Tower',IFCTEXT('Uitleg van een ander'),(IFCLABEL('GEN')),$);") },
  { label: 'IfcRelDeclares: Name', keep: "'Templates'",  kind: 'niet-gedragen', detail: /^IFCRELDECLARES #1578, argument 2/,
    bytes: showcaseWithWall('#1578=', "#1578=IFCRELDECLARES('0a64cPJBj3TA5$K6E0K85k',#6,'Templates',$,#13,(#1572,#1577));") },
  { label: 'IfcRelAssignsToControl: Name', keep: "'Schema'",  kind: 'niet-gedragen', detail: /^IFCRELASSIGNSTOCONTROL #174, argument 2/,
    bytes: enc.encode(replaceLine(eigen, '#174=', "#174=IFCRELASSIGNSTOCONTROL('3zl3akoXTe88uDKhkyNOSy',#6,'Schema',$,(#47,#49,#51,#53,#55,#57,#59,#61,#63,#65,#67,#69,#71,#73,#75,#77,#79,#81,#83,#85),$,#43);")) },
  { label: 'IfcRelDefinesByProperties: Name', keep: "'Analyse'",  kind: 'niet-gedragen', detail: /^IFCRELDEFINESBYPROPERTIES #261, argument 2/,
    bytes: enc.encode(replaceLine(eigen, '#261=', "#261=IFCRELDEFINESBYPROPERTIES('3UIq0yU221UujFF9jqIDdV',#6,'Analyse',$,(#47),#260);")) },
  { label: 'IfcOrganization: Identification', keep: "IFCORGANIZATION('KvK 123',",  kind: 'niet-gedragen', detail: /^IFCORGANIZATION #2, argument 0/,
    bytes: enc.encode(replaceLine(r4, '#2=', "#2=IFCORGANIZATION('KvK 123',$,$,$,$);")) },
  { label: 'IfcSIUnit: Prefix', keep: '.LENGTHUNIT.,.MILLI.,.METRE.',  kind: 'niet-gedragen', detail: /^IFCSIUNIT #7, argument 2/,
    bytes: enc.encode(replaceLine(r4, '#7=', '#7=IFCSIUNIT(*,.LENGTHUNIT.,.MILLI.,.METRE.);')) },
  { label: 'IfcCartesianPoint van de context: Coordinates', keep: 'IFCCARTESIANPOINT((1.,0.,0.))',  kind: 'niet-gedragen', detail: /^IFCCARTESIANPOINT #10, argument 0/,
    bytes: enc.encode(replaceLine(r4, '#10=', '#10=IFCCARTESIANPOINT((1.,0.,0.));')) },
  { label: 'IfcAxis2Placement3D van de context: RefDirection', keep: ',$,#9002);',  kind: 'niet-gedragen', detail: /^IFCAXIS2PLACEMENT3D #11, argument 2/,
    bytes: enc.encode(withLines(replaceLine(r4, '#11=', '#11=IFCAXIS2PLACEMENT3D(#10,$,#9002);'), ['#9002=IFCDIRECTION((1.,0.,0.));'])) },
];
// Zonder wijziging schrijft de merge elk van deze bestanden (de proef meet dus alleen de ene waarde).
await roundTrip('zoektocht: eigen-plus-model zonder wijziging', enc.encode(eigen));
await roundTrip('zoektocht: r4-k1 zonder wijziging', enc.encode(r4));
await roundTrip('zoektocht: showcase met een wand van Revit', enc.encode(showcaseApp));
{
  // Een gedeelde persoon (C) blijft byte-gelijk staan, en de eigen owner history wijst naar de persoon van de writer, een
  // kopie (`id`). Sinds fixronde 3 krijgt die kopie de GivenName van de bron terug (b): de persoon staat er twee keer.
  const k1Jan = enc.encode(replaceLine(r4, '#1=', "#1=IFCPERSON($,'','Jan',$,$,$,$,$);"));
  const r = await roundTrip('zoektocht: r4-k1 met een GivenName op de gedeelde persoon', k1Jan, rewrite);
  if (r) eq('zoektocht: r4-k1 met een GivenName: de gedeelde persoon en de kopie hebben Jan', text(r.out).split("'','Jan',").length - 1, 2);
}
const has = (out: Uint8Array, keep: string | RegExp) => (typeof keep === 'string' ? text(out).includes(keep) : keep.test(text(out)));
for (const t of SEARCH) {
  if (!t.keep) { await expectRefusal(`zoektocht: ${t.label}`, t.bytes, t.kind, undefined, t.detail, t.only ?? pieceOf(t.detail)); continue; }
  const r = await roundTrip(`zoektocht: ${t.label}`, t.bytes);
  if (r) ok(`zoektocht: ${t.label}: de bronwaarde staat in de uitvoer (${t.keep})`, has(r.out, t.keep));
}

// ── 5c. BLOKKEERT 1: de vier projectvelden alleen bij een project dat niet P is ──
// Een eigen bestand zonder model met `ProjectName` in OPS_ProjectSettings (de proef van de reviewers). Met de flag aan is
// het project P: de lezer leest de naam uit het IfcProject, zoals main, en Opslaan is de gewone writer. Met de flag uit
// bewaakt `check-ifc-foreign-pariteit.ts` hetzelfde tegen de uitvoer van main zelf.
for (const name of ['showcase-verbouwing-eengezinswoning.ifc', '03-kantoorgebouw-zuidas.ifc']) {
  const bytes = read(`tests/planning/fixtures/projectnaam-in-settings/${name}`);
  const label = `${name} met ProjectName`;
  const opened = await openForeign(bytes);
  const plain = readIFC(new TextDecoder().decode(bytes));
  const source = (await openForeignRaw(bytes)).ifcSource!;
  ok(`${label}: geen vreemd deel (het project is P)`, opened.ifcSource === undefined && source.foreign === false);
  eq(`${label}: de naam komt uit het IfcProject, zoals main`, opened.project.name, plain.project.name);
  ok(`${label}: niet de naam uit OPS_ProjectSettings`, opened.project.name !== 'Naam van een ander programma');
  reseed(0x1b01);
  const saved = await writeIfcMerge(cloneDomain(opened), source);
  reseed(0x1b01);
  const main = enc.encode(writeIFC(cloneDomain(plain as Opened)));
  ok(`${label}: Opslaan is de gewone writer, gelijk aan de lezer van main`, sameBytes(saved, main));
}
{
  // De merge schrijft de vier velden alleen als het project van de bron niet P is (`projectSourceId`). In r4-k1 is het
  // project P (de writer schrijft het opnieuw); in eigen-plus-model is het C (het model hangt eronder).
  for (const [label, src, want] of [['r4-k1 (project P)', r4, false], ['eigen-plus-model (project C)', eigen, true]] as const) {
    const opened = await openForeign(enc.encode(src));
    const outcome = await tryMerge(await rewrite(cloneDomain(opened)), opened.ifcSource!);
    if (!outcome.ok) { diffs.push(`${label}: de merge weigert (${outcome.error.cases.map(c => c.detail).slice(0, 2).join(' | ')})`); checks++; continue; }
    const saved = text(outcome.bytes);
    eq(`${label}: de merge schrijft ProjectName in OPS_ProjectSettings`, saved.includes("IFCPROPERTYSINGLEVALUE('ProjectName'"), want);
  }
}

// ── 5e. Fixronde 2 van #867: de negen tegenvoorbeelden van ronde 2 ──
// Elk op de concrete bronwaarde, zonder bewerking. Op `2848638cc` schreef de merge ze, en ging de waarde stil verloren; in
// fixronde 2 weigerde de merge (`niet-gedragen` op precies dat stuk). Sinds fixronde 3 blijft de waarde staan (b, `keep`),
// behalve waar (b) niet past: een stuk zonder tegenhanger (B3 van Sol) of een eigen pset die anders wordt (P2DT12H: de
// lezer leest de kalender dan als uurkalender). Met een domeinveld erbij ook de bewuste bewerking van hetzelfde veld,
// vanuit een bron die de lezer wel draagt; vanuit de bron met de waarde staat dat in 5h.
const replaceIn = (src: string, from: string, to: string) => {
  if (!src.includes(from)) throw new Error(`geen ${from.slice(0, 60)}`);
  return src.split(from).join(to); // `split`/`join`: geen vervangpatronen (`$'`) in de tekst
};
const TASK_51 = "#51=IFCTASK('2bl5huCqaJNQoiPDoJLdX4',#6,'Set up site',$,$,'2.1',$,$,$,.F.,$,#50,.LOGISTIC.);";
const TIME_50 = "#50=IFCTASKTIME('Set up site Time',.PREDICTED.,$,.WORKTIME.,'P0Y0M2D',";
const COUNTER: readonly { label: string; bytes: Uint8Array; detail: RegExp; only: RegExp; keep?: RegExp; kind?: string }[] = [
  { label: 'B1 (Terra): IfcTask.Status', keep: /#51=IFCTASK\([^;]*'2\.1',\$,'ON HOLD',/, detail: /^IFCTASK #51, argument 7: 'ON HOLD' → \$/, only: /^IFCTASK #51\b/,
    bytes: enc.encode(replaceIn(eigen, TASK_51, TASK_51.replace("'2.1',$,$,$,", "'2.1',$,'ON HOLD',$,"))) },
  { label: 'B1 (Terra): IfcTaskTime.DurationType', keep: /IFCTASKTIME\('Set up site Time',\.PREDICTED\.,\$,\.NOTDEFINED\.,/, detail: /^IFCTASKTIME #50, argument 3: \.NOTDEFINED\. → \.WORKTIME\./, only: /^IFCTASKTIME #50\b/,
    bytes: enc.encode(replaceIn(eigen, TIME_50, TIME_50.replace('.WORKTIME.', '.NOTDEFINED.'))) },
  { label: 'B1 (Terra): IfcTaskTime.ScheduleDuration P2DT12H', detail: /^IFCPROPERTYSET #40 \(OPS_Calendar\), argument 4: \(#39\) → /,
    only: /^IFC(TASKTIME #50|PROPERTYSET #40|PROPERTYSINGLEVALUE #39)\b/,
    bytes: enc.encode(replaceIn(eigen, TIME_50, TIME_50.replace("'P0Y0M2D'", "'P2DT12H'"))) },
  { label: 'B1 (Sol): IfcWorkSchedule #43.PredefinedType', keep: /#43=IFCWORKSCHEDULE\([^;]*,\.ACTUAL\.\);/, detail: /^IFCWORKSCHEDULE #43, argument 13: \.ACTUAL\. → \.PLANNED\./, only: /^IFCWORKSCHEDULE #43\b/,
    bytes: enc.encode(replaceIn(eigen, "'2027-05-07T07:00:00','2027-07-07T07:00:00',.PLANNED.);\n#44=", "'2027-05-07T07:00:00','2027-07-07T07:00:00',.ACTUAL.);\n#44=")) },
  { label: "B1 (Sol): IfcPropertyEnumeration #1573 met IFCLABEL('VENDOR')", keep: /IFCPROPERTYENUMERATION\('Tower',\(IFCLABEL\('A'\),IFCLABEL\('B'\),IFCLABEL\('C'\),IFCLABEL\('GEN'\),IFCLABEL\('VENDOR'\)\),\$\);/, detail: /^IFCPROPERTYENUMERATION #1573, argument 1: \(IFCLABEL\('A'\),IFCLABEL\('B'\),IFCLABEL\('C'\),IFCLABEL\('GEN'\),I → \(IFCLABEL\('A'\),IFCLABEL\('B'\),IFCLABEL\('C'\),IFCLABEL\('GEN'\)\)$/,
    only: /^IFCPROPERTYENUMERATION #1573\b/,
    bytes: showcaseWithWall('#1573=', "#1573=IFCPROPERTYENUMERATION('Tower',(IFCLABEL('A'),IFCLABEL('B'),IFCLABEL('C'),IFCLABEL('GEN'),IFCLABEL('VENDOR')),$);") },
  { label: 'B2 (Sol): IfcPropertyEnumeratedValue #1579 met twee waarden', keep: /IFCPROPERTYENUMERATEDVALUE\('Tower',\$,\(IFCLABEL\('GEN'\),IFCLABEL\('A'\)\),\$\);/,
    detail: /^IFCPROPERTYENUMERATEDVALUE #1579, argument 2: \(IFCLABEL\('GEN'\),IFCLABEL\('A'\)\) → \(IFCLABEL\('GEN'\)\)/, only: /^IFCPROPERTYENUMERATEDVALUE #1579\b/,
    bytes: showcaseWithWall('#1579=', "#1579=IFCPROPERTYENUMERATEDVALUE('Tower',$,(IFCLABEL('GEN'),IFCLABEL('A')),$);") },
  { label: 'B3 (Terra): ExactFloat [3,1440,"BEWAAR-DIT"]', keep: /"TotalFloat":\[3,1440,"BEWAAR-DIT"\]/, detail: /^IFCPROPERTYSINGLEVALUE #259\b/, only: /^IFC[A-Z]+ #(259|260|261)\b/,
    bytes: enc.encode(replaceIn(eigen, `IFCTEXT('{"TotalFloat":[3,1440],"FreeFloat":[0,0]}'),$);\n#260=`, `IFCTEXT('{"TotalFloat":[3,1440,"BEWAAR-DIT"],"FreeFloat":[0,0]}'),$);\n#260=`)) },
  { label: 'B3 (Sol): ExactFloat [2,null,867] op taak #51', detail: /^IFCPROPERTYSINGLEVALUE #265\b/, only: /^IFC[A-Z]+ #(265|266|267)\b/,
    bytes: enc.encode(replaceIn(eigen, `IFCTEXT('{"TotalFloat":[3,1440],"FreeFloat":[3,1440]}'),$);\n#266=`, `IFCTEXT('{"TotalFloat":[2,null,867]}'),$);\n#266=`)) },
  { label: 'B3 (Sol): ExactFloat [867] op taak #51', detail: /^IFCPROPERTYSINGLEVALUE #265\b/, only: /^IFC[A-Z]+ #(265|266|267)\b/,
    bytes: enc.encode(replaceIn(eigen, `IFCTEXT('{"TotalFloat":[3,1440],"FreeFloat":[3,1440]}'),$);\n#266=`, `IFCTEXT('{"TotalFloat":[867]}'),$);\n#266=`)) },
  // B4: de massa-eenheid is C (een vreemde property op de wand wijst ernaar); haar lidmaatschap van de projecteenheden
  // (P) ging verloren. Nu vergelijkt de toets ook verwijzingen naar niet-P-doelen.
  { label: 'B4 (Sol): een gedeelde eenheid in de projecteenheden', keep: /IFCUNITASSIGNMENT\(\(#\d+,#\d+,#9001\)\);/, detail: /^IFCUNITASSIGNMENT #9, argument 0: \(#7,#8,#9001\) → /, only: /^IFCUNITASSIGNMENT #9\b/,
    bytes: enc.encode(withLines(replaceLine(r4, '#9=', '#9=IFCUNITASSIGNMENT((#7,#8,#9001));'), [
      '#9001=IFCSIUNIT(*,.MASSUNIT.,.KILO.,.GRAM.);',
      "#9002=IFCPROPERTYSINGLEVALUE('VendorMass',$,IFCMASSMEASURE(12.5),#9001);",
      "#9003=IFCPROPERTYSET('0vendorMassPset0000000',#903,'Pset_Vendor',$,(#9002));",
      "#9004=IFCRELDEFINESBYPROPERTIES('0vendorMassRel00000000',#903,$,$,(#904),#9003);",
    ])) },
];
{
  const b4 = COUNTER[COUNTER.length - 1].bytes;
  const index = scanStep(b4);
  ok('B4: de massa-eenheid is C in de bron', classify(index).classes[index.chunkOf('9001')] === 2);
}
for (const t of COUNTER) {
  if (!t.keep) { await expectRefusal(`tegenvoorbeeld ${t.label}`, t.bytes, t.kind ?? 'niet-gedragen', undefined, t.detail, t.only); continue; }
  const r = await roundTrip(`tegenvoorbeeld ${t.label}`, t.bytes);
  if (r) ok(`tegenvoorbeeld ${t.label}: de bronwaarde staat in de uitvoer (${t.keep})`, t.keep.test(text(r.out)));
}

// De bewuste bewerking van hetzelfde veld, vanuit de bron die de lezer draagt (`eigen`, `showcaseApp`).
const taskNamed = (d: Domain, name: string) => d.tasks.find(t => t.name === name)!;
{
  const r = await roundTrip('bewerking: Status (een lopende taak op 100 %)', enc.encode(eigen), (d) => {
    const t = taskNamed(d, 'Set up site');
    t.status = 'STARTED';
    t.time.completion = 1;
    delete t.time.actualFinish;
  });
  if (r) ok("bewerking: Status: taak #51 krijgt 'STARTED'", lineOf(r.out, '51').includes("'2.1',$,'STARTED',"));
}
{
  const r = await roundTrip('bewerking: DurationType', enc.encode(eigen), (d) => { taskNamed(d, 'Set up site').time.durationType = 'ELAPSEDTIME'; });
  if (r) ok('bewerking: DurationType: kalendertijd in de uitvoer', /IFCTASKTIME\('Set up site Time',\.PREDICTED\.,\$,\.ELAPSEDTIME\.,/.test(text(r.out)));
}
{
  const r = await roundTrip('bewerking: ScheduleDuration', enc.encode(eigen), (d) => {
    const time = taskNamed(d, 'Set up site').time;
    time.scheduleDuration += 1;
    if (time.durationMinutes !== undefined) time.durationMinutes += 480;
  });
  if (r) ok('bewerking: ScheduleDuration: de taaktijd van #51 krijgt de nieuwe duur', /^#\d+=IFCTASKTIME\('Set up site Time',[^;]*'P0Y0M3D'/m.test(text(r.out)));
}
// IfcWorkSchedule.PredefinedType en de projecteenheden (B4) hebben geen domeinveld: de planner kan ze niet bewerken.
{
  const r = await roundTrip('bewerking: een waarde erbij in de enumeratie Tower', enc.encode(showcaseApp), (d) => {
    const tower = d.activityCodeTypes!.find(t => t.name === 'Tower')!;
    tower.values.push({ ...structuredClone(tower.values[0]), id: 'acv-1b', code: 'D' });
  });
  if (r) ok("bewerking: enumeratie: Tower noemt IFCLABEL('D')", /IFCPROPERTYENUMERATION\('Tower',\([^;]*IFCLABEL\('D'\)\)/.test(text(r.out)));
}
// #885 / review Sol (#889): twee waarden met dezelfde codetekst, de tweede boven de eerste gezet. De merge schrijft dan
// het waarde-id naast de enumeratie en moet de taak na herlezen op dezelfde waarde laten wijzen.
{
  let taskId = '';
  let firstId = '';
  const r = await roundTrip('bewerking: dubbele codetekst in Tower, herordend', enc.encode(showcaseApp), (d) => {
    const tower = d.activityCodeTypes!.find(t => t.name === 'Tower')!;
    const a = tower.values.find(v => v.code === 'A')!;
    a.description = 'eerste A';
    firstId = a.id;
    taskId = d.tasks.find(t => t.activityCodes?.[tower.id] === a.id)?.id ?? d.tasks[0]!.id;
    d.tasks.find(t => t.id === taskId)!.activityCodes = { ...(d.tasks.find(t => t.id === taskId)!.activityCodes ?? {}), [tower.id]: a.id };
    tower.values.unshift({ ...structuredClone(a), id: 'acv-dub', description: 'tweede A' });
  });
  if (r) {
    const tower = r.reread.activityCodeTypes?.find(t => t.name === 'Tower');
    const value = tower?.values.find(v => v.id === r.reread.tasks.find(t => t.id === taskId)?.activityCodes?.[tower.id]);
    eq('bewerking: dubbele codetekst: de taak houdt na herlezen haar waarde', value?.description, 'eerste A');
    ok('bewerking: dubbele codetekst: de uitvoer noemt het waarde-id', text(r.out).includes('Tower #id'));
    void firstId;
  }
}
{
  const r = await roundTrip('bewerking: de waarde van Tower op een taak', enc.encode(showcaseApp), (d) => {
    const tower = d.activityCodeTypes!.find(t => t.name === 'Tower')!;
    const gen = tower.values.find(v => v.code === 'GEN')!;
    const a = tower.values.find(v => v.code === 'A')!;
    const task = d.tasks.find(t => t.activityCodes?.[tower.id] === gen.id)!;
    task.activityCodes![tower.id] = a.id;
  });
  const count = (s: string, x: string) => s.split(x).length - 1;
  const a = "IFCPROPERTYENUMERATEDVALUE('Tower',$,(IFCLABEL('A')),$)";
  if (r) eq("bewerking: enumeratiewaarde: één taak meer met IFCLABEL('A')", count(text(r.out), a), count(showcaseApp, a) + 1);
}
{
  const r = await roundTrip('bewerking: de speling van een taak', enc.encode(eigen), (d) => {
    const time = taskNamed(d, 'Set up site').time;
    time.totalFloat = 4.5;
    time.totalFloatMinutes = 2160;
  });
  if (r) ok('bewerking: speling: ExactFloat van #51 is [4.5,2160]', text(r.out).includes(`"TotalFloat":[4.5,2160]`));
}

// ── 5h. (b) per soort slot (fixronde 3 van #867, besluit 2) ──
// Per soort, vanuit een bron met de waarde die de lezer niet draagt: (i) zonder bewerking blijft de bronwaarde byte-gelijk
// staan; (ii) bewerkt de planner dat veld, dan geldt zijn waarde; (iii) bewerkt hij een ander veld van hetzelfde stuk, dan
// blijft de bronwaarde. "Het veld" is het slot zoals de writer het schrijft. Een mutatie die de soort uit `RESTORE_KINDS`
// haalt, maakt (i) en (iii) van die soort rood (PR-body).
const SET_UP = 'Set up site';
const renameTask = (from: string) => (d: Domain) => { taskNamed(d, from).name = 'Hernoemd'; };
const T55 = "#55=IFCTASKTIME('CPT soundings & soil investigation Time',.PREDICTED.,$,.WORKTIME.,'P0Y0M3D'";
const KINDS: readonly {
  kind: string; label: string; bytes: Uint8Array; keep: RegExp;
  field?: { label: string; edit: (d: Domain) => void | Promise<void>; want: RegExp };
  other: { label: string; edit: (d: Domain) => void; want: RegExp };
}[] = [
  {
    kind: 'enumeratie', label: 'IfcTaskTime.DurationType .NOTDEFINED.',
    bytes: enc.encode(replaceIn(eigen, TIME_50, TIME_50.replace('.WORKTIME.', '.NOTDEFINED.'))),
    keep: /IFCTASKTIME\('Set up site Time',\.PREDICTED\.,\$,\.NOTDEFINED\.,'P0Y0M2D'/,
    field: {
      label: 'DurationType', edit: (d) => { taskNamed(d, SET_UP).time.durationType = 'ELAPSEDTIME'; },
      want: /IFCTASKTIME\('Set up site Time',\.PREDICTED\.,\$,\.ELAPSEDTIME\.,/,
    },
    other: {
      label: 'de duur',
      edit: (d) => { const t = taskNamed(d, SET_UP).time; t.scheduleDuration += 1; if (t.durationMinutes !== undefined) t.durationMinutes += 480; },
      want: /IFCTASKTIME\('Set up site Time',\.PREDICTED\.,\$,\.NOTDEFINED\.,'P0Y0M3D'/,
    },
  },
  {
    // Een bestand met een uurkalender (de showcase), zodat de kalender gelijk blijft. `PT90M` leest de lezer goed (90
    // minuten); de writer schrijft `PT1H30M0S`, met andere onderdelen. (b) laat de bron staan zolang de planner de duur
    // niet wijzigt. (Tot fixronde 4 stond hier `P2DT12H`; in fixronde 4 en 5 weigerde dat, sinds fixronde 5b staat het in
    // `check-ifc-foreign-strikt.ts`.)
    kind: 'duur', label: 'IfcTaskTime.ScheduleDuration PT90M',
    bytes: enc.encode(replaceIn(showcaseApp, T55, T55.replace("'P0Y0M3D'", "'PT90M'"))),
    keep: /IFCTASKTIME\('CPT soundings & soil investigation Time',\.PREDICTED\.,\$,\.WORKTIME\.,'PT90M'/,
    field: {
      label: 'de duur',
      edit: (d) => { const t = taskNamed(d, 'CPT soundings & soil investigation').time; t.durationMinutes = 1440; t.scheduleDuration = 3; },
      want: /IFCTASKTIME\('CPT soundings & soil investigation Time',\.PREDICTED\.,\$,\.WORKTIME\.,'PT24H0M0S'/,
    },
    other: { label: 'de naam (Name van de taaktijd)', edit: renameTask('CPT soundings & soil investigation'), want: /IFCTASKTIME\('Hernoemd Time',\.PREDICTED\.,\$,\.WORKTIME\.,'PT90M'/ },
  },
  {
    kind: 'tekst', label: "IfcTask.Status 'ON HOLD'",
    bytes: enc.encode(replaceIn(eigen, TASK_51, TASK_51.replace("'2.1',$,$,$,", "'2.1',$,'ON HOLD',$,"))),
    keep: /#51=IFCTASK\([^;]*'2\.1',\$,'ON HOLD',/,
    field: {
      label: 'de status (een lopende taak op 100 %)',
      edit: (d) => { const t = taskNamed(d, SET_UP); t.status = 'STARTED'; t.time.completion = 1; delete t.time.actualFinish; },
      want: /#51=IFCTASK\([^;]*'2\.1',\$,'STARTED',/,
    },
    other: { label: 'de naam', edit: renameTask(SET_UP), want: /#51=IFCTASK\('[^']*',#\d+,'Hernoemd',[^;]*'2\.1',\$,'ON HOLD',/ },
  },
  {
    kind: 'getal', label: 'IfcTaskTime.Completion 0.00',
    bytes: enc.encode(eigen.replace(/^(#50=IFCTASKTIME\((?:[^,]*,){19})\$/m, '$10.00')),
    keep: /IFCTASKTIME\('Set up site Time'(?:,[^,;]*){18},0\.00\);/,
    field: { label: 'het percentage', edit: (d) => applyTaskProgress(d, taskNamed(d, SET_UP).id, [{ field: 'completion', value: 0.5 }]), want: /IFCTASKTIME\('Set up site Time'(?:,[^,;]*){18},0\.50?\);/ },
    other: { label: 'de naam (Name van de taaktijd)', edit: renameTask(SET_UP), want: /IFCTASKTIME\('Hernoemd Time'(?:,[^,;]*){18},0\.00\);/ },
  },
  {
    // Geen domeinveld schrijft een verwijzing die de lezer niet draagt; (ii) toetst 5g op de toets zelf.
    kind: 'verwijzing', label: 'de eenheid (Unit) van ExactFloat op taak #51',
    bytes: enc.encode(replaceIn(eigen, `IFCTEXT('{"TotalFloat":[3,1440],"FreeFloat":[3,1440]}'),$);\n#266=`, `IFCTEXT('{"TotalFloat":[3,1440],"FreeFloat":[3,1440]}'),#7);\n#266=`)),
    keep: /'ExactFloat',\$,IFCTEXT\('\{"TotalFloat":\[3,1440\],"FreeFloat":\[3,1440\]\}'\),#\d+\);/,
    other: {
      label: 'de speling (NominalValue van dezelfde property)',
      edit: (d) => { const t = taskNamed(d, SET_UP).time; t.totalFloat = 4.5; t.totalFloatMinutes = 2160; },
      want: /'ExactFloat',\$,IFCTEXT\('\{"TotalFloat":\[4\.5,2160\][^']*'\),#\d+\);/,
    },
  },
];
for (const k of KINDS) {
  const label = `(b) ${k.kind}: ${k.label}`;
  const plain = await roundTrip(`${label} (i) zonder bewerking`, k.bytes);
  if (plain) ok(`${label} (i): de bronwaarde staat er byte-gelijk (${k.keep})`, k.keep.test(text(plain.out)));
  if (k.field) {
    const mine = await roundTrip(`${label} (ii) ${k.field.label} bewerkt`, k.bytes, k.field.edit);
    if (mine) ok(`${label} (ii): de waarde van de planner (${k.field.want})`, k.field.want.test(text(mine.out)) && !k.keep.test(text(mine.out)));
  }
  const other = await roundTrip(`${label} (iii) ${k.other.label} bewerkt`, k.bytes, k.other.edit);
  if (other) ok(`${label} (iii): de bronwaarde blijft naast de bewerking (${k.other.want})`, k.other.want.test(text(other.out)));
}
// Een verwijzing die de writer in het slot zet en die niet van de bron komt: (b) zet dan niets terug (de structuur van de
// writer blijft), en de merge weigert. De projecteenheden van r4-k1 zonder de tweede eenheid (#8).
await expectRefusal('(b) verwijzing: de writer zet een eenheid in de projecteenheden die de bron daar niet had',
  enc.encode(replaceLine(r4, '#9=', '#9=IFCUNITASSIGNMENT((#7));')), 'niet-gedragen', undefined, /^IFCUNITASSIGNMENT #9, argument 0: \(#7\) → \(#\d+,#\d+\)/);
// lijst en json: de lezer draagt een deel van het veld. Zonder bewerking blijft de bron staan (5e); wijzigt de planner het
// veld, dan weigert de merge, want per lid of per sleutel samenvoegen is fase 2 (`jsonExtras`, `unusedKeys`).
{
  const vendor = showcaseWithWall('#1573=', "#1573=IFCPROPERTYENUMERATION('Tower',(IFCLABEL('A'),IFCLABEL('B'),IFCLABEL('C'),IFCLABEL('GEN'),IFCLABEL('VENDOR')),$);");
  await expectRefusal("(b) lijst: een waarde erbij in Tower naast IFCLABEL('VENDOR')", vendor, 'niet-gedragen', (d) => {
    const tower = d.activityCodeTypes!.find(t => t.name === 'Tower')!;
    tower.values.push({ ...structuredClone(tower.values[0]), id: 'acv-1b', code: 'D' });
  }, /^IFCPROPERTYENUMERATION #1573, argument 1 na de bewerking: /);
  const keepJson = enc.encode(replaceIn(eigen, `IFCTEXT('{"TotalFloat":[3,1440],"FreeFloat":[0,0]}'),$);\n#260=`, `IFCTEXT('{"TotalFloat":[3,1440,"BEWAAR-DIT"],"FreeFloat":[0,0]}'),$);\n#260=`));
  await expectRefusal('(b) json: de speling van een taak met "BEWAAR-DIT"', keepJson, 'niet-gedragen', (d) => {
    const t = taskNamed(d, 'Start of refurbishment').time;
    t.totalFloat = 4.5;
    t.totalFloatMinutes = 2160;
  }, /^IFCPROPERTYSINGLEVALUE #259, argument 2 na de bewerking: /);
  const renamed = await roundTrip('(b) json: een andere taak hernoemen naast "BEWAAR-DIT"', keepJson, renameTask(SET_UP));
  if (renamed) ok('(b) json: "BEWAAR-DIT" blijft naast een bewerking van een ander stuk', text(renamed.out).includes('"TotalFloat":[3,1440,"BEWAAR-DIT"]'));
}
// Een taak met Status 'STARTED' (de lezer leest dan "lopend op 100 %") die de planner afrondt zonder werkelijk einde.
// Tot fixronde 4 zette (b) 'STARTED' terug en weigerde de herleescontrole (de lezer zou de taak lopend laten). Sinds
// fixronde 5 (plek 6, besluit van Trias): de planner wijzigde de velden waaruit de writer de Status schrijft, dus vervalt
// de bronwaarde en geldt de Status van de writer. De herleescontrole zelf toetst `check-ifc-foreign-strikt.ts` (tijd ·
// ScheduleStart `$`).
{
  const started = enc.encode(replaceIn(eigen, TASK_51, TASK_51.replace("'2.1',$,$,$,", "'2.1',$,'STARTED',$,")));
  const r = await roundTrip("plek 6: Status 'STARTED' zonder bewerking", started);
  if (r) ok("plek 6: Status 'STARTED' blijft staan", lineOf(r.out, '51').includes("'2.1',$,'STARTED',"));
  let edited: Domain | undefined;
  const done = await roundTrip("plek 6: een taak met Status 'STARTED' afronden via de echte voortgangsinvoer", started, async (d) => {
    const t = taskNamed(d, SET_UP);
    await applyTaskProgress(d, t.id, [{ field: 'actualStart', value: t.time.scheduleStart }, { field: 'completion', value: 1 }]);
    edited = d;
  });
  if (done && edited) {
    const writer = writeIFC(edited).split('\n').map(l => parseOutLine(l.trim())).find(l => l?.type === 'IFCTASK' && l.args[2] === `'${SET_UP}'`);
    const out = parseOutLine(lineOf(done.out, '51'));
    ok(`plek 6: de Status is die van de writer (${out?.args[7]} = ${writer?.args[7]})`, writer !== undefined && out?.args[7] === writer.args[7] && out.args[7] !== "'STARTED'");
  }
}

// ── 5i. De GlobalId van een eigen hulpstuk (fixronde 3 van #867, besluit 1) ──
// De kale writer mag dit wijzigen als het stuk P is en geen stuk dat niet P is ernaar wijst (`ownAuxGuid`). De
// behoudstap geeft een eenduidig gekoppelde hulpregel daarna haar bron-GlobalId en bron-id terug. De
// twee gevallen waarin het niet mag, staan in sectie 5 (een vreemde relatie naar een eigen pset: C; een vreemd stuk dat
// naar de eigen IfcRelNests #58 wijst: P, maar met een inkomende verwijzing).
{
  const src = enc.encode(replaceLine(baseText, '#65=', "#65=IFCPROPERTYSET('0andereGuid00000000000',#6,'OPS_ProjectSettings',$,(#60,#61,#62,#63,#64));"));
  const r = await roundTrip('besluit 1: een eigen pset met een andere GlobalId', src);
  if (r) ok('E16: de gekoppelde pset houdt haar bron-GlobalId en bron-id', lineOf(r.out, '65').startsWith("#65=IFCPROPERTYSET('0andereGuid00000000000',"));
}

// ── 5f. De normalisaties (`lossCheck.ts`, kop): elk met de reden waarom de waarde gelijk blijft ──
// getal: elke STEP-lezer leest `8`, `8.` en `8.0E0` als hetzelfde getal; het type komt uit het schema of `IFCREAL(…)`.
eq('normalisatie getal', [sameNumber('8', '8.'), sameNumber('8.', '8.0'), sameNumber('1.E0', '1.'), sameNumber('0.1', '0.10'), sameNumber('8', '9'), sameNumber('8.', '$')],
  [true, true, true, true, false, false]);
ok("normalisatie getal: de bron heeft IFCREAL(8), de writer schrijft IFCREAL(8.), en de merge schrijft (sectie 2)", baseText.includes("'HoursPerDay',$,IFCREAL(8),$)"));
// duur: dezelfde onderdelen (jaren, maanden, weken, dagen, uren, minuten, seconden), een 0 telt als afwezig. Een dag is
// geen 24 uur (een werkdag) en wordt dus nooit gelijk aan uren.
eq('normalisatie duur', [sameDuration('PT12H', 'PT12H0M0S'), sameDuration('P0Y0M2D', 'P2D'), sameDuration('P2DT12H', 'PT12H0M0S'),
  sameDuration('P1D', 'PT24H'), sameDuration('P0.5D', 'P0,5D'), sameDuration('P2D', 'P3D')], [true, true, false, false, true, false]);
// Fixronde 4, BLOKKEERT 4 (plek 17 en 18): exact, zonder JavaScript-`Number` (dat rondt af op 53 bits). Het teken telt,
// ook bij nul; een exponent schuift de komma; cijfers voor- en achteraan die nul zijn, tellen niet.
eq('normalisatie getal, exact', [
  sameNumber('8.0000000000000001', '8.'), sameNumber('9007199254740993', '9007199254740992'), sameNumber('9007199254740993', '9007199254740993.'),
  sameNumber('-1.5', '-1.50'), sameNumber('-1.5', '1.5'), sameNumber('-0.', '0.'), sameNumber('0.', '0.0E5'), sameNumber('1E3', '1000.'),
  sameNumber('80.E-1', '8.'), sameNumber('0.001', '1.E-3'), sameNumber('007', '7.'), sameNumber('1.E400', '1.E400'), sameNumber('1.E400', '1.E401'),
], [false, false, true, true, false, false, true, true, true, true, true, true, false]);
eq('normalisatie duur, exact per onderdeel', [
  sameDuration('P0Y0M6.0000000000000001D', 'P0Y0M6D'), sameDuration('PT0.50H', 'PT0.5H'), sameDuration('PT1.5H', 'PT1,50H'), sameDuration('-P1D', 'P1D'),
], [false, true, true, false]);
// tekst: dezelfde tekens na het decoderen; `\X2\00E9\X0\` en een rauw UTF-8-teken leest elk programma als 'é'.
{
  const cafe = enc.encode(replaceIn(replaceIn(eigen, "'Set up site',$,$,'2.1'", "'Bouwplaats café',$,$,'2.1'"), "'Set up site Time'", "'Bouwplaats café Time'"));
  const r = await roundTrip('normalisatie tekst: een rauw UTF-8-teken in een taaknaam na bewerking', cafe, rewrite);
  if (r) ok('normalisatie tekst: de writer schrijft \\X2\\00E9\\X0\\', lineOf(r.out, '51').includes('caf\\X2\\00E9\\X0\\'));
}
// id: de vergelijking staat hernummeren toe; E16 behoudt het bron-id van een gekoppeld hulpstuk.
{
  const r = await roundTrip('normalisatie id', enc.encode(eigen));
  if (r) ok('E16: de taaktijd van #51 houdt bron-id #50 en de verwijzing gaat mee', lineOf(r.out, '50').startsWith('#50=IFCTASKTIME') && /#51=IFCTASK\([^;]*,#50,\.LOGISTIC\.\);/.test(text(r.out)));
}
// lay-out: een oud werkplan met 15 argumenten (de bron van sectie 2) staat in de uitvoer met 14; elke waarde op haar
// plek in het schema. Een IfcTask zonder WorkMethod (12 argumenten) idem.
ok('lay-out (geen normalisatie): het werkplan van de bron heeft 15 argumenten', (scanStep(enc.encode(baseText)).argTokens(scanStep(enc.encode(baseText)).chunkOf('53')) ?? []).length === 15);
await roundTrip('lay-out (geen normalisatie): een IfcTask met 12 argumenten', enc.encode(replaceIn(eigen, TASK_51, TASK_51.replace("'2.1',$,$,$,.F.", "'2.1',$,$,.F."))));
// Lay-out (smal, besluit 3): een argument zonder slot in de nieuwe lay-out mag alleen wegvallen als het `$` was. Dat is
// argument 11 van het oude werkplan (de `$` te veel vóór StartTime, `ifcWorkControlSlots.ts`). Een lege tekst of een
// waarde daar heeft in de nieuwe lay-out geen plek; (b) kan haar niet terugzetten zonder een lay-out die niet in het
// schema staat, dus de merge weigert en de bron blijft zoals ze is.
{
  const oldPlan = (v: string) => enc.encode(replaceLine(baseText, '#53=',
    `#53=IFCWORKPLAN('It4rJ35Fy5PBadA$Z1T90N',#6,'Review bronproject',$,$,$,'2026-08-26T20:21:10',$,$,$,$,${v},'2026-09-01T07:00:00','2026-09-02T07:00:00',.PLANNED.);`));
  await roundTrip('lay-out: het oude werkplan met `$` op argument 11', oldPlan('$'));
  await expectRefusal("lay-out: het oude werkplan met '' op argument 11", oldPlan("''"), 'niet-gedragen', undefined,
    /^IFCWORKPLAN #53, argument 11: '' → geen slot in de uitvoer/, /^IFCWORKPLAN #53\b/);
  await expectRefusal("lay-out: het oude werkplan met 'x' op argument 11", oldPlan("'x'"), 'niet-gedragen', undefined,
    /^IFCWORKPLAN #53, argument 11: 'x' → geen slot in de uitvoer/, /^IFCWORKPLAN #53\b/);
}
// Toevoeging (smal, besluit 3): een pset met eigen herkomst mag properties bijkrijgen (de vier projectvelden in
// eigen-plus-model, sectie 5c), maar de properties van de bron blijven in dezelfde volgorde, en een nieuwe property heeft
// een naam die de bron in die pset niet had (5g). Een pset zonder eigen herkomst krijgt er geen bij.
await expectRefusal('toevoeging: een pset met de properties in een andere volgorde', enc.encode(replaceIn(r4,
  "'OPS_Calendar',$,(#47,#48,#49,#50));", "'OPS_Calendar',$,(#50,#47,#48,#49));")), 'niet-gedragen', undefined,
  /^IFCPROPERTYSET #51, argument 4: \(#50,#47,#48,#49\) → /, /^IFCPROPERTYSET #51\b/);
await expectRefusal('toevoeging: een eigen pset met de owner history van Revit krijgt er geen properties bij', enc.encode(replaceLine(baseText, '#65=',
  "#65=IFCPROPERTYSET('e5a3ArlP$tNZvpDF1ZK5n5',#903,'OPS_ProjectSettings',$,(#60,#61,#62,#63,#64));")), 'niet-gedragen', undefined,
  /^IFCPROPERTYSET #65, argument 4: \(#60,#61,#62,#63,#64\) → /);
// Schrijfvelden (smal, besluit 3): de tijd van opslaan en de versie van de app, alleen in de eigen owner history van de
// writer (5g), zijn applicatie, en het eigen werkplan en live-schema; de CreationDate van een baselinekop blijft.
{
  const src = replaceIn(replaceIn(r4, '$,.NOCHANGE.,$,$,$,1787775670);', '$,.NOCHANGE.,$,$,$,1700000000);'), "IFCAPPLICATION(#4,'0.1',", "IFCAPPLICATION(#4,'0.0.9',");
  const r = await roundTrip('schrijfvelden: CreationDate van de eigen owner history en de versie van de app', enc.encode(src), rewrite);
  if (r) ok('schrijfvelden: de uitvoer heeft de tijd van opslaan en de versie van nu', !text(r.out).includes(',1700000000);') && !text(r.out).includes("'0.0.9'"));
  const taskHistory = '#9000=IFCOWNERHISTORY(#3,#5,$,.NOCHANGE.,$,$,$,1793000000);';
  const withHistory = withLines(eigen.replace(/^(#47=IFCTASK\('[^']+',)#6,/m, '$1#9000,'), [taskHistory]);
  const task = await roundTrip('schrijfvelden: eigen aanmaakdatum van een taak naast die van het werkplan', enc.encode(withHistory),
    d => { d.project.description = 'Alleen de omschrijving gewijzigd'; });
  if (task) ok('de taak houdt haar eigen aanmaakdatum',
    /^#47=IFCTASK\('[^']+',#9000,/m.test(text(task.out)) && text(task.out).includes(taskHistory));
  const ws = await roundTrip('schrijfvelden: CreationDate van het live-schema', enc.encode(eigen.replace(/^(#43=IFCWORKSCHEDULE\((?:[^,]*,){6})'[^']*'/m, "$1'2020-01-01T00:00:00'")), rewrite);
  if (ws) ok('schrijfvelden: het live-schema krijgt de tijd van opslaan', /^#43=IFCWORKSCHEDULE\((?:[^,]*,){6}'(?!2020-01-01T00:00:00')[^']*'/m.test(text(ws.out)));
  // 1145: deze gemaakte afwijking tussen de standaarddatum en de baselinegegevens leverde op main
  // twee dubbele GlobalIds op. De onafhankelijke uitvoercontrole moet die weigeren, zonder bytes.
  await expectRefusal('schrijfvelden: afwijkende CreationDate van een baselinekop (1145)',
    enc.encode(replaceIn(eigen, "'Baseline plan',$,$,$,'2026-10-26T11:31:06.855Z',", "'Baseline plan',$,$,$,'2020-01-01T00:00:00',")),
    'uitvoer-controle', undefined, /^nieuwe dubbele GlobalId '/);
}

// ── 5g. O1: na een bewerking mag de uitvoer alleen afwijken waar het domein veranderde ──
// Buiten het pad van `LiteralTimes` (het blok hieronder) vond de eigen zoektocht geen pad waarlangs een bewerking een
// veld van een ander object laat vallen (PR-body van #867). Daarom eerst `lossCheck` zelf, met een O1 waarin één veld anders is: op een taak die de planner niet bewerkte →
// `niet-gedragen` "na de bewerking"; op de taak die hij wel bewerkte, of op haar taaktijd → niets.
/** `lossCheck` op een bestand, met de uitvoer van de merge als O0 (die is gelijk aan de bron). */
async function lossSetup(bytes: Uint8Array) {
  // O0 voor deze eenheidstoets is een actuele writerlay-out. Stuk 1 normaliseert een
  // ongewijzigde oude bron niet meer: maak de baseline via een echte bewerking en opslag.
  const initial = await openForeign(bytes);
  const baseline = await rewrite(cloneDomain(initial));
  // Deze fixture toetst juist de importvlag: behoud haar als expliciete proefinvoer.
  if (initial.importPristine !== undefined) baseline.importPristine = initial.importPristine;
  bytes = await writeIfcMerge(baseline, initial.ifcSource!);
  const opened = await openForeign(bytes);
  const source = opened.ifcSource!;
  const index = scanStep(bytes);
  const cls = classify(index);
  const ids = mergeIdPlan(index, cls, source.stepIds, opened.calendar.id, bytes);
  let out: Uint8Array;
  try { out = await writeIfcMerge(cloneDomain(opened), source); } catch (e) {
    diffs.push(`lossSetup: de merge weigert (${e instanceof MergeNeedsPhase2Error ? e.cases.map(c => c.detail).slice(0, 2).join(' | ') : (e as Error).message})`);
    checks++;
    return undefined;
  }
  const outIndex = scanStep(out);
  const o0: OutLine[] = [];
  for (let i = 0; i < outIndex.count; i++) {
    if (!outIndex.isEntity(i)) continue;
    const line = parseOutLine(text(out.subarray(outIndex.entityStart(i), outIndex.end(i))).trim());
    if (line) o0.push(line);
  }
  /** De eigen owner history van de writer: die van de eerste taak. */
  const owner = Number(o0.find(l => l.type === 'IFCTASK')!.args[1].slice(1));
  const pristine = await pristineDomain(index, cls, source);
  const run = (lines0: OutLine[], lines1: OutLine[], edit: (d: Domain) => void, ownerOut: number | undefined = owner) => {
    const edited = cloneDomain(opened);
    edit(edited);
    // Zoals de merge: wat alleen het openen veranderde, in de vorm van de bron (`sourceForm.ts`, #886).
    const domain = sourceFormWhereUnchanged(edited, source.opened, pristine).input;
    const found: string[] = [];
    const { edits } = lossCheck({
      index, cls, fixed: new Set([...ids.bySource.keys(), ...ids.baselineHeads.values()]), bySource: ids.bySource, o0: lines0, o1: lines1,
      pristine, domain, opened: source.opened, plannerChanged: changedScopes(edited, source.opened ?? pristine).keys,
      assignmentOrigin: assignmentOrigin(index, ids.bySource, domain, source.opened), owner0: ownerOut, owner1: ownerOut,
    }, f => found.push(f.detail));
    return { found, edits };
  };
  const withArg = (lines: OutLine[], line: OutLine, k: number, v: string) => lines.map(l => (l === line ? { ...l, args: l.args.map((a, j) => (j === k ? v : a)) } : l));
  return { opened, o0, owner, run, withArg, lineFor: (pred: (l: OutLine) => boolean) => o0.find(pred)! };
}
// 1116: de uitzondering verklaart alleen de vervallen importvlag, nooit andere herkomstgegevens.
{
  const raw = withLines(text(read('tests/planning/fixtures/ifc-arity-oude-writer.ifc')), REVIT_WALL);
  for (const extraProperty of [false, true]) {
    const src = extraProperty ? withLines(raw.replace('(#412));', '(#412,#89999));'), [
      "#89999=IFCPROPERTYSINGLEVALUE('ExtraHerkomst',$,IFCLABEL('mspdi'),$);",
    ]) : raw;
    const setup = await lossSetup(latin1(src));
    if (!setup) continue;
    const { o0, run, withArg, lineFor } = setup;
    const flag = lineFor(l => l.type === 'IFCPROPERTYSINGLEVALUE' && l.args[0] === "'UnchangedSinceImport'");
    const set = lineFor(l => l.type === 'IFCPROPERTYSET' && l.args[2] === "'OPS_ImportProvenance'");
    const rel = lineFor(l => l.type === 'IFCRELDEFINESBYPROPERTIES' && l.args[5] === `#${set.id}`);
    const ids = new Set([flag.id, set.id, rel.id]);
    const removed = o0.filter(l => !ids.has(l.id));
    const unchanged = run(o0, removed, () => {}).found;
    ok(`1116 ${extraProperty}: zonder vlagwijziging blijft verlies geweigerd`, unchanged.some(f => f.includes('UnchangedSinceImport'))
      && unchanged.some(f => f.includes('OPS_ImportProvenance')));
    const edited = run(o0, removed, d => { delete d.importPristine; }).found;
    if (!extraProperty) eq('1116: alleen de vlag, lege pset en koppeling mogen vervallen', edited, []);
    else {
      ok('1116: verdwijnen van ExtraHerkomst blijft geweigerd', edited.some(f => f.includes('OPS_ImportProvenance')));
      const source = lineFor(l => l.type === 'IFCPROPERTYSINGLEVALUE' && l.args[0] === "'ExtraHerkomst'");
      const withoutFlag = withArg(o0.filter(l => l.id !== flag.id), set, 4, `(#${source.id})`);
      eq('1116: met ExtraHerkomst mag alleen de vlag uit de pset verdwijnen', run(o0, withoutFlag, d => { delete d.importPristine; }).found, []);
    }
  }
}

const setupEigen = await lossSetup(enc.encode(eigen));
if (setupEigen) {
  const { o0, run: runLoss, withArg: withArgIn, lineFor } = setupEigen;
  const task47 = lineFor(l => l.type === 'IFCTASK' && l.id === 47);
  const task51 = lineFor(l => l.type === 'IFCTASK' && l.id === 51);
  const time47 = lineFor(l => l.id === Number(task47.args[11].slice(1)));
  const time51 = lineFor(l => l.id === Number(task51.args[11].slice(1)));
  const withArg = (line: OutLine, k: number, v: string) => withArgIn(o0, line, k, v);
  const run = (o1: OutLine[], edit: (d: Domain) => void) => runLoss(o0, o1, edit).found;
  const rename47 = (d: Domain) => { d.tasks.find(t => t.name === task47.args[2].slice(1, -1))!.name = 'Hernoemd'; };
  eq('O1: zonder verschil geen melding', run(o0, rename47), []);
  eq('O1: een andere taak verliest LongDescription', run(withArg(task51, 3, "'Weg'"), rename47),
    [`IFCTASK #51, argument 3 na de bewerking: $ → 'Weg'`]);
  eq('O1: de taaktijd van een andere taak', run(withArg(time51, 1, '.MEASURED.'), rename47),
    ['IFCTASKTIME #50, argument 1 na de bewerking: .PREDICTED. → .MEASURED.']);
  // Per veld (fixronde 4, plek 3): hernoemen verklaart de naam van de taak en van haar taaktijd, niets anders.
  eq('O1: de naam van de bewerkte taak', run(withArg(task47, 2, "'Hernoemd'"), rename47), []);
  eq('O1: de naam van de taaktijd van de bewerkte taak', run(withArg(time47, 0, "'Hernoemd Time'"), rename47), []);
  eq('O1: een ander veld van de bewerkte taak (per veld)', run(withArg(task47, 3, "'Weg'"), rename47),
    [`IFCTASK #47, argument 3 na de bewerking: $ → 'Weg'`]);
  eq('O1: een constant slot van de taaktijd van de bewerkte taak', run(withArg(time47, 1, '.MEASURED.'), rename47),
    ['IFCTASKTIME #46, argument 1 na de bewerking: .PREDICTED. → .MEASURED.']);
  // Fixronde 4, plek 4: O1 toetst ook zonder bewerking (een veld dat `changedScopes` niet ziet).
  eq('O1: ook zonder bewerking', run(withArg(task51, 3, "'Weg'"), () => {}), [`IFCTASK #51, argument 3 na de bewerking: $ → 'Weg'`]);
  const finish51 = withArg(time51, 6, "'2099-01-01T07:00:00'");
  const finishFound = /^IFCTASKTIME #50, argument 6 na de bewerking: '\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d' → '2099-01-01T07:00:00'$/;
  const time51Task = (d: Domain) => d.tasks.find(t => t.name === task51.args[2].slice(1, -1))!;
  const byProject = run(finish51, (d) => { d.project.name = 'Andere naam'; });
  ok(`plek 1: de projectnaam verklaart geen andere eindtijd van een taak (${byProject.slice(0, 1).join('')})`, byProject.some(f => finishFound.test(f)));
  const bySlotless = run(finish51, (d) => { for (const t of d.tasks) (t.time as unknown as Record<string, unknown>).zonderBetekenis = 1; });
  ok(`plek 2: een deel van \`time\` zonder slot verklaart geen andere eindtijd (${bySlotless.slice(0, 1).join('')})`, bySlotless.some(f => finishFound.test(f)));
  const byFinish = run(finish51, (d) => { const t = time51Task(d); t.time.scheduleFinish = `${t.time.scheduleFinish}x`; });
  eq('plek 2, tegenproef: de eindtijd zelf gewijzigd verklaart het slot', byFinish.filter(f => /^IFCTASKTIME #50, argument 6 /.test(f)), []);
}
if (setupEigen) {
  // Besluit 3, schrijfvelden (smal): de CreationDate van een owner history is alleen een schrijfveld in de eigen owner
  // history van de writer. Wijst `owner0` ergens anders heen, dan zet (b) de bronwaarde terug.
  const { o0, owner, run, withArg } = setupEigen;
  const ownerLine = o0.find(l => l.id === owner)!;
  const later = withArg(o0, ownerLine, 7, '1');
  const restoresOwner = (r: { edits: readonly { id: number; arg: number }[] }) => r.edits.some(e => e.id === owner && e.arg === 7);
  eq('schrijfveld: de CreationDate van de eigen owner history (geen terugzetting, geen melding)', [restoresOwner(run(later, later, () => {})), run(later, later, () => {}).found], [false, []]);
  ok('schrijfveld: dezelfde regel als ze niet de eigen owner history is: (b) zet de bronwaarde terug', restoresOwner(run(later, later, () => {}, -1)));
}
{
  // Besluit 2, verwijzing (ii): geen domeinveld schrijft een verwijzing die de lezer niet draagt, dus toetst deze proef de
  // regel zelf. O0 heeft de eenheid van ExactFloat leeg (zoals de writer schrijft); staat er in O1 ook niets, dan zet (b)
  // de bronwaarde terug; staat er in O1 iets anders, dan weigert de merge (de writer schrijft daar altijd `$`, fixronde 5).
  const bytes = enc.encode(replaceIn(eigen, `IFCTEXT('{"TotalFloat":[3,1440],"FreeFloat":[3,1440]}'),$);\n#266=`, `IFCTEXT('{"TotalFloat":[3,1440],"FreeFloat":[3,1440]}'),#7);\n#266=`));
  const setup = await lossSetup(bytes);
  if (setup) {
  const { o0, run, withArg } = setup;
  const prop = o0.find(l => l.type === 'IFCPROPERTYSINGLEVALUE' && l.args[0] === "'ExactFloat'" && l.args[2].includes('"FreeFloat":[3,1440]'))!;
  const unit = prop.args[3];
  const plain = withArg(o0, prop, 3, '$');
  const rename51 = (d: Domain) => { taskNamed(d, SET_UP).name = 'Hernoemd'; };
  const back = run(plain, plain, rename51);
  eq('verwijzing (ii): zonder wijziging van het slot zet (b) de bron terug', [back.edits.filter(e => e.id === prop.id).map(e => [e.arg, e.token]), back.found], [[[3, unit]], []]);
  // De writer zet er in O1 een andere verwijzing: een nieuwe regel met dezelfde inhoud als de eenheid van de bron (een
  // andere regel van de bron zou de toets als kopie van #7 vergelijken, en dan weigert hij terecht).
  const next = Math.max(...plain.map(l => l.id)) + 1;
  const unitLine = o0.find(l => `#${l.id}` === unit) ?? parseOutLine(lineOf(bytes, unit.slice(1)))!;
  const o1 = [...withArg(plain, plain.find(l => l.id === prop.id)!, 3, `#${next}`), { ...unitLine, id: next }];
  // De planner wijzigde de speling van de taak (`task.time`, waaruit de writer `ExactFloat` schrijft: per veld). De writer
  // schrijft de eenheid van een property altijd als `$` (fixronde 5, `CONSTANT_SLOTS`): geen veld verklaart een andere
  // eenheid in O1, ook de speling niet. Dan zet (b) niets terug en weigert de merge.
  const float51 = (d: Domain) => { const t = taskNamed(d, SET_UP); t.time.totalFloat = (t.time.totalFloat ?? 0) + 1; };
  const mine = run(plain, o1, float51);
  eq('verwijzing (ii): een andere eenheid in O1 wordt niet teruggezet', mine.edits.filter(e => e.id === prop.id).length, 0);
  ok(`verwijzing (ii): een andere eenheid in O1 verklaart geen veld, ook de speling niet (${mine.found.slice(0, 1).join('')})`,
    mine.found.some(f => /^IFCPROPERTYSINGLEVALUE #265 \(ExactFloat\), argument 3 na de bewerking: #7 → #\d+$/.test(f)));
  // Hernoemen verklaart een andere eenheid in `ExactFloat` niet (fixronde 4, plek 3).
  const renamed = run(plain, o1, rename51).found;
  ok(`verwijzing (ii): hernoemen verklaart een andere eenheid niet (${renamed.slice(0, 1).join('')})`, renamed.some(f => /^IFCPROPERTYSINGLEVALUE #265 \(ExactFloat\), argument 3 na de bewerking: #7 → #\d+$/.test(f)));
  }
}
if (setupEigen) {
  // Besluit 3, toevoegingen (smal): een eigen pset mag er een property bij krijgen, maar niet met een naam die de bron in die
  // pset al had (dan is het een andere waarde, geen toevoeging).
  const { o0, run } = setupEigen;
  const prop = o0.find(l => l.type === 'IFCPROPERTYSINGLEVALUE' && l.args[0] === "'ExactFloat'" && l.args[2].includes('"FreeFloat":[0,0]}'))!;
  const pset = o0.find(l => l.type === 'IFCPROPERTYSET' && l.args[4] === `(#${prop.id})`)!;
  const next = Math.max(...o0.map(l => l.id)) + 1;
  const withMember = (name: string) => [
    ...o0.map(l => (l === pset ? { ...l, args: l.args.map((a, j) => (j === 4 ? `(#${prop.id},#${next})` : a)) } : l)),
    parseOutLine(`#${next}=IFCPROPERTYSINGLEVALUE('${name}',$,IFCTEXT('{}'),$);`)!,
  ];
  eq('toevoeging: een property met een nieuwe naam', run(withMember('NieuweSleutel'), withMember('NieuweSleutel'), () => {}).found, []);
  const same = run(withMember('ExactFloat'), withMember('ExactFloat'), () => {}).found;
  ok(`toevoeging: een property met een naam van de bron (${same.slice(0, 2).join(' | ')})`, same.some(f => /^IFCPROPERTYSET #260 \(OPS_Analysis\), argument 4: /.test(f)));
  // Plek 34 (fixronde 5, besluit van Trias): een nieuwe pset in de uitvoer mag alleen als het een van onze registerpsets
  // is. De toets loopt ook de regels van de uitvoer langs die geen bron hebben. De writer schrijft alleen registerpsets,
  // dus deze proef bouwt O1 zelf: een nieuwe pset op taak #51, met haar relatie.
  const withPset = (name: string) => {
    const owner = o0.find(l => l.type === 'IFCTASK' && l.id === 51)!.args[1];
    return [...o0, ...[
      `#${next}=IFCPROPERTYSINGLEVALUE('Sleutel',$,IFCTEXT('1'),$);`,
      `#${next + 1}=IFCPROPERTYSET('0nieuwePset00000000000',${owner},'${name}',$,(#${next}));`,
      `#${next + 2}=IFCRELDEFINESBYPROPERTIES('0nieuweRelatie00000000',${owner},$,$,(#51),#${next + 1});`,
    ].map(l => parseOutLine(l)!)];
  };
  const foreignPset = run(o0, withPset('Pset_VanEenAnder'), () => {}).found;
  ok(`plek 34: een nieuwe pset buiten het register weigert (${foreignPset.slice(0, 1).join('')})`,
    foreignPset.some(f => f === `de uitvoer na de bewerking heeft een nieuwe pset 'Pset_VanEenAnder' (#${next + 1}) op IFCTASK #51 die niet in ons register staat`));
  const ownPset = run(o0, withPset('OPS_Analysis'), () => {}).found;
  ok(`plek 34: een nieuwe registerpset heeft geen melding "nieuwe pset" (${ownPset.slice(0, 1).join('')})`, !ownPset.some(f => /nieuwe pset/.test(f)));
}
{
  const bytes = await settle(read('tests/fixtures/ifc-foreign/council/fix3-twee-data.ifc'));
  const opened = await openForeign(bytes);
  const edit = plannerEdits(opened, 40).find(e => e.label === 'task-mvp6ekzlhuk71306 wissen');
  ok('1026: de taak 1. Preparation bestaat', edit !== undefined && opened.tasks.some(t => t.id === 'task-mvp6ekzlhuk71306' && t.name === '1. Preparation'));
  const r = edit ? await roundTrip("1026: fix3, '1. Preparation' wissen", bytes, edit.apply) : undefined;
  ok("1026: fix3, '1. Preparation' wissen schrijft", r !== undefined);
  if (r) {
    // De merge geeft de eigen stukken een nieuw `#id`: de taaktijden per taak (GlobalId), de kalender zonder `#id`'s.
    const taskTimes = (b: Uint8Array) => {
      const index = scanStep(b);
      const out = new Map<string, string>();
      for (let i = 0; i < index.count; i++) {
        if (!index.isEntity(i) || index.type(i) !== 'IFCTASK') continue;
        const ref = (index.argTokens(i)?.[11] ?? '').trim();
        const t = ref.startsWith('#') ? index.chunkOf(ref.slice(1)) : -1;
        if (t >= 0) out.set(index.globalId(i), text(b.subarray(index.entityStart(t), index.end(t))).trim().replace(/^#\d+=/, ''));
      }
      return out;
    };
    const before = taskTimes(bytes);
    const after = taskTimes(r.out);
    const kept = [...before].filter(([id]) => after.has(id));
    eq('1026: 51 taaktijden blijven (57 min de fase en haar vijf kinderen)', [before.size, kept.length], [57, 51]);
    eq('1026: de taaktijden die blijven zijn byte-gelijk, op het #id na (eindtijd 16:00, niet 07:00)', kept.filter(([id, l]) => after.get(id) !== l).map(([id]) => id).slice(0, 3), []);
    const calendarTypes = ['IFCTIMEPERIOD', 'IFCRECURRENCEPATTERN', 'IFCWORKTIME'];
    const calendar = (b: Uint8Array) => {
      const index = scanStep(b);
      const lines: string[] = [];
      for (let i = 0; i < index.count; i++) {
        if (index.isEntity(i) && calendarTypes.includes(index.type(i))) lines.push(text(b.subarray(index.entityStart(i), index.end(i))).trim().replace(/#\d+/g, '#'));
      }
      return lines.join('\n');
    };
    ok('1026: de werkweek en de uitzonderingen zijn byte-gelijk, op de #ids na (IfcTimePeriod, IfcRecurrencePattern, IfcWorkTime)', calendar(r.out) === calendar(bytes));
    ok('1026: LiteralTimes staat er nog', text(r.out).includes("=IFCPROPERTYSINGLEVALUE('LiteralTimes',$,IFCBOOLEAN(.T.),$);"));
  }
}

// ── 6. De invarianten zelf ──
{
  const good = await openForeign(secondSchedule);
  const outcome = await tryMerge(cloneDomain(good), good.ifcSource!);
  if (!outcome.ok) diffs.push(`invariant: de bron schrijft niet (${outcome.error.cases.map(c => c.detail).slice(0, 3).join(' | ')})`);
  const out = outcome.ok ? outcome.bytes : secondSchedule;
  const s = text(out);
  const wall = lineOf(out, '904');
  const rel = lineOf(out, '905');
  const mutations: [string, string][] = [
    ['een vreemd stuk weglaten', s.replace(`${wall}\n`, '')],
    ['een vreemd stuk een ander #id geven', s.replace('#904=IFCWALL', '#9904=IFCWALL')],
    ['twee vreemde stukken verwisselen', s.replace(`${wall}\n${rel}`, `${rel}\n${wall}`)],
    ['een byte in een vreemd stuk wijzigen', s.replace("'Wand'", "'Wanf'")],
    ['een vreemd stuk verdubbelen', s.replace(`${wall}\n`, `${wall}\n${wall}\n`)],
  ];
  for (const [label, mutated] of mutations) {
    ok(`invariant: ${label} geeft een afwijking`, mutated !== s && mergeProblems(secondSchedule, latin1(mutated)).length > 0);
  }
  eq('invariant: de echte uitvoer is schoon', mergeProblems(secondSchedule, out), []);
}

// 1571: echte bytes → acties → voorbereiden → volledige bytes heropenen, met behoud van alle baselinerijen en typen.
const kaartBronnen = [
  ['eigen', read('tests/fixtures/ifc-foreign/eigen-plus-model.ifc')],
  ['kantoor', latin1(withLines(text(read('public/examples/03-kantoorgebouw-zuidas.ifc')), REVIT_WALL))],
  ['oud', read('tests/fixtures/ifc-foreign/oud-eigen-0.1-plus-model.ifc')],
] as const;
async function kaartRonde(label: string, bytes: Uint8Array, edit: (d: Domain) => Promise<Domain>) {
  const original = bytes.slice();
  const opened = await openForeign(bytes), input = await edit(cloneDomain(opened));
  try {
    const prepared = await prepareIfcWrite(input, opened.ifcSource!);
    const output = prepared.bytes, reread = await openForeign(output);
    eq(`${label}: vreemd deel bytegelijk`, mergeProblems(bytes, output), []);
    eq(`${label}: alle oude en nieuwe baselinerijen`, reread.baselines, input.baselines);
    ok(`${label}: bronbytes ongewijzigd`, sameBytes(bytes, original) && sameBytes(opened.ifcSource!.bytes, original));
    eq(`${label}: actieve baseline`, reread.activeBaselineId, input.activeBaselineId);
    eq(`${label}: vergelijkingsbaselines`, reread.comparedBaselineIds, input.comparedBaselineIds);
    eq(`${label}: codedefinities`, reread.activityCodeTypes, input.activityCodeTypes);
    eq(`${label}: codekoppelingen`, reread.tasks.map(t => [t.id, t.activityCodes]), input.tasks.map(t => [t.id, t.activityCodes]));
    eq(`${label}: taaktypedefinities`, reread.customTaskTypes, input.customTaskTypes);
    eq(`${label}: taaktypen`, reread.tasks.map(t => [t.id, t.customTaskTypeId]), input.tasks.map(t => [t.id, t.customTaskTypeId]));
    console.log(`BEWIJS ${label}: geschreven, volledig heropend, baselinerijen/typen en vreemd deel behouden`);
    return { opened, input, prepared, output };
  } catch (e) {
    if (!(e instanceof MergeNeedsPhase2Error)) throw e;
    ok(`${label}: schrijft, maar weigert ${e.cases.map(c => c.detail).join(' | ')}`, false);
    return undefined;
  }
}
for (const [name, raw] of kaartBronnen) {
  const saved = await savedSequenceStart(raw), opened = await openForeign(saved);
  for (const edit of fixedSequenceEdits(opened)) await kaartRonde(`${name}: ${edit.label}`, saved, d => applyEdit(edit, d));
}
const eigenKaart = kaartBronnen[0][1];
const taakBaseline = async (d: Domain) => applyEdit(fixedSequenceEdits(d)[0], d);
await kaartRonde('oorspronkelijke eigen bron: taak → baseline', eigenKaart, taakBaseline);
await kaartRonde('baselines wissen → taak → nieuwe baseline', eigenKaart, async d => taakBaseline(await storeEdit(d, s => {
  for (const b of s.baselines) s.deleteBaseline(b.id);
})));
const metTaak = await kaartRonde('taak tussentijds opslaan', eigenKaart, async d => applyEdit(basicEdits(d).find(e => e.kind === 'taak-erbij')!, d));
if (metTaak) await kaartRonde('heropenen → baseline', metTaak.output, d => storeEdit(d, s => { s.saveBaseline('Na tussentijdse opslag'); }));

// Uitvoermutaties: de echte O1 van een geslaagde voorbereiding, direct door dezelfde verliespoort als de merge.
// O0 is de opgeslagen actuele beginstand; de ongemuteerde O1 moet eerst zonder bevindingen slagen.
const regelsVan = (bytes: Uint8Array) => text(bytes).split('\n').map(parseOutLine).filter((l): l is OutLine => !!l);
const jsonVan = (line: OutLine): any => {
  const quoted = /^IFCTEXT\(('[\s\S]*')\)$/.exec(line.args[2])![1];
  return JSON.parse(decodeStepText(quoted.slice(1, -1).replace(/''/g, "'")));
};
const vervangJson = (lines: OutLine[], target: OutLine, value: unknown) => lines.map(l => l === target
  ? { ...l, args: l.args.map((a, k) => k === 2 ? `IFCTEXT(${ifcJson(value)})` : a) } : l);
const verliesProef = (bytes: Uint8Array, input: Domain, output: Uint8Array) => lossProbe(bytes, input, output);
const opgeslagenKaarten = await savedSequenceStart(eigenKaart);
for (const kind of ['TaskGuids', 'TaskTypes'] as const) {
  const opened = await openForeign(opgeslagenKaarten), source = opened.ifcSource!;
  const edit = fixedSequenceEdits(opened)[kind === 'TaskGuids' ? 0 : 2];
  const input = await applyEdit(edit, cloneDomain(opened));
  let prepared;
  try { prepared = await prepareIfcWrite(input, source); } catch (e) {
    if (!(e instanceof MergeNeedsPhase2Error)) throw e;
    ok(`${kind}: voorbereiding voor uitvoermutaties schrijft`, false); continue;
  }
  const { index, o0, o1, run } = await verliesProef(opgeslagenKaarten, input, prepared.bytes);
  eq(`${kind}: echte O1 slaagt door verliespoort`, run(o1), []);
  const target = o1.find(l => l.type === 'IFCPROPERTYSINGLEVALUE' && l.args[0] === `'${kind}'`)!;
  const original = jsonVan(target), oldLine = o0.find(l => l.type === target.type && l.args[0] === target.args[0])!;
  const oldMap = kind === 'TaskGuids' ? jsonVan(oldLine) : jsonVan(oldLine).taskTypeIds;
  const getMap = (v: any): Record<string, string> => kind === 'TaskGuids' ? v : v.taskTypeIds;
  const oldKey = Object.keys(oldMap)[0], newKey = Object.keys(getMap(original)).find(k => !Object.prototype.hasOwnProperty.call(oldMap, k))!;
  ok(`${kind}: echte O1 breidt de kaart uit`, !!newKey);
  const variants: [string, (v: any) => void][] = [
    ['oude koppeling weg', v => { delete getMap(v)[oldKey]; }],
    ['oude koppeling gewijzigd', v => { getMap(v)[oldKey] = 'verkeerde-waarde'; }],
    ['nieuwe koppeling weg', v => { delete getMap(v)[newKey]; }],
    ['nieuwe GUID verkeerd', v => {
      if (kind === 'TaskGuids') getMap(v)[newKey] = 'verkeerde-guid';
      else { getMap(v)['verkeerde-guid'] = getMap(v)[newKey]; delete getMap(v)[newKey]; }
    }],
    ['onverwachte nieuwe sleutel', v => { getMap(v)['onverwacht'] = getMap(v)[newKey]; }],
  ];
  if (kind === 'TaskTypes') variants.push(['definitie gewijzigd', v => { v.definitions[0].name = 'Ongevraagde naam'; }],
    ['nieuw type verkeerd', v => { getMap(v)[newKey] = 'onbekend-type'; }]);
  for (const [label, mutate] of variants) {
    const value = structuredClone(original); mutate(value);
    const found = run(vervangJson(o1, target, value));
    const refused = found.includes(index.chunkOf(String(oldLine.id)));
    ok(`${kind}: uitvoermutatie ${label} weigert op de kaart`, refused);
    console.log(`BEWIJS ${kind} uitvoermutatie ${label}: ${refused ? 'geweigerd' : 'FOUT'}`);
  }
  // Vier bronmutaties, zonder bewerking exact terug; bij groei getypeerd geweigerd.
  for (const mutation of ['extra-koppeling', 'ongeldige-json', 'verkeerde-jsonvorm', 'verkeerde-bestaande-guid']) {
    const value = jsonVan(oldLine), map = getMap(value);
    if (mutation === 'extra-koppeling') map['bewaar-onbekende-koppeling'] = Object.values(map)[0];
    if (mutation === 'verkeerde-bestaande-guid') map[oldKey] = kind === 'TaskGuids' ? Object.values(map)[1] : 'onbekend-type';
    const token = mutation === 'ongeldige-json' ? ifcStr('{') : ifcJson(mutation === 'verkeerde-jsonvorm' ? 'geen kaart' : value);
    const raw = text(opgeslagenKaarten), line = lineOf(opgeslagenKaarten, String(oldLine.id));
    const changed = { ...oldLine, args: oldLine.args.map((a, k) => k === 2 ? `IFCTEXT(${token})` : a) };
    const bytes = latin1(raw.replace(line, `#${changed.id}=${changed.type}(${changed.args.join(',')});`));
    const broken = await openForeign(bytes);
    const unchanged = await prepareIfcWrite(cloneDomain(broken), broken.ifcSource!);
    ok(`${kind}: bronmutatie ${mutation} zonder bewerking bytegelijk`, sameBytes(unchanged.bytes, bytes));
    const d = await applyEdit(fixedSequenceEdits(broken)[kind === 'TaskGuids' ? 0 : 2], cloneDomain(broken));
    let refused = false;
    try { await prepareIfcWrite(d, broken.ifcSource!); } catch (e) {
      if (!(e instanceof MergeNeedsPhase2Error)) throw e;
      refused = e.cases.some(c => c.sourceId === oldLine.id && c.kind === 'niet-gedragen');
    }
    ok(`${kind}: bronmutatie ${mutation} bij groei weigert op de kaart`, refused);
    console.log(`BEWIJS ${kind} bronmutatie ${mutation}: ${refused ? 'geweigerd' : 'FOUT'}`);
  }
}

// Afbakening: deze bestaande weigeringen blijven buiten de twee groeiende kaarten.
async function blijvendeWeigering(label: string, bytes: Uint8Array, edit: (d: Domain) => Promise<Domain>) {
  const opened = await openForeign(bytes), input = await edit(cloneDomain(opened));
  try {
    await prepareIfcWrite(input, opened.ifcSource!);
    ok(`${label}: blijft getypeerd weigeren`, false);
  } catch (e) {
    if (!(e instanceof MergeNeedsPhase2Error)) throw e;
    ok(`${label}: blijft getypeerd weigeren`, true);
    console.log(`BEWIJS blijvende weigering ${label}: ${e.cases.map(c => c.detail).join(' | ')}`);
  }
}
/**
 * Was een blijvende weigering; sinds PR 12b (de andere toets voor de eigen projectgroepen), PR 12c (de baselinekop beweegt
 * mee met zijn baseline) of PR 12d (de typenaam op de taak beweegt mee met een hernoemd type) schrijft de merge. Het vreemde deel blijft byte voor byte, en de codes, typen en baselines heropenen
 * zoals na een gewone opslag zonder vreemd deel (die laat bijvoorbeeld een ongebruikte taaktypedefinitie ook weg).
 */
async function opgelosteWeigering(label: string, bytes: Uint8Array, edit: (d: Domain) => Promise<Domain>) {
  const opened = await openForeign(bytes), input = await edit(cloneDomain(opened));
  try {
    const output = (await prepareIfcWrite(input, opened.ifcSource!)).bytes;
    const reread = await openForeign(output), plain = await reopenPlain(input);
    eq(`${label}: vreemd deel bytegelijk`, mergeProblems(bytes, output), []);
    const fields = (x: Domain) => [x.activityCodeTypes, x.customTaskTypes, x.baselines, x.activeBaselineId,
      x.tasks.map(t => [t.id, t.customTaskTypeId ?? null, t.activityCodes ?? null])];
    eq(`${label}: heropend zoals een gewone opslag`, fields(reread), fields(plain));
    console.log(`BEWIJS opgeloste weigering ${label}: geschreven, vreemd deel bytegelijk`);
  } catch (e) {
    if (!(e instanceof MergeNeedsPhase2Error)) throw e;
    ok(`${label}: schrijft sinds PR 12b/12c/12d, maar weigert ${e.cases.map(c => c.detail).join(' | ')}`, false);
  }
}
await opgelosteWeigering('1581 alle baselines wissen', eigenKaart, d => storeEdit(d, s => {
  for (const b of s.baselines) s.deleteBaseline(b.id);
}));
for (const action of ['type-verliezen', 'laatste-taak-wissen']) {
  await opgelosteWeigering(`1582 taaktype ${action}`, opgeslagenKaarten, d => storeEdit(d, s => {
    const t = s.tasks.find(t => t.customTaskTypeId === 'type-7c')!;
    if (action === 'laatste-taak-wissen') s.deleteTask(t.id);
    else s.updateTask(t.id, { taskType: 'CONSTRUCTION', customTaskTypeId: undefined });
  }));
}
for (const [name, raw] of kaartBronnen) {
  const saved = await savedCatalogStart(raw), edits = fixedCatalogEdits();
  const single = await savedCatalogStart(raw, false);
  for (const [i, edit] of edits.entries()) await kaartRonde(`7d ${name}: ${edit.label}`, i === 1 ? single : saved, d => applyEdit(edit, d));
  await kaartRonde(`7d ${name}: code + nieuw type + nieuwe taak + typewissel`, single, async d => {
    for (const edit of edits.slice(0, 2)) d = await applyEdit(edit, d);
    return storeEdit(d, s => {
      s.updateTask(s.tasks.find(t => t.customTaskTypeId === 'type-7d-a')!.id, { customTaskTypeId: 'type-7d-c' });
      const id = s.addTask({ name: 'Nieuwe taak 7d' }, { phaseAssignments: 'move', answered: true });
      if (!id) throw new Error('7d: geen nieuwe taak');
      s.updateTask(id, { taskType: 'USERDEFINED', customTaskTypeId: 'type-7d-c' });
    });
  });
  await kaartRonde(`7d ${name}: actieve baseline uitzetten`, saved, d => storeEdit(d, s => { s.setActiveBaseline(null); }));
  await kaartRonde(`7d ${name}: baseline erbij en bestaande actief`, saved, d => storeEdit(d, s => {
    const id = s.baselines[0].id; s.saveBaseline('Nieuw 7d'); s.setActiveBaseline(id);
  }));
  await kaartRonde(`7d ${name}: type verliezen met andere getypeerde taken`, saved, d => storeEdit(d, s => {
    s.updateTask(s.tasks.find(t => t.customTaskTypeId === 'type-7d-a')!.id, { taskType: 'CONSTRUCTION', customTaskTypeId: undefined });
  }));
  const second = await kaartRonde(`7d ${name}: tweede code opslaan`, saved, d => applyEdit(edits[0], d));
  if (second) await kaartRonde(`7d ${name}: heropenen en derde code`, second.output, d => storeEdit(d, s => {
    const id = s.addActivityCodeType('Code C 7d'); s.addActivityCodeValue(id, { code: 'C', description: 'Derde waarde' });
  }));
}

// 7d: een volledige gewijzigde waarde moet verklaard zijn; ook als de writer haar geheel op de bron laat staan.
const catalogusBron = await savedCatalogStart(eigenKaart);
for (const [i, property] of ['OPS_ActivityCodes', 'TaskTypes', 'TaskTypes', 'ActiveBaselineId'].entries()) {
  const bytes = i === 1 ? await savedCatalogStart(eigenKaart, false) : catalogusBron;
  const opened = await openForeign(bytes), input = await applyEdit(fixedCatalogEdits()[i], cloneDomain(opened));
  let prepared;
  try { prepared = await prepareIfcWrite(input, opened.ifcSource!); } catch (e) {
    if (!(e instanceof MergeNeedsPhase2Error)) throw e;
    ok(`7d ${i}: voorbereiding tegenproeven schrijft`, false); continue;
  }
  const { index, o0, o1, run } = await verliesProef(bytes, input, prepared.bytes);
  eq(`7d ${i}: echte uitvoer door verliespoort`, run(o1), []);
  const template = property === 'OPS_ActivityCodes';
  const target = o1.find(l => l.type === (template ? 'IFCPROPERTYSETTEMPLATE' : 'IFCPROPERTYSINGLEVALUE')
    && l.args[template ? 2 : 0] === `'${property}'`)!;
  const oldLine = o0.find(l => l.type === target.type && l.args[template ? 2 : 0] === `'${property}'`)!;
  const chunk = index.chunkOf(String(oldLine.id));
  const changeArg = (line: OutLine, arg: number, value: string) => o1.map(l => l === line ? { ...l, args: l.args.map((a, k) => k === arg ? value : a) } : l);
  const refuses = (label: string, lines: OutLine[], edited = input, lines0 = o0) => {
    const rejected = run(lines, edited, lines0).includes(chunk);
    ok(`7d ${i} ${property}: ${label} weigert`, rejected);
    console.log(`BEWIJS 7d ${i} ${label}: ${rejected ? 'geweigerd' : 'FOUT'}`);
  };
  const slot = template ? 6 : 2;
  // Gebruik de echte O0-tegenhangers voor bronverwijzingen; ids veranderen op de mergeroute.
  const unchanged = template ? `(${index.refsAt(chunk, 6).map(c => {
    const name = index.name(c); return '#' + o1.find(l => l.type === 'IFCSIMPLEPROPERTYTEMPLATE' && decodeStepText(l.args[2].slice(1, -1)) === name)!.id;
  }).join(',')})` : oldLine.args[2];
  refuses('verwachte wijziging ontbreekt', changeArg(target, slot, unchanged));
  if (template) {
    const refs = target.args[6].slice(1, -1).split(',');
    refuses('oude definitie weg', changeArg(target, 6, `(${refs.slice(1).join(',')})`));
    refuses('verwijzing naar andere template', changeArg(target, 6, `(${refs[0]},${refs[0]})`));
    refuses('extra definitie zonder handeling', changeArg(target, 6, `(${refs.join(',')},${refs[0]})`));
    const added = o1.find(l => `#${l.id}` === refs[1])!;
    refuses('nieuwe definitie verkeerde inhoud', changeArg(added, 2, "'Ongevraagde code'"));
    const oldTemplate = o1.find(l => `#${l.id}` === refs[0])!;
    refuses('oude definitie gewijzigd', changeArg(oldTemplate, 2, "'Verloren oude code'"));
    refuses('codedefinitie zonder plannerhandeling', o1, cloneDomain(opened));
  } else if (property === 'TaskTypes') {
    const original = jsonVan(target), before = jsonVan(oldLine);
    const changed = Object.keys(original.taskTypeIds).find(k => before.taskTypeIds[k] !== original.taskTypeIds[k])!;
    const other = Object.keys(before.taskTypeIds).find(k => k !== changed)!;
    const variants: [string, (v: any) => void][] = [
      ['oude definitie weg', v => { v.definitions.shift(); }],
      ['oude definitie gewijzigd', v => { v.definitions[0].name = 'Verloren naam'; }],
      ['extra definitie zonder handeling', v => { v.definitions.push({ id: 'ongevraagd', name: 'Ongevraagd' }); }],
      ['onaangeraakte koppeling gewijzigd', v => { v.taskTypeIds[other] = 'type-7d-b'; if (v.taskTypeIds[other] === before.taskTypeIds[other]) v.taskTypeIds[other] = 'type-7d-a'; }],
      ['gewijzigde koppeling verkeerde waarde', v => { v.taskTypeIds[changed] = 'type-7d-a'; }],
      ['koppeling naar onbekende definitie', v => { v.taskTypeIds[changed] = 'onbekend'; }],
    ];
    if (i === 1) variants.push(['nieuwe definitie verkeerde inhoud', v => { v.definitions[v.definitions.length - 1].name = 'Verkeerd'; }],
      ['nieuwe definitie ontbreekt', v => { v.definitions.pop(); }]);
    for (const [label, mutate] of variants) {
      const value = structuredClone(original); mutate(value); refuses(label, vervangJson(o1, target, value));
    }
    refuses('koppeling zonder plannerhandeling', o1, cloneDomain(opened));
    // De nieuwe verklaringen mogen de bestaande gedragen-bronvoorwaarde niet omzeilen.
    refuses('O0 draagt de bron niet', o1, input, vervangJson(o0, oldLine, { ...before, taskTypeIds: {} }));
  } else {
    for (const id of ['onbekend', opened.activeBaselineId!]) refuses(`actief wijst naar ${id}`, changeArg(target, 2, `IFCTEXT(${ifcStr(id)})`));
    refuses('actieve baseline zonder handeling', o1, cloneDomain(opened));
    const other = input.baselines!.find(b => b.id !== input.activeBaselineId)!.id;
    refuses('bestaande baseline anders dan domein', changeArg(target, 2, `IFCTEXT(${ifcStr(other)})`));
    refuses('O0 draagt actieve baseline niet', o1, input, o0.map(l => l === oldLine ? { ...l, args: l.args.map((a, k) => k === 2 ? "IFCTEXT('onbekend')" : a) } : l));
  }
}
// De grenzen van 7d met echte acties: sinds PR 12b schrijft de merge ze (geen extra verklaringen in de verliescontrole).
for (const [label, edit] of [
  ['codedefinitie hernoemen', (s: Parameters<Parameters<typeof storeEdit>[1]>[0]) => s.renameActivityCodeType(s.activityCodeTypes[0].id, 'Andere codenaam')],
  ['laatste codedefinitie wissen', (s: Parameters<Parameters<typeof storeEdit>[1]>[0]) => s.removeActivityCodeType(s.activityCodeTypes[0].id)],
] as const) await opgelosteWeigering(`7d grens ${label}`, catalogusBron, d => storeEdit(d, edit));
await kaartRonde('7d waarde bij bestaande codedefinitie', catalogusBron, d => storeEdit(d, s => {
  s.addActivityCodeValue(s.activityCodeTypes[0].id, { code: 'EXTRA', description: 'Extra' });
}));
await kaartRonde('7d actieve baseline uitzetten', catalogusBron, d => storeEdit(d, s => { s.setActiveBaseline(null); }));

const tweeCodes = await kaartRonde('7d grenzen: tweede code voorbereiden', catalogusBron, d => applyEdit(fixedCatalogEdits()[0], d));
if (tweeCodes) {
  await opgelosteWeigering('1585 code hernoemen met andere definitie over', tweeCodes.output, d => storeEdit(d, s => {
    s.renameActivityCodeType(s.activityCodeTypes[0].id, 'Hernoemde code');
  }));
  await opgelosteWeigering('1585 code wissen met andere definitie over', tweeCodes.output, d => storeEdit(d, s => {
    s.removeActivityCodeType(s.activityCodeTypes[0].id);
  }));
}
await opgelosteWeigering('1586 laatste gebruik van een definitie weg terwijl ander type blijft', catalogusBron, d => storeEdit(d, s => {
  for (const t of s.tasks.filter(t => t.customTaskTypeId === 'type-7d-a')) s.updateTask(t.id, { customTaskTypeId: 'type-7d-b' });
}));
// De projectkopie van een taaktype hernoemen kan sinds #804 keuze 7 via de store-actie `renameProjectTaskType` (de vraag in
// Werksoorten beheren); deze proef meet de writergrens op domeininvoer, met hetzelfde resultaat. Sinds PR 12d schrijft het (E2).
await opgelosteWeigering('1586 taaktypedefinitie hernoemen (alleen domeininvoer)', catalogusBron, async d => {
  d.customTaskTypes![0].name = 'Hernoemd projecttype'; return d;
});
// Uitzetten mag geen andere property uit de baseline-pset laten verdwijnen.
{
  const opened = await openForeign(catalogusBron), input = await storeEdit(cloneDomain(opened), s => { s.setActiveBaseline(null); });
  const prepared = await prepareIfcWrite(input, opened.ifcSource!);
  const { index, o0, o1, run } = await verliesProef(catalogusBron, input, prepared.bytes);
  const set = o1.find(l => l.type === 'IFCPROPERTYSET' && l.args[2] === "'OPS_Baselines'")!;
  const oldSet = o0.find(l => l.type === set.type && l.args[2] === set.args[2])!;
  const broken = o1.map(l => l === set ? { ...l, args: l.args.map((a, k) => k === 4 ? `(${a.slice(1, -1).split(',').slice(1).join(',')})` : a) } : l);
  ok('7d actieve baseline uitzetten: rest van de pset blijft bewaakt', run(broken).includes(index.chunkOf(String(oldSet.id))));
}

// De nacontrole geldt alleen voor verwachte wijzigingen; onbekende broninhoud blijft bij ander werk via (b) staan.
{
  const original = regelsVan(catalogusBron).find(l => l.type === 'IFCPROPERTYSINGLEVALUE' && l.args[0] === "'TaskTypes'")!;
  const value = jsonVan(original); value.definitions[0].onbekend = 'bewaar-mij';
  const changed = vervangJson([original], original, value)[0];
  const bytes = latin1(text(catalogusBron).replace(lineOf(catalogusBron, String(original.id)), `#${changed.id}=${changed.type}(${changed.args.join(',')});`));
  const written = await kaartRonde('7d onbekend definitieveld bij alleen projectbeschrijving', bytes, d => storeEdit(d, s => {
    s.setProject({ description: 'Alleen de projectbeschrijving is gewijzigd' });
  }));
  if (written) {
    const after = regelsVan(written.output).find(l => l.type === original.type && l.args[0] === original.args[0])!;
    eq('7d onbekend definitieveld letterlijk behouden', jsonVan(after).definitions[0].onbekend, 'bewaar-mij');
  }
  await blijvendeWeigering('7d onbekend definitieveld bij typegroei', bytes, d => applyEdit(fixedCatalogEdits()[1], d));
  const unused = jsonVan(original); unused.definitions.push({ id: 'ongebruikt', name: 'Ongebruikt bron-type' });
  const unusedLine = vervangJson([original], original, unused)[0];
  const unusedBytes = latin1(text(catalogusBron).replace(lineOf(catalogusBron, String(original.id)), `#${unusedLine.id}=${unusedLine.type}(${unusedLine.args.join(',')});`));
  await blijvendeWeigering('1588 ongebruikte brondefinitie bij alleen projectbeschrijving', unusedBytes, d => storeEdit(d, s => {
    s.setProject({ description: 'Alleen de projectbeschrijving is gewijzigd' });
  }));
}

{
  const rename = (d: Domain) => { d.project.name = 'Eigen projectnaam'; };
  const atEnd = (t: string, lines: readonly string[]) => t.replace(/ENDSEC;\s*END-ISO-10303-21;\s*$/, `${lines.join('\n')}\nENDSEC;\nEND-ISO-10303-21;\n`);
  const council = text(read('tests/fixtures/ifc-foreign/council/r8sol-zonder-lege-notitie-pset.ifc'));
  const ownRel = "#560=IFCRELDEFINESBYPROPERTIES('0g$VWXuTfHyRWZTqguuCOL',#6,$,$,(#13),#559);";
  const sharedRel = "#560=IFCRELDEFINESBYPROPERTIES('0g$VWXuTfHyRWZTqguuCOL',#6,$,$,(#13,#52),#559);";
  const shapes: [string, string, readonly string[]][] = [
    ['OPS_ProjectSettings aan een taak', council, [
      "#90001=IFCPROPERTYSINGLEVALUE('ProjectName',$,IFCLABEL('Taaknaam'),$);",
      "#90002=IFCPROPERTYSET('0Taak0naam0000000000000',#6,'OPS_ProjectSettings',$,(#90001));",
      "#90003=IFCRELDEFINESBYPROPERTIES('0Taak0rel00000000000000',#6,$,$,(#52),#90002);"]],
    ['eigen OPS_ProjectSettings ook aan een taak', council, ["#90003=IFCRELDEFINESBYPROPERTIES('0Ook0taak0rel00000000000',#6,$,$,(#52),#559);"]],
    ['eigen OPS_Project ook aan een taak', council, ["#90003=IFCRELDEFINESBYPROPERTIES('0Ook0taak0rel00000000000',#6,$,$,(#52),#15);"]],
    ['nieuwe relatie project en taak naar OPS_ProjectSettings', council, [
      "#90001=IFCPROPERTYSINGLEVALUE('ProjectName',$,IFCLABEL('Gedeeld'),$);",
      "#90002=IFCPROPERTYSET('0Gedeeld0instel000000000',#6,'OPS_ProjectSettings',$,(#90001));",
      "#90003=IFCRELDEFINESBYPROPERTIES('0Gedeeld0rel000000000000',#6,$,$,(#13,#52),#90002);"]],
    ['eigen relatie project en taak', council.replace(ownRel, sharedRel), [sharedRel]],
    ['tweede OPS_Project aan het project', council, [
      "#90001=IFCPROPERTYSINGLEVALUE('TimeModel',$,IFCLABEL('MINUTES-1'),$);",
      "#90002=IFCPROPERTYSET('0Tweede0project000000000',#6,'OPS_Project',$,(#90001));",
      "#90003=IFCRELDEFINESBYPROPERTIES('0Tweede0rel0000000000000',#6,$,$,(#13),#90002);"]],
    ['tweede OPS_ProjectSettings aan het project', council, [
      "#90001=IFCPROPERTYSINGLEVALUE('ProjectName',$,IFCLABEL('Tweede naam'),$);",
      "#90002=IFCPROPERTYSET('0Tweede0instel0000000000',#6,'OPS_ProjectSettings',$,(#90001));",
      "#90003=IFCRELDEFINESBYPROPERTIES('0Tweede0rel0000000000000',#6,$,$,(#13),#90002);"]],
    ['OPS_Baselines aan een taak', eigen, [
      "#90001=IFCPROPERTYSINGLEVALUE('ActiveBaselineId',$,IFCTEXT('vreemd'),$);",
      "#90002=IFCPROPERTYSET('0Taak0baselines000000000',#6,'OPS_Baselines',$,(#90001));",
      "#90003=IFCRELDEFINESBYPROPERTIES('0Taak0baselinesrel000000',#6,$,$,(#47),#90002);"]],
    ['eigen OPS_Baselines ook aan een taak', eigen, ["#90003=IFCRELDEFINESBYPROPERTIES('0Ook0taak0baselines00000',#6,$,$,(#47),#322);"]],
    ['tweede OPS_Baselines aan het schema', eigen, [
      "#90001=IFCPROPERTYSINGLEVALUE('ActiveBaselineId',$,IFCTEXT('vreemd'),$);",
      "#90002=IFCPROPERTYSET('0Tweede0baselines0000000',#6,'OPS_Baselines',$,(#90001));",
      "#90003=IFCRELDEFINESBYPROPERTIES('0Tweede0baselinesrel0000',#6,$,$,(#43),#90002);"]],
  ];
  for (const [label, base, kept] of shapes) {
    const src = enc.encode(kept[0] === sharedRel ? base : atEnd(base, kept));
    const r = await roundTrip(`anders gerelateerde registerpset: ${label}`, src, rename);
    if (!r) continue;
    const out = text(r.out).split('\n');
    eq(`anders gerelateerde registerpset: ${label}: elke regel van een ander precies één keer`, kept.filter(l => out.filter(x => x === l).length !== 1), []);
    eq(`anders gerelateerde registerpset: ${label}: heropend met de nieuwe naam`, r.reread.project.name, 'Eigen projectnaam');
    eq(`anders gerelateerde registerpset: ${label}: de baselines van de lezer`, [r.reread.activeBaselineId, r.reread.baselines?.length], [r.opened.activeBaselineId, r.opened.baselines?.length]);
  }
}

if (diffs.length > 0) {
  console.log(`XX  ifc-foreign-preserve: ${diffs.length} afwijking(en) van ${checks}`);
  for (const d of diffs.slice(0, 60)) console.log(`   - ${d}`);
  process.exit(1);
}
console.log(`OK  ifc-foreign-preserve: alle checks groen (${checks}; corpus: ${written} keer geschreven, waarvan ${ownWritten} eigen `
  + `bestanden zonder wijziging, en ${refused} keer getypeerd geweigerd; ${edited} bewerkingen van 1b met het vreemde deel byte-gelijk)`);
checkVoltooid();
process.exit(0);
