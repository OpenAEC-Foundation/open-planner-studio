import assert from 'node:assert/strict';
import { writeFileSync } from 'node:fs';
import { readIFC } from '@/services/ifc/ifcReader';
import { stepFileGrammar } from '@/services/ifc/stepFileGrammar';
import { textCoding, type ApplicationKind, type TextCoding } from '@/services/ifc/textCoding';
import { scanForeignStep } from '@/services/ifc/foreign/oldOwnHeader';
import { STEP_AMBIGUOUS_TEXT_BOUNDARIES, StepScanError, type StepIndex } from '@/services/ifc/foreign/stepScanner';
import { fileReadsLiteral } from '@/services/ifc/foreign/textForm';
import { prepareIfcWrite } from '@/services/ifc/foreign/mergeWriter';
import { writeIFC } from '@/services/ifc/ifcWriter';
import { cloneDomain, openInStore } from './ifcMergeKern';
import { checkVoltooid } from './checkKit';

type Soort = 'legacy' | 'ops' | 'other';
type Stand = 'afwezig' | 'gebruikt' | 'los' | 'loze-history';
type Kop = 'ops' | 'ander' | 'herschreven' | 'geen';
interface Opzet { readonly apps: Readonly<Record<Soort, Stand>>; readonly pset: boolean; readonly omgekeerd: boolean; readonly kop: Kop }

const SOORTEN: readonly Soort[] = ['legacy', 'ops', 'other'];
const STANDEN: readonly Stand[] = ['afwezig', 'gebruikt', 'los', 'loze-history'];
const APP: Readonly<Record<Soort, { readonly id: number; readonly regel: string; readonly kind: ApplicationKind }>> = {
  legacy: { id: 10, regel: "IFCAPPLICATION(#2,'0.1','Open Planner Studio','OPS')", kind: 'ops-legacy' },
  ops: { id: 20, regel: "IFCAPPLICATION(#2,'0.2','Open Planner Studio','OPS')", kind: 'ops' },
  other: { id: 30, regel: "IFCAPPLICATION(#2,'4.0','Bonsai','IfcOpenShell')", kind: 'other' },
};
const KOP: Readonly<Record<Kop, string>> = {
  ops: "'Open Planner Studio 0.1','Open Planner Studio'", ander: "'IfcOpenShell','Bonsai'",
  herschreven: "'IfcOpenShell 0.9','Open Planner Studio'", geen: "'',''",
};
const TAAK = { legacy: 61, ops: 62, other: 63, geen: 64 } as const;
const PROBE = '\\X2\\2014\\X0\\ x';
const naamVan = (eigenaar: Soort | 'geen') => `T${eigenaar}`;
const gid = (s: string) => s.replace(/[^0-9A-Za-z]/g, '').padEnd(22, '0').slice(0, 22);

function bestand(o: Opzet): string {
  const regels = ["#1=IFCPERSON($,$,'Matrix',$,$,$,$,$);", "#2=IFCORGANIZATION($,'Matrix',$,$,$);", '#3=IFCPERSONANDORGANIZATION(#1,#2,$);'];
  const volgorde = o.omgekeerd ? [...SOORTEN].reverse() : SOORTEN;
  for (const soort of volgorde) {
    const { id, regel } = APP[soort];
    const stand = o.apps[soort];
    if (stand === 'afwezig') continue;
    regels.push(`#${id}=${regel};`);
    if (stand !== 'los') regels.push(`#${id + 1}=IFCOWNERHISTORY(#3,#${id},$,.ADDED.,$,$,$,1767268800);`);
  }
  regels.push(`#50=IFCPROJECT('${gid('MatrixProject')}',$,'Matrix',$,$,$,$,$,$);`);
  const eigenaars: (Soort | 'geen')[] = [...volgorde.filter(s => o.apps[s] === 'gebruikt'), 'geen'];
  for (const eigenaar of eigenaars) {
    const history = eigenaar === 'geen' ? '$' : `#${APP[eigenaar].id + 1}`;
    regels.push(`#${TAAK[eigenaar]}=IFCTASK('${gid(`Matrix${eigenaar}Taak`)}',${history},'${naamVan(eigenaar)} ${PROBE}',$,$,$,$,$,$,.F.,$,$,$);`);
  }
  if (o.pset) {
    regels.push("#70=IFCPROPERTYSINGLEVALUE('Bron',$,IFCLABEL('matrix'),$);");
    regels.push(`#71=IFCPROPERTYSET('${gid('MatrixPset')}',$,'OPS_Matrix',$,(#70));`);
    regels.push(`#72=IFCRELDEFINESBYPROPERTIES('${gid('MatrixPsetRel')}',$,$,$,(#50),#71);`);
  }
  return ['ISO-10303-21;', 'HEADER;', "FILE_DESCRIPTION(('ViewDefinition [ReferenceView]'),'2;1');",
    `FILE_NAME('matrix.ifc','2026-12-03T00:00:00',(''),(''),${KOP[o.kop]},'');`, "FILE_SCHEMA(('IFC4X3_ADD2'));", 'ENDSEC;', 'DATA;',
    ...regels, 'ENDSEC;', 'END-ISO-10303-21;', ''].join('\n');
}

function orakel(eigenaar: Soort | 'geen', o: Opzet): TextCoding {
  if (o.kop === 'ander' || o.kop === 'herschreven') return 'standard';
  if (eigenaar === 'legacy') return 'literal';
  if (eigenaar !== 'geen') return 'standard';
  if (o.apps.legacy === 'gebruikt' || (SOORTEN.every(s => o.apps[s] === 'afwezig') && o.pset)) return 'literal';
  return o.apps.legacy === 'afwezig' ? 'standard' : 'undecided';
}

const eigenaarsVan = (o: Opzet): (Soort | 'geen')[] => [...SOORTEN.filter(s => o.apps[s] === 'gebruikt'), 'geen'];
const orakelBestand = (o: Opzet) => orakel('geen', o) === 'literal';
const geweigerd = (o: Opzet) => orakel('geen', o) === 'undecided';
const weigering = (e: unknown) => (e instanceof StepScanError ? e.reason : (e as { reason?: unknown }).reason) === STEP_AMBIGUOUS_TEXT_BOUNDARIES;

const opzetten: Opzet[] = [];
for (const legacy of STANDEN) for (const ops of STANDEN) for (const other of STANDEN) {
  for (const pset of [false, true]) for (const omgekeerd of [false, true]) {
    for (const kop of ['ops', 'ander', 'herschreven', 'geen'] as const) opzetten.push({ apps: { legacy, ops, other }, pset, omgekeerd, kop });
  }
}

let checks = 0;
const fails: string[] = [];
const eq = (label: string, got: unknown, want: unknown) => {
  checks++;
  if (JSON.stringify(got) !== JSON.stringify(want)) fails.push(`${label}: verwacht ${JSON.stringify(want)}, kreeg ${JSON.stringify(got)}`);
};
const leesbaar = (letterlijk: boolean, eigenaar: Soort | 'geen') => `${naamVan(eigenaar)} ${letterlijk ? PROBE : '— x'}`;
const label = (o: Opzet) => `${SOORTEN.map(s => `${s}=${o.apps[s]}`).join(' ')} pset=${o.pset ? 'ja' : 'nee'}${o.omgekeerd ? ' omgekeerd' : ''} kop=${o.kop}`;
const tabel: string[] = ['opzet\teigenaar\torakel\tlezer\tscanner\tgrammatica-snel\tgrammatica-stap\tbestand-orakel\tbestand-grammatica\tbestand-textForm\tgeweigerd'];

for (const o of opzetten) {
  const content = bestand(o);
  const bytes = new TextEncoder().encode(content);
  const snel = stepFileGrammar(content);
  const stap = stepFileGrammar(content, undefined, 'step');
  eq(`${label(o)}: de grammatica slaagt`, [snel.failed, stap.failed], [false, false]);
  let index: StepIndex | undefined;
  let scanWeigert = false;
  try { index = scanForeignStep(bytes); } catch (e) { if (!weigering(e)) throw e; scanWeigert = true; }
  let taken: { name: string }[] = [];
  let lezerWeigert = false;
  try { taken = readIFC(content).tasks; } catch (e) { if (!weigering(e)) throw e; lezerWeigert = true; }
  const weigert = geweigerd(o);
  eq(`${label(o)}: de scanner weigert`, scanWeigert, weigert);
  eq(`${label(o)}: de lezer weigert`, lezerWeigert, weigert);
  const bestandOrakel = orakelBestand(o);
  eq(`${label(o)}: bestandsvlag van de grammatica (snel)`, snel.literalStrings, bestandOrakel);
  eq(`${label(o)}: bestandsvlag van de grammatica (stap)`, stap.literalStrings, bestandOrakel);
  eq(`${label(o)}: bestandsvlag van textForm`, fileReadsLiteral(bytes), bestandOrakel);
  for (const eigenaar of eigenaarsVan(o)) {
    const want = orakel(eigenaar, o);
    const kind = eigenaar === 'geen' ? undefined : APP[eigenaar].kind;
    const naam = taken.find(t => t.name.startsWith(`${naamVan(eigenaar)} `))?.name;
    const chunk = index ? index.chunkOf(String(TAAK[eigenaar])) : -1;
    const scanner = index && chunk >= 0 ? index.textCoding(chunk) : undefined;
    const viaSnel = textCoding(kind, snel.textCoding);
    const viaStap = textCoding(kind, stap.textCoding);
    if (!weigert) {
      eq(`${label(o)}, record van ${eigenaar}: lezer`, naam, leesbaar(want === 'literal', eigenaar));
      eq(`${label(o)}, record van ${eigenaar}: scanner`, scanner, want);
      eq(`${label(o)}, record van ${eigenaar}: scanner (literalText)`, index && chunk >= 0 ? index.literalText(chunk) : undefined, want === 'literal');
    }
    eq(`${label(o)}, record van ${eigenaar}: grammatica (snel)`, viaSnel, want);
    eq(`${label(o)}, record van ${eigenaar}: grammatica (stap)`, viaStap, want);
    const lezer = naam === leesbaar(true, eigenaar) ? 'literal' : naam === leesbaar(false, eigenaar) ? 'standard' : naam;
    tabel.push([label(o), eigenaar, want, lezer, scanner, viaSnel, viaStap, bestandOrakel, snel.literalStrings, fileReadsLiteral(bytes), weigert].join('\t'));
  }
}
if (process.env.OPS_TEKSTCODERING_TABEL) writeFileSync(process.env.OPS_TEKSTCODERING_TABEL, `${tabel.join('\n')}\n`);

const opzet = (legacy: Stand, ops: Stand, other: Stand, pset: boolean, kop: Kop = 'geen', omgekeerd = false): Opzet =>
  ({ apps: { legacy, ops, other }, pset, omgekeerd, kop });
const OPSLAAN: readonly [string, Opzet][] = [
  ['reviewer: ander pakket, ongebruikte OPS 0.1-applicatie, OPS_-pset', opzet('los', 'afwezig', 'gebruikt', true, 'ander')],
  ['ander pakket, OPS 0.1-applicatie achter een ongebruikte history', opzet('loze-history', 'afwezig', 'gebruikt', false, 'ander')],
  ['OPS 0.1 met een record van een ander pakket', opzet('gebruikt', 'afwezig', 'gebruikt', false)],
  ['OPS 0.1 en OPS 0.2 bezitten elk een record', opzet('gebruikt', 'gebruikt', 'afwezig', true)],
  ['OPS 0.2 met een losse OPS 0.1-applicatie, geschreven door een ander pakket', opzet('los', 'gebruikt', 'afwezig', true, 'ander')],
  ['geen applicatie, OPS_-pset', opzet('afwezig', 'afwezig', 'afwezig', true)],
  ['ronde 13, reviewer: IfcOpenShell serialiseerde, OPS 0.1 bezit een record, 0.2 vóór 0.1', opzet('gebruikt', 'gebruikt', 'gebruikt', true, 'ander', true)],
  ['OPS-kop: OPS 0.1 bezit een record, een record van een ander pakket', opzet('gebruikt', 'afwezig', 'gebruikt', false, 'ops')],
];
for (const [titel, o] of OPSLAAN) {
  for (const flag of [false, true]) {
    checks++;
    try {
      const opened = await openInStore(new TextEncoder().encode(bestand(o)), 'matrix.ifc', { ifcForeignContent: flag });
      const namen = () => opened.store.getState().tasks.map(t => t.name).sort();
      assert.deepEqual(namen(), eigenaarsVan(o).map(e => leesbaar(orakel(e, o) === 'literal', e)).sort(), 'na openen');
      const domein = cloneDomain(opened.snapshot(opened.store));
      const source = opened.store.getState().ifcSource;
      const uit = source ? (await prepareIfcWrite(domein, source)).bytes : new TextEncoder().encode(writeIFC(domein));
      for (const terugFlag of [false, true]) {
        const terug = await openInStore(uit, 'matrix.ifc', { ifcForeignContent: terugFlag });
        assert.deepEqual(terug.store.getState().tasks.map(t => t.name).sort(), namen(), `heropend met de flag ${terugFlag ? 'aan' : 'uit'}`);
      }
    } catch (e) {
      fails.push(`opslaan als, ${titel}, flag ${flag ? 'aan' : 'uit'}: ${e instanceof Error ? e.message : String(e)}`);
    }
  }
}

if (fails.length) {
  for (const f of fails) console.log(`XX ${f}`);
  console.log(`XX  ifc-tekstcodering-matrix: ${fails.length}/${checks} ROOD`);
  process.exit(1);
}
console.log(`OK  ifc-tekstcodering-matrix: alle checks groen (${checks}, ${opzetten.length} bestanden)`);
checkVoltooid();
