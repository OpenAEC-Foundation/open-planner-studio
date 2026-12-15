import { matchesRefusal, refusalSignature, tallyGroup, TALLY_GROUPS, type ExpectedRefusal } from './ifcMergeTellingKern';
import { readbackDifference } from './ifcReadbackEquality';
// #804 fase 1b, bijsturing 1 punt 2: hoe vaak ziet de planner `merge-needs-phase2`?
//
// Per corpusbestand met een vreemd deel (`tests/fixtures/ifc-foreign/`, ook `council/`, en de oude eigen bestanden in
// `tests/planning/fixtures/oude-tags/`) de gewone bewerkingen van
// `plannerEdits` (`ifcMergeKern.ts`): niets; een taak onder een andere ouder, een niveau hoger, de volgorde van kinderen;
// een relatie erbij; een taak wissen. Per taak of per paar; boven `MAX_PER_SOORT` een vaste steekproef.
//
// Per poging: niet van toepassing, onverwacht door de app geweigerd (rood), of na een echte wijziging:
//   - gelukt: de merge schrijft, de invarianten kloppen (`mergeProblems`), geen object krijgt een tweede `Decomposes`,
//     `Nests` of `HasContext`, en de herlezing geeft dezelfde planning als dezelfde bewerking zonder vreemd deel (`canon`);
//   - merge-needs-phase2: de getypeerde weigering, met de gevallen;
//   - anders: een andere fout, een gebroken invariant of een andere planning na herlezen.
// App-weigeringen en niet-toepasselijke pogingen gaan niet naar de merge en tellen afzonderlijk.
// De check is rood bij onverwachte app-weigeringen en elke "anders": een geldige setter mag geen no-op worden. Ook rood:
// een fout bij openen, behalve de verwachte weigering in `REFUSED_AT_OPEN` (met haar reden).
// Daarna (fixronde 2 van #867, bijsturing punt 2): hoeveel eigen bestanden (zonder vreemde herkomst) al zonder bewerking
// `niet-gedragen` krijgen, het totaal van die meldingen, en de velden (entiteit + slot, bij een pset of property de naam)
// die het vaakst de oorzaak zijn. Sinds fixronde 3 (de bronwaarden van (b)) schrijft bijna elk eigen bestand zonder
// bewerking; de telling splitst de bewerkingen daarom in drie groepen: eigen bestanden die zonder bewerking schrijven,
// eigen bestanden die al zonder bewerking weigeren, en planningen van een ander programma (`vreemde-herkomst`), met de
// velden achter `niet-gedragen` na een bewerking.
// Fixronde 7 van #867 (bevinding 5 van review ronde 6): elk bestand uit `oude-tags/` en de oude writer van H7
// (`h7-tijden-oude-writer.ifc`) doet mee, met een wand van Revit erbij als het zelf geen vreemd deel heeft. Daarbij de
// varianten met een halve dag, dagen met 17 cijfers, een urentaak en `7.5:00:00` (in h7). Besluit van Trias: een eigen
// OPS-bestand weigert nooit zonder bewerking. De check is rood als een eigen bestand zonder bewerking weigert, behalve de
// bestanden in `OWN_MAY_REFUSE`, met hun reden. Per eigen bestand drukt hij de uitkomst af.
// Vervolg-PR van #867 (#886): elk bestand opent via de route van de app (`openForeign`: de store met de flag,
// `openOpenedFile`, dan `buildWriteIFCInput` plus `ifcSource`), en ook de vergelijking zonder vreemd deel gaat via die
// route. Per eigen bestand staat de uitkomst zonder bewerking naast die van de oude testroute (de lezer direct,
// `openForeignRaw`). Met `OPS_TELLING_OUDE_ROUTE=1` draait de telling elke bewerking ook op de oude route en drukt per
// bestand beide af (alleen voor een meting; de CI draait alleen "niets" op de oude route).
// Ook de voorbeelden (`public/examples/`) en de andere bestanden in `tests/planning/fixtures/`, met een wand, en per bestand
// ook de gewone bewerkingen van `ordinaryEdits` (taak erbij, hernoemen, duur, toewijzing, voortgang, doorrekenen met F5);
// bij de voorbeelden en fixtures een kleinere steekproef per soort (`MAX_PER_SOORT_EXTRA`). De herlezing via de app moet de
// planning geven die de planner zag (`shownAfterOpen`), of wat een gewone opslag en heropenen geeft (`reopenPlain`).
// Exit 0 = geen "anders" en elk eigen bestand schrijft zonder bewerking.
import { readdirSync, readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { installDeterminism } from './ifcPariteitKern';
import {
  fixedCatalogEdits, savedCatalogStart, fixedSequenceEdits, savedSequenceStart, type Edit, applyEdit, EditNotAppliedError, canon, cloneDomain, doubleMemberships, mergeProblems, openForeign, openForeignRaw, ordinaryEdits, plannerEdits, reopenPlain,
  shownAfterOpen, tryMerge, type Domain, type EditKind, type Opened,
} from './ifcMergeKern';
import { readIFC } from '@/services/ifc/ifcReader';
import { writeIFC } from '@/services/ifc/ifcWriter';
import { IfcParseError, type IfcParseErrorReason } from '@/services/ifc/ifcErrors';
import type { StepIndex } from '@/services/ifc/foreign/stepScanner';
import { scanForeignStep } from '@/services/ifc/foreign/oldOwnHeader';
import { classify } from '@/services/ifc/foreign/classify';
import type { MergePhase2Case } from '@/services/ifc/foreign/mergeWriter';
import { checkVoltooid } from './checkKit';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..', '..');
const reseed = installDeterminism();
const FOREIGN = join(ROOT, 'tests/fixtures/ifc-foreign');
const MAX_PER_SOORT = 40;
const MAX_PER_SOORT_EXTRA = 5;

// Ook de oude eigen bestanden (fixronde 1 van #867): een bestand van v2026.7.2 heeft een los project (V) en gaat sinds
// het vervallen van de kortsluiting door de gewone merge. Paden vanaf `FOREIGN`.
const PLANNING_FIXTURES = '../../planning/fixtures';
const OLD_OWN = `${PLANNING_FIXTURES}/oude-tags`;
const H7 = `${PLANNING_FIXTURES}/h7-tijden-oude-writer.ifc`;
const EXAMPLES = '../../../public/examples';
const files = [
  ...readdirSync(FOREIGN).filter(f => f.endsWith('.ifc')),
  ...readdirSync(join(FOREIGN, 'council')).filter(f => f.endsWith('.ifc')).map(f => `council/${f}`),
  ...readdirSync(join(FOREIGN, OLD_OWN)).filter(f => f.endsWith('.ifc')).map(f => `${OLD_OWN}/${f}`),
  ...readdirSync(join(FOREIGN, PLANNING_FIXTURES)).filter(f => f.endsWith('.ifc')).map(f => `${PLANNING_FIXTURES}/${f}`),
  ...readdirSync(join(FOREIGN, EXAMPLES)).filter(f => f.endsWith('.ifc')).map(f => `${EXAMPLES}/${f}`),
].sort();
/** Een eigen bestand buiten het corpus: zonder vreemd deel krijgt het een wand. */
const ownPath = (file: string) => file.startsWith(`${PLANNING_FIXTURES}/`) || file.startsWith(`${EXAMPLES}/`);
/** De naam in de tabellen. */
const shownName = (file: string) => file.startsWith(`${OLD_OWN}/`) ? `oude-tags${file.slice(OLD_OWN.length)}`
  : file === H7 ? 'h7-tijden-oude-writer.ifc'
    : file.startsWith(`${PLANNING_FIXTURES}/`) ? `fixtures${file.slice(PLANNING_FIXTURES.length)}`
      : file.startsWith(`${EXAMPLES}/`) ? `voorbeelden${file.slice(EXAMPLES.length)}` : file;
/** Per getoonde naam: de bytes zoals gemerged (met de wand als die erbij kwam). */
const bytesOf = new Map<string, Uint8Array>();
/** Een wand van Revit met een eigen owner history: het vreemde deel bij een oud eigen bestand zonder model. */
const REVIT_WALL = [
  "#90001=IFCORGANIZATION($,'Arch',$,$,$);", "#90002=IFCAPPLICATION(#90001,'1','Revit','RVT');",
  "#90003=IFCPERSON($,'Ontwerper',$,$,$,$,$,$);", '#90004=IFCPERSONANDORGANIZATION(#90003,#90001,$);',
  '#90005=IFCOWNERHISTORY(#90004,#90002,$,.ADDED.,$,$,$,1);', "#90006=IFCWALL('2O2Fr$t4X7Zf8NOew3FLOX',#90005,'Wand',$,$,$,$,$,$);",
];
const withWall = (bytes: Uint8Array): Uint8Array => {
  let src = '';
  for (let i = 0; i < bytes.length; i += 8192) src += String.fromCharCode(...bytes.subarray(i, i + 8192));
  const at = src.lastIndexOf('ENDSEC;');
  return Uint8Array.from(`${src.slice(0, at)}${REVIT_WALL.map(l => `${l}\n`).join('')}${src.slice(at)}`, c => c.charCodeAt(0));
};
/** Stuk 1: iedere ongewijzigde geopende bron blijft bytegelijk. Geen uitzonderingen meer voor
 * oude minuutfracties, lege notities, een herschreven archief/lay-out of het herstelkenmerk.
 * Dezelfde bronbeperkingen blijven bij daadwerkelijke bewerkingen getypeerd bewaakt. */
const OWN_MAY_REFUSE: Readonly<Record<string, ExpectedRefusal>> = {};
/** Zonder bewerking, per eigen bestand: de uitkomst (`schrijft` of `weigert (gevallen)`). */
const ownOutcome = new Map<string, string>();
const ownCases = new Map<string, readonly MergePhase2Case[]>();
/** Zonder bewerking, per bestand: de uitkomst op de oude testroute (de lezer direct). */
const rawOutcome = new Map<string, string>();
const FULL_RAW = process.env.OPS_TELLING_OUDE_ROUTE === '1';
const EVERY_EDIT = process.env.OPS_TELLING_VOLLEDIG === '1';
let filesWithForeignPart = 0;
/** Met `OPS_TELLING_OUDE_ROUTE=1`: per bestand de telling op de oude route. */
const rawTally = new Map<string, Map<EditKind, Tally>>();
const rawOthers: string[] = [];
/** Een route: hoe het bestand opent, en of de herlezing de planning van de bewerking geeft. */
interface Route { open(bytes: Uint8Array): Promise<Opened>; same(reread: Opened, d: Domain): Promise<boolean> }
const APP: Route = {
  open: (b) => openForeign(b),
  same: async (reread, d) => {
    const got = canon(reread, reseed);
    return got === canon(await shownAfterOpen(d), reseed) || got === canon(await reopenPlain(d), reseed);
  },
};
const RAW: Route = { open: (b) => openForeignRaw(b), same: async (reread, d) => canon(reread, reseed) === canon(readIFC(writeIFC(d)), reseed) };

interface Tally { n: number; ok: number; appRejected: number; notApplicable: number; refused: Map<string, number>; other: Map<string, number> }
const emptyTally = (): Tally => ({ n: 0, ok: 0, appRejected: 0, notApplicable: 0, refused: new Map(), other: new Map() });
const tally = new Map<string, Map<EditKind, Tally>>();
const others: string[] = [];
const bump = (m: Map<string, number>, k: string) => m.set(k, (m.get(k) ?? 0) + 1);
// `installDeterminism` zet de klok vast; de looptijd komt daarom uit `performance.now`.
const started = performance.now();
let merges = 0;

/** Bestanden die al bij openen geweigerd worden, met de reden (VERVOLG van Terra, fixronde 1 van #867): IFC2X3 valt
 *  buiten de bytes-route, en de huidige route weigert een model (knownbug 110). Elke andere fout bij openen is rood. */
const REFUSED_AT_OPEN: Readonly<Record<string, IfcParseErrorReason>> = {
  'model-ifc2x3.ifc': 'building-model',
  // 1103 wordt nu ook met een wand vóór de indeling herkend; het bestand doorloopt hieronder alle bewerkingen.
};
const refusedAtOpen: string[] = [];

/** Zonder bewerking, per eigen bestand: de meldingen `niet-gedragen`. */
const notCarried = new Map<string, readonly MergePhase2Case[]>();
/** Per bestand: de velden achter `niet-gedragen` na een bewerking (niet bij "niets"). */
const editFields = new Map<string, Map<string, number>>();
let ownFiles = 0;
/** Het veld van een melding: type, de naam van de pset of property, en het slot. */
function fieldOf(index: StepIndex, c: MergePhase2Case): string {
  const i = index.chunkOf(String(c.sourceId));
  const type = index.type(i);
  const named = type === 'IFCRELDEFINESBYPROPERTIES' ? index.refAt(i, 5) : type.startsWith('IFCPROPERTY') ? i : -1;
  const name = named >= 0 ? index.name(named) : undefined;
  const slot = c.field?.whole ?? (c.field?.slotless ? `argument ${c.field.arg} (geen slot in de ${c.field.slotless})` : `argument ${c.field?.arg}`);
  return `${type}${name ? ` (${type === 'IFCRELDEFINESBYPROPERTIES' ? 'van ' : ''}${name})` : ''} ${slot}`;
}

for (const file of files) {
  let bytes: Uint8Array = new Uint8Array(readFileSync(join(FOREIGN, file)));
  let shown = shownName(file);
  let opened;
  try {
    opened = await openForeign(bytes);
    if (ownPath(file) && !opened.ifcSource?.foreign) {
      bytes = withWall(bytes);
      shown = `${shown} + wand`;
      opened = await openForeign(bytes);
    }
  } catch (e) {
    const want = REFUSED_AT_OPEN[file];
    if (want !== undefined && e instanceof IfcParseError && e.reason === want) { refusedAtOpen.push(shown); continue; }
    others.push(`${shown} · openen: ${e instanceof IfcParseError ? `IfcParseError ${e.reason}` : (e as Error).message.slice(0, 160)}`);
    continue;
  }
  if (REFUSED_AT_OPEN[file] !== undefined) { others.push(`${shown} · openen: verwacht geweigerd (${REFUSED_AT_OPEN[file]}), maar opent`); continue; }
  if (!opened.ifcSource?.foreign) continue;
  bytesOf.set(shown, bytes);
  const max = ownPath(file) && !file.startsWith(`${OLD_OWN}/`) && file !== H7 ? MAX_PER_SOORT_EXTRA : MAX_PER_SOORT;
  const everyEdit = [...plannerEdits(opened, max), ...ordinaryEdits(opened)] as Edit[];
  const perKind = await runEdits(shown, bytes, opened, APP, others, true, max,
    EVERY_EDIT ? everyEdit : nothingAndOneEdit(everyEdit, filesWithForeignPart++));
  tally.set(shown, perKind);
  // De oude testroute: alleen zonder bewerking, of met `OPS_TELLING_OUDE_ROUTE=1` alles.
  try {
    const raw = await RAW.open(bytes);
    if (FULL_RAW) rawTally.set(shown, await runEdits(shown, bytes, raw, RAW, rawOthers, false, max));
    else {
      const r = await tryMerge(cloneDomain(raw), raw.ifcSource!);
      rawOutcome.set(shown, r.ok ? 'schrijft' : `weigert (${r.kinds.join(', ')})`);
    }
  } catch (e) {
    rawOutcome.set(shown, `fout bij openen: ${(e as Error).message.slice(0, 80)}`);
  }
}

function nothingAndOneEdit(edits: readonly Edit[], fileNumber: number): Edit[] {
  const applicable = edits.filter(edit => edit.kind !== 'niets' && edit.notApplicable === undefined);
  const kinds = [...new Set(applicable.map(edit => edit.kind))];
  const kind = kinds[fileNumber % Math.max(kinds.length, 1)];
  const chosen = applicable.find(edit => edit.kind === kind);
  return [...edits.filter(edit => edit.kind === 'niets'), ...(chosen ? [chosen] : [])];
}

/** De gewone bewerkingen op één bestand, met per bewerking één van de drie uitkomsten. `record`: de uitkomst zonder
 *  bewerking telt mee in de tabellen per eigen bestand (de route van de app); anders alleen in `rawOutcome`. */
async function runEdits(shown: string, bytes: Uint8Array, opened: Opened, route: Route, others: string[], record: boolean,
  max: number, edits = [...plannerEdits(opened, max), ...ordinaryEdits(opened)] as Edit[]): Promise<Map<EditKind, Tally>> {
  const source = opened.ifcSource!;
  const perKind = new Map<EditKind, Tally>();
  const sourceDoubles = doubleMemberships(bytes);
  const index = scanForeignStep(bytes);
  const ownOrigin = classify(index).foreignOrigin.length === 0;
  const fields = (record ? editFields.get(shown) : undefined) ?? new Map<string, number>();
  if (record) editFields.set(shown, fields);
  const where = shown;
  for (const edit of edits) {
    const t = perKind.get(edit.kind) ?? emptyTally();
    perKind.set(edit.kind, t);
    t.n++;
    const fail = (reason: string) => { bump(t.other, reason); others.push(`${where} · ${edit.label}: ${reason}`); };
    try {
      const d = await applyEdit(edit, cloneDomain(opened));
      if (record) merges++;
      const outcome = await tryMerge(d, source);
      if (record) console.log('UITKOMST GEVAL ' + JSON.stringify({ bestand: where, soort: edit.kind, bewerking: edit.label,
        uitkomst: outcome.ok ? 'schrijft' : 'weigert', domeinVerschil: edit.kind === 'niets' ? null : readbackDifference(cloneDomain(opened), d) ?? null }));
      if (edit.kind === 'niets' && !record) rawOutcome.set(shown, outcome.ok ? 'schrijft' : `weigert (${outcome.kinds.join(', ')})`);
      // Zonder bewerking schrijft nu ook vreemde herkomst: de indeling bepaalt de groep, niet de weigering.
      if (record && edit.kind === 'niets' && ownOrigin) {
        ownFiles++;
        notCarried.set(shown, outcome.ok ? [] : outcome.error.cases.filter(c => c.kind === 'niet-gedragen'));
        ownOutcome.set(shown, outcome.ok ? 'schrijft' : `weigert (${outcome.kinds.join(', ')})`);
        ownCases.set(shown, outcome.ok ? [] : outcome.error.cases);
      }
      if (!outcome.ok) {
        console.log('WEIGERING GEVAL ' + JSON.stringify({ bestand: where, soort: edit.kind, bewerking: edit.label, gevallen: outcome.error.cases }));
        for (const k of outcome.kinds) bump(t.refused, k);
        if (edit.kind !== 'niets') {
          for (const key of new Set(outcome.error.cases.filter(c => c.kind === 'niet-gedragen' && c.sourceId !== undefined).map(c => fieldOf(index, c)))) bump(fields, key);
        }
        continue;
      }
      const viaBytes = await openForeign(outcome.bytes);
      const difference = readbackDifference(outcome.shown, viaBytes);
      if (difference) {
        console.log('LEESWEG VERSCHIL ' + JSON.stringify({ bestand: where, bewerking: edit.label, difference }));
        fail('naad en volledige bytes-route: ' + difference); continue;
      }
      const problems = mergeProblems(source.bytes, outcome.bytes, edit.kind === 'taak-wissen' ? outcome.changes : []);
      if (problems.length > 0) { fail(`invariant: ${problems[0]}`); continue; }
      const doubles = doubleMemberships(outcome.bytes).filter(k => !sourceDoubles.includes(k));
      if (doubles.length > 0) { fail(`dubbel lidmaatschap: ${doubles[0]}`); continue; }
      if (!await route.same(await route.open(outcome.bytes), outcome.saved)) { fail('andere planning na herlezen'); continue; }
      t.ok++;
    } catch (e) {
      if (e instanceof EditNotAppliedError) {
        if (e.outcome === 'niet-van-toepassing') t.notApplicable++;
        else {
          t.appRejected++;
          // Een vooraf geldige kandidaat die stil niets doet is een kapotte proef, nooit een groene skip.
          others.push(`${where} · ${edit.label}: ${e.message}`);
        }
        if (record) console.log('UITKOMST GEVAL ' + JSON.stringify({ bestand: where, soort: edit.kind,
          bewerking: edit.label, uitkomst: e.outcome, reden: e.message, domeinVerschil: null }));
      } else fail(`fout: ${(e as Error).message.slice(0, 160)}`);
    }
  }
  return perKind;
}

// 1571: exact twaalf vaste reeksen, ieder op een werkelijk opgeslagen en heropende beginstand.
for (const file of ['eigen-plus-model.ifc', `${EXAMPLES}/03-kantoorgebouw-zuidas.ifc`, 'oud-eigen-0.1-plus-model.ifc']) {
  const shown = shownName(file) + (ownPath(file) ? ' + wand' : '');
  try {
    const bytes = await savedSequenceStart(bytesOf.get(shown)!);
    const opened = await openForeign(bytes);
    const result = await runEdits(shown, bytes, opened, APP, others, true, 0, fixedSequenceEdits(opened));
    const existing = tally.get(shown)!;
    for (const [kind, counts] of result) {
      existing.set(kind, counts);
      if (counts.n !== 1 || counts.ok !== 1) others.push(`${shown} · vaste reeks ${kind} schrijft niet één keer goed`);
    }
  } catch (e) { others.push(`${shown} · voorbereiding vaste reeksen mislukt: ${(e as Error).message}`); }
}

// 7d: vier aanvullende reeksen op dezelfde drie bronnen, elk met echte opgeslagen voorbereiding.
for (const file of ['eigen-plus-model.ifc', `${EXAMPLES}/03-kantoorgebouw-zuidas.ifc`, 'oud-eigen-0.1-plus-model.ifc']) {
  const shown = shownName(file) + (ownPath(file) ? ' + wand' : '');
  try {
    const raw = bytesOf.get(shown)!, saved = await savedCatalogStart(raw), single = await savedCatalogStart(raw, false);
    for (const [i, edit] of fixedCatalogEdits().entries()) {
      const bytes = i === 1 ? single : saved;
      const result = await runEdits(shown, bytes, await openForeign(bytes), APP, others, true, 0, [edit]);
      for (const [kind, counts] of result) {
        tally.get(shown)!.set(kind, counts);
        if (counts.n !== 1 || counts.ok !== 1) others.push(`${shown} · catalogusreeks ${kind} schrijft niet één keer goed`);
      }
    }
  } catch (e) { others.push(`${shown} · voorbereiding catalogusreeksen mislukt: ${(e as Error).message}`); }
}

const GEPINDE_BRON = 'fixtures/werkdag-einde-tussenwaarde.ifc';
const GEPINDE_WEIGERING = "duur-deels-gelezen | 55 | IFCTASKTIME #55: de speling 'PT16H' staat niet op de lijst van vormen die de lezer exact leest.\nduur-deels-gelezen | 55 | IFCTASKTIME #55: de speling 'PT72H' staat niet op de lijst van vormen die de lezer exact leest.";
{
  const VasteKlok = Date;
  let offset = 0;
  class VerspringendeKlok extends VasteKlok {
    constructor(...args: unknown[]) {
      if (args.length === 0) { offset += 61_000; super(VasteKlok.now() + offset); }
      else super(...(args as [number]));
    }
    static now(): number { offset += 61_000; return VasteKlok.now() + offset; }
  }
  const reeks = async (file: string) => {
    const bytes = bytesOf.get(file)!;
    const opened = await openForeign(bytes);
    const uit = [] as { label: string; ok: boolean; kinds: string[]; sig: string[]; fout: string }[];
    for (const edit of plannerEdits(opened, 5)) {
      try {
        const d = await applyEdit(edit, cloneDomain(opened));
        const r = await tryMerge(d, opened.ifcSource!);
        uit.push({ label: edit.label, ok: r.ok, kinds: r.ok ? [] : [...r.kinds].sort(),
          sig: r.ok ? [] : r.error.cases.map(refusalSignature).sort(), fout: '' });
      } catch (e) {
        uit.push({ label: edit.label, ok: false, kinds: [], sig: [],
          fout: e instanceof EditNotAppliedError ? e.outcome : `fout: ${(e as Error).message.slice(0, 120)}` });
      }
    }
    return uit;
  };
  for (const file of ['latin1.ifc', 'eigen-plus-model.ifc', GEPINDE_BRON]) {
    reseed(0x804);
    const vast = await reeks(file);
    globalThis.Date = VerspringendeKlok as DateConstructor;
    let lopend;
    try {
      reseed(0x804);
      lopend = await reeks(file);
    } finally { globalThis.Date = VasteKlok; }
    if (vast.length !== lopend.length) others.push(`${file}: reekslengte onder verspringende klok wijkt af (${vast.length} vs ${lopend.length})`);
    for (let i = 0; i < Math.min(vast.length, lopend.length); i++) {
      if (JSON.stringify(vast[i]) !== JSON.stringify(lopend[i])) {
        others.push(`${file} · ${vast[i].label}: vaste klok ${JSON.stringify(vast[i])} ≠ verspringende klok ${JSON.stringify(lopend[i])}`);
      }
    }
    if (file === GEPINDE_BRON) {
      const weigering = vast.find(v => !v.ok && v.sig.length > 0);
      if (!weigering) others.push(`${file}: de reeks bevat geen getypeerde weigering met signatuur; de klokvergelijking is vacuüm`);
      else {
        const i = vast.indexOf(weigering);
        if (JSON.stringify(lopend[i]?.sig) !== JSON.stringify(weigering.sig)) {
          others.push(`${file} · ${weigering.label}: weigersignatuur onder de verspringende klok wijkt af van de vaste klok`);
        }
        if (weigering.sig.join('\n') !== GEPINDE_WEIGERING) {
          others.push(`${file} · ${weigering.label}: signatuur wijkt af van de gepinde handtekening: ${weigering.sig.join(' | ')}`);
        }
        console.log(`  gepinde weigering ${file} · ${weigering.label}: ${weigering.sig.join(' | ')}`);
      }
    }
    console.log(`verspringende klok: ${file}: ${vast.length} bewerkingen, ${vast.filter(v => v.ok).length} geschreven, `
      + `${vast.length - vast.filter(v => v.ok).length} geweigerd — gelijk aan de vaste klok`);
  }
}

// ── De tabellen ──
const KINDS: EditKind[] = [
  'niets', 'andere-ouder', 'niveau-hoger', 'volgorde-kinderen', 'relatie-erbij', 'taak-wissen', 'taak-erbij', 'hernoemen', 'duur',
  'toewijzing-erbij', 'voortgang', 'doorrekenen',
  'resource-erbij', 'kalender-erbij', 'baseline-vastleggen',
  'reeks-taak-baseline', 'reeks-resource-kalender-toewijzing', 'reeks-taak-bestaand-type', 'reeks-twee-baselines',
  'reeks-tweede-code', 'reeks-tweede-type', 'reeks-type-wisselen', 'reeks-actieve-baseline',
];
const fmt = (m: Map<string, number>) => [...m].sort().map(([k, v]) => `${k} ${v}`).join(', ') || '–';
/** Per bestand en per bewerking, dan de totalen per bewerking. Geeft het totaal terug. */
function printTally(byFile: ReadonlyMap<string, ReadonlyMap<EditKind, Tally>>): { n: number; ok: number; appRejected: number; notApplicable: number; other: number } {
  console.log('| bestand | bewerking | pogingen | gelukt | merge-needs-phase2 (geval: aantal) | door app geweigerd | niet van toepassing | anders |');
  console.log('|---|---|---|---|---|---|---|---|');
  const total = new Map<EditKind, Tally>();
  for (const [file, perKind] of byFile) {
    for (const kind of KINDS) {
      const t = perKind.get(kind);
      if (!t) continue;
      const refusedN = t.n - t.ok - t.appRejected - t.notApplicable - [...t.other.values()].reduce((a, b) => a + b, 0);
      console.log(`| ${file} | ${kind} | ${t.n} | ${t.ok} | ${refusedN}${refusedN ? ` (${fmt(t.refused)})` : ''} | ${t.appRejected} | ${t.notApplicable} | ${fmt(t.other)} |`);
      const all = total.get(kind) ?? emptyTally();
      all.n += t.n; all.ok += t.ok; all.appRejected += t.appRejected; all.notApplicable += t.notApplicable;
      for (const [k, v] of t.refused) all.refused.set(k, (all.refused.get(k) ?? 0) + v);
      for (const [k, v] of t.other) all.other.set(k, (all.other.get(k) ?? 0) + v);
      total.set(kind, all);
    }
  }
  console.log('');
  console.log('| bewerking | pogingen | gelukt | merge-needs-phase2 | door app geweigerd | niet van toepassing | anders |');
  console.log('|---|---|---|---|---|---|---|');
  for (const kind of KINDS) {
    const t = total.get(kind);
    if (!t) continue;
    const otherN = [...t.other.values()].reduce((a, b) => a + b, 0);
    console.log(`| ${kind} | ${t.n} | ${t.ok} | ${t.n - t.ok - t.appRejected - t.notApplicable - otherN} (${fmt(t.refused)}) | ${t.appRejected} | ${t.notApplicable} | ${otherN} |`);
  }
  return {
    n: [...total.values()].reduce((a, t) => a + t.n, 0),
    ok: [...total.values()].reduce((a, t) => a + t.ok, 0),
    appRejected: [...total.values()].reduce((a, t) => a + t.appRejected, 0),
    notApplicable: [...total.values()].reduce((a, t) => a + t.notApplicable, 0),
    other: [...total.values()].reduce((a, t) => a + [...t.other.values()].reduce((x, y) => x + y, 0), 0),
  };
}
const asRead = printTally(tally);
console.log('');
console.log(`Totaal: ${asRead.n} pogingen, ${asRead.ok} gelukt, ${asRead.n - asRead.ok - asRead.appRejected - asRead.notApplicable - asRead.other} merge-needs-phase2, ${asRead.appRejected} door app geweigerd, ${asRead.notApplicable} niet van toepassing, ${asRead.other} anders; `
  + `${tally.size} bestanden met een vreemd deel; geweigerd bij openen: ${refusedAtOpen.join(', ') || '–'}.`);
if (merges !== asRead.n - asRead.appRejected - asRead.notApplicable) others.push(`aantal merges sluit niet: ${merges} tegenover ${JSON.stringify(asRead)}`);
const seconds = ((performance.now() - started) / 1000).toFixed(1);

// ── Per groep: eigen bestanden die zonder bewerking schrijven, die al weigeren, en andere programma's ──
{
  const GROUPS = TALLY_GROUPS;
  const groupOf = (file: string) => tallyGroup(ownOutcome.get(file));
  const groupTotals = { files: 0, n: 0, ok: 0, refused: 0, appRejected: 0, notApplicable: 0, other: 0 };
  console.log('');
  console.log('Per groep (alle bewerkingen behalve "niets"):');
  console.log('');
  console.log('| groep | bestanden | pogingen | gelukt | merge-needs-phase2 (geval: aantal) | door app geweigerd | niet van toepassing | anders |');
  console.log('|---|---|---|---|---|---|---|---|');
  for (const group of GROUPS) {
    const files = [...tally.keys()].filter(f => groupOf(f) === group);
    let n = 0; let okN = 0; let appN = 0; let naN = 0; let otherN = 0;
    const refusedKinds = new Map<string, number>();
    const fields = new Map<string, number>();
    for (const f of files) {
      for (const [kind, t] of tally.get(f)!) {
        if (kind === 'niets') continue;
        n += t.n; okN += t.ok; appN += t.appRejected; naN += t.notApplicable; otherN += [...t.other.values()].reduce((a, b) => a + b, 0);
        for (const [k, v] of t.refused) refusedKinds.set(k, (refusedKinds.get(k) ?? 0) + v);
      }
      for (const [k, v] of editFields.get(f) ?? []) fields.set(k, (fields.get(k) ?? 0) + v);
    }
    groupTotals.files += files.length; groupTotals.n += n; groupTotals.ok += okN;
    groupTotals.appRejected += appN; groupTotals.notApplicable += naN;
    groupTotals.other += otherN; groupTotals.refused += n - okN - appN - naN - otherN;
    console.log(`| ${group} | ${files.length} | ${n} | ${okN} | ${n - okN - appN - naN - otherN} (${fmt(refusedKinds)}) | ${appN} | ${naN} | ${otherN} |`);
    const top = [...fields].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0])).slice(0, 3);
    if (top.length > 0) console.log(`|  | velden achter niet-gedragen: ${top.map(([k, v]) => `${v} × ${k}`).join('; ')} | | | | |`);
  }
  const detail = { files: tally.size, n: 0, ok: 0, refused: 0, appRejected: 0, notApplicable: 0, other: 0 };
  for (const perKind of tally.values()) for (const [kind, t] of perKind) {
    if (kind === 'niets') continue;
    const other = [...t.other.values()].reduce((a, b) => a + b, 0);
    detail.n += t.n; detail.ok += t.ok; detail.other += other;
    detail.appRejected += t.appRejected; detail.notApplicable += t.notApplicable;
    detail.refused += t.n - t.ok - t.appRejected - t.notApplicable - other;
  }
  if (JSON.stringify(groupTotals) !== JSON.stringify(detail)) others.push(`groepstabel wijkt af: ${JSON.stringify(groupTotals)} tegenover detail ${JSON.stringify(detail)}`);

}

// ── Zonder bewerking: eigen bestanden met `niet-gedragen` ──
{
  const fields = new Map<string, { n: number; files: Set<string> }>();
  let total = 0;
  for (const [file, cases] of notCarried) {
    const index = scanForeignStep(bytesOf.get(file)!);
    for (const c of cases) {
      total++;
      const key = fieldOf(index, c);
      const g = fields.get(key) ?? { n: 0, files: new Set<string>() };
      g.n++; g.files.add(file); fields.set(key, g);
    }
  }
  const withCases = [...notCarried.values()].filter(c => c.length > 0).length;
  console.log('');
  console.log(`Zonder bewerking: ${withCases} van de ${ownFiles} eigen bestanden met een vreemd deel krijgen niet-gedragen, samen ${total} meldingen.`);
  console.log('De velden die het vaakst de oorzaak zijn:');
  for (const [k, g] of [...fields].sort((a, b) => b[1].n - a[1].n || a[0].localeCompare(b[0])).slice(0, 10)) console.log(`  ${g.n} × ${k} (${g.files.size} bestanden)`);
}

// ── Zonder bewerking, per eigen bestand: de uitkomst (fixronde 7) ──
const ownRefused: string[] = [];
{
  console.log('');
  console.log('Zonder bewerking, per eigen bestand:');
  console.log('');
  console.log('| eigen bestand | zonder bewerking (route van de app) | oude testroute (de lezer direct) |');
  console.log('|---|---|---|');
  for (const [file, outcome] of [...ownOutcome].sort((a, b) => a[0].localeCompare(b[0]))) {
    const allowed = OWN_MAY_REFUSE[file];
    console.log(`| ${file} | ${outcome}${allowed ? `; mag: ${allowed.reason}` : ''} | ${rawOutcome.get(file) ?? '–'} |`);
    if (outcome !== 'schrijft' && (!allowed || !matchesRefusal(ownCases.get(file) ?? [], allowed))) {
      ownRefused.push(`${file}: ${outcome}; onverwachte soort/velden: ${JSON.stringify((ownCases.get(file) ?? []).map(refusalSignature))}`);
    }
    if (outcome === 'schrijft' && allowed) ownRefused.push(`${file}: schrijft nu; haal het uit OWN_MAY_REFUSE`);
  }
  for (const file of Object.keys(OWN_MAY_REFUSE)) if (!ownOutcome.has(file)) ownRefused.push(`${file}: niet als eigen bestand gezien`);
}

// ── Met `OPS_TELLING_OUDE_ROUTE=1`: per bestand de route van de app naast de oude testroute ──
if (FULL_RAW) {
  const sum = (m: ReadonlyMap<EditKind, Tally> | undefined) => {
    let n = 0; let okN = 0; let appN = 0; let naN = 0; let otherN = 0;
    for (const t of m?.values() ?? []) { n += t.n; okN += t.ok; appN += t.appRejected; naN += t.notApplicable; otherN += [...t.other.values()].reduce((a, b) => a + b, 0); }
    return m ? `${okN}/${n} gelukt, ${n - okN - appN - naN - otherN} merge-geweigerd, ${appN} app-geweigerd, ${naN} niet toepasbaar, ${otherN} anders` : '–';
  };
  console.log('');
  console.log('Per bestand, alle bewerkingen: route van de app tegenover de oude testroute:');
  console.log('');
  console.log('| bestand | route van de app | oude testroute |');
  console.log('|---|---|---|');
  for (const file of [...tally.keys()].sort()) console.log(`| ${file} | ${sum(tally.get(file))} | ${sum(rawTally.get(file))} |`);
  if (rawOthers.length > 0) {
    console.log(`(oude testroute: ${rawOthers.length} keer anders)`);
    for (const o of rawOthers.slice(0, 20)) console.log(`   - ${o}`);
  }
}

if (ownRefused.length > 0) {
  console.log(`XX  ifc-foreign-merge-telling: ${ownRefused.length} eigen bestand(en) die zonder bewerking niet doen wat de lijst zegt`);
  for (const o of ownRefused) console.log(`   - ${o}`);
}
if (others.length > 0) {
  console.log(`XX  ifc-foreign-merge-telling: ${others.length} bewerking(en) met een andere uitkomst dan gelukt of merge-needs-phase2`);
  for (const o of others.slice(0, 40)) console.log(`   - ${o}`);
}
if (others.length > 0 || ownRefused.length > 0) process.exit(1);
console.log(`OK  ifc-foreign-merge-telling: ${asRead.n} pogingen over ${tally.size} bestanden; ${merges} merges: ${asRead.ok} geschreven, ${asRead.n - asRead.ok - asRead.appRejected - asRead.notApplicable - asRead.other} getypeerd geweigerd; ${asRead.appRejected} door app geweigerd, ${asRead.notApplicable} niet van toepassing, ${asRead.other} anders (${seconds} s)`);
checkVoltooid();
process.exit(0);
