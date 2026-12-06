// #804, PR 7e: tijd laten verstrijken op de echte bytes-openroute, zonder wachten of herhalen.
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { writeIFC, type WriteIFCInput } from '@/services/ifc/ifcWriter';
import { readIFC } from '@/services/ifc/ifcReader';
import type { IfcSource } from '@/services/ifc/foreign/ifcSource';
import { planningCanon } from '@/services/ifc/foreign/planningCanon';
import { StepIndex } from '@/services/ifc/foreign/stepScanner';
import { prepareIfcWrite, MergeNeedsPhase2Error } from '@/services/ifc/foreign/mergeWriter';
import { handleIfcSaveRequest, WorkerMirrors } from '@/services/ifc/saveWorker/ifcSaveProtocol';
import { prepareIfcOutput } from '@/state/prepareIfcOutput';
import { buildWriteIFCInput } from '@/state/ifcSaveInput';
import { openInStore, lengthen, lengthenedTask, storeEdit } from './ifcAppRoute';
import { mergeProblems, openForeignRaw } from './ifcMergeKern';
import { installDeterminism } from './ifcPariteitKern';
import { checkVoltooid } from './checkKit';

const root = join(dirname(fileURLToPath(import.meta.url)), '../..');
const RealDate = Date, realRandom = Math.random;
const BASE = RealDate.UTC(2026, 10, 14, 11, 11, 48);
const reseed = installDeterminism();
let now = BASE, boundary = Infinity, canons = 0, oracleCanons = 0;
// De klok telt de ene datumingang van iedere canon, zowel op de basis als na de reparatie.
// Ook de vaste datum heeft een constructor; de overige datumconversies tellen niet mee.
class Clock extends RealDate {
  constructor(...args: unknown[]) {
    const stack = !args.length || args[0] === '1970-01-01T00:00:00.000Z' ? new Error().stack ?? '' : '';
    if (stack.includes('at planningCanon (') &&
      ((!args.length && stack.includes('at writeIfcParts (')) || stack.split('\n')[2]?.includes('at writeIFCForComparison ('))) {
      if (stack.includes('at compareReopenedOutput (')) oracleCanons++;
      if (++canons >= boundary) now = BASE + 1000;
    }
    if (args.length) super(...args as [number]); else super(now);
  }
  static now() { return now; }
}
globalThis.Date = Clock as DateConstructor;
const modes = ['vast', 'eerste-grens', 'laatste-grens', 'milliseconde', 'uur'] as const;
type Mode = typeof modes[number];
function clock(mode: Mode = 'vast') {
  canons = 0;
  oracleCanons = 0;
  boundary = mode === 'eerste-grens' ? 2 : mode === 'laatste-grens' ? 4 : Infinity;
  now = BASE + (mode === 'milliseconde' ? 1 : mode === 'uur' ? 3600000 : 0);
}
const sha = (data: Uint8Array | string) => createHash('sha256').update(data).digest('hex');
function identical(output: Uint8Array, source: Uint8Array) {
  assert.equal(output.length, source.length, 'de bronlengte blijft exact');
  assert.equal(sha(output), sha(source), 'de bronbytes blijven exact');
}
function realWriteClock(output: Uint8Array | string) {
  const text = typeof output === 'string' ? output : new TextDecoder().decode(output);
  assert(!text.includes('1970-01-01T00:00:00'), 'de vergelijkingsdatum lekt niet naar uitvoer');
  assert(!/=IFCOWNERHISTORY\([^\n]*,0\);/.test(text), 'ook de owner history houdt de echte schrijfklok');
}
let passed = 0, failed = 0;
async function check(name: string, action: () => void | Promise<void>) {
  try { await action(); passed++; console.log(`OK ${name}`); }
  catch (error) { failed++; console.error(`XX ${name}: ${String(error).slice(0, 1200)}`); }
}
async function outcome(input: WriteIFCInput, source: IfcSource) {
  try {
    const prepared = await prepareIfcWrite(input, source);
    const bytes = prepared.bytes;
    realWriteClock(bytes);
    return { kind: 'geschreven', bytes } as const;
  } catch (error) {
    if (!(error instanceof MergeNeedsPhase2Error)) throw error;
    return { kind: 'geweigerd', reasons: [...new Set(error.cases.map(c => c.kind))].sort() } as const;
  }
}

try {
  const own = new Uint8Array(readFileSync(join(root, 'tests/fixtures/ifc-foreign/eigen-plus-model.ifc')));
  const office = readFileSync(join(root, 'public/examples/03-kantoorgebouw-zuidas.ifc'), 'utf8');
  const wall = [
    "#90001=IFCORGANIZATION($,'Arch',$,$,$);", "#90002=IFCAPPLICATION(#90001,'1','Revit','RVT');",
    "#90003=IFCPERSON($,'Ontwerper',$,$,$,$,$,$);", '#90004=IFCPERSONANDORGANIZATION(#90003,#90001,$);',
    '#90005=IFCOWNERHISTORY(#90004,#90002,$,.ADDED.,$,$,$,1);',
    "#90006=IFCWALL('2O2Fr$t4X7Zf8NOew3FLOX',#90005,'Wand',$,$,$,$,$,$);",
  ].join('\n');
  const at = office.lastIndexOf('ENDSEC;');
  const withWall = new TextEncoder().encode(`${office.slice(0, at)}${wall}\n${office.slice(at)}`);
  const fixtures = [
    ['eigen-plus-model', own], ['kantoor-plus-wand', withWall],
    ['latin1', new Uint8Array(readFileSync(join(root, 'tests/fixtures/ifc-foreign/latin1.ifc')))],
  ] as const;
  for (const [name, bytes] of fixtures) {
    clock(); reseed(0x804);
    const { store } = await openInStore(bytes, `${name}.ifc`);
    const state = store.getState(), source = state.ifcSource!;
    assert(source?.foreign, `${name}: echte vreemde bytes-openroute`);
    const input = buildWriteIFCInput(state, 'merge');
    for (const mode of modes) await check(`${name}: onbewerkt / ${mode}`, async () => {
      clock(mode);
      identical((await prepareIfcWrite(input, source)).bytes, bytes);
      assert.equal(canons, 4, 'ook de laatste twee canons zijn doorlopen');
      clock(mode);
      const output = await prepareIfcOutput(state, input);
      assert(output.prepared);
      identical(output.prepared.bytes, bytes);
      assert.equal(canons, 4);
    });
    await check(`${name}: onbewerkt met geverifieerde openingsscan`, async () => {
      clock();
      const document = 'klokproef', mirrors = new WorkerMirrors();
      await handleIfcSaveRequest({ id: 1, scanOpen: bytes }, mirrors);
      await handleIfcSaveRequest({ id: 2, bindOpening: { document, source, opening: 1 } }, mirrors);
      assert.equal(mirrors.sourceScans.get(document)?.sha256, source.sha256);
      clock('eerste-grens');
      const cache = StepIndex.prototype.cachePlanningArgs;
      let productionIndexes = 0, oracleIndexes = 0;
      StepIndex.prototype.cachePlanningArgs = function(classes) {
        if (new Error().stack?.includes('at checkUnchangedInOracle (')) oracleIndexes++;
        else productionIndexes++;
        cache.call(this, classes);
      };
      try {
        const { response } = await handleIfcSaveRequest({ id: 3, job: { kind: 'merge', document, input, source, checkRename: true } }, mirrors);
        assert.ok('result' in response && response.result.kind === 'merge-unchanged');
      } finally { StepIndex.prototype.cachePlanningArgs = cache; }
      assert.equal(productionIndexes, 1, 'productie gebruikt de openingsindex en indexeert de bytes niet opnieuw');
      assert.equal(canons - oracleCanons, 2, 'de productieroute vergelijkt alleen de oorspronkelijke en actuele planning');
      assert.equal(oracleIndexes, globalThis.__OPS_IFC_FIRST_SAVE_ORACLE__ ? 1 : 0);
      assert.equal(oracleCanons, globalThis.__OPS_IFC_FIRST_SAVE_ORACLE__ ? 2 : 0);
    });
    clock('milliseconde');
    const edits: [string, WriteIFCInput][] = [
      ['duur', await lengthen(input, lengthenedTask(input).id)],
      ['taak-erbij', await storeEdit(input, s => { s.addTask({ name: 'Kloktaak', position: { anchorId: lengthenedTask(input).id, where: 'below' } }, { phaseAssignments: 'move', answered: true }); })],
      ['projectnaam', await storeEdit(input, s => { s.setProject({ name: 'Echte projectwijziging' }); })],
    ];
    for (const [edit, changed] of edits) {
      clock();
      const reference = await outcome(changed, source);
      for (const mode of modes) await check(`${name}: ${edit} / ${mode}`, async () => {
        assert.notEqual(planningCanon(changed), planningCanon(input), 'echte bewerking telt mee');
        if (edit === 'projectnaam') assert.notEqual(changed.project.modifiedAt, input.project.modifiedAt, 'de echte projectactie wijzigt modifiedAt');
        if (name !== 'latin1' && edit === 'duur') assert.equal(reference.kind, 'geschreven', 'de gewone duuractie blijft schrijven');
        clock(mode);
        const actual = await outcome(changed, source);
        assert.equal(actual.kind, reference.kind);
        if (actual.kind === 'geweigerd' && reference.kind === 'geweigerd') assert.deepEqual(actual.reasons, reference.reasons);
        if (actual.kind === 'geschreven') {
          assert.notEqual(sha(actual.bytes), sha(bytes), 'bewerkt gaat door de merge');
          assert.deepEqual(mergeProblems(bytes, actual.bytes), []);
        }
      });
    }
    await check(`${name}: gewijzigde projecttijdstempel blijft meetellen`, () => {
      const changed = structuredClone(input);
      changed.project.modifiedAt = new RealDate(BASE + 3600000).toISOString();
      assert.notEqual(planningCanon(changed), planningCanon(input));
    });
  }

  await check('drie opslagscenario\'s schrijven en heropenen echt (modifiedAt, lege planstart, baseline zonder datum)', async () => {
    const zorg = readFileSync(join(root, 'public/examples/08-zorgcentrum-de-linde.ifc'), 'utf8');
    const atZ = zorg.lastIndexOf('ENDSEC;');
    const zorgWand = new TextEncoder().encode(`${zorg.slice(0, atZ)}${wall}\n${zorg.slice(atZ)}`);
    const latin1 = new Uint8Array(readFileSync(join(root, 'tests/fixtures/ifc-foreign/latin1.ifc')));
    const browser = globalThis as unknown as { document?: Document };
    const previousDocument = browser.document;
    browser.document ??= {} as Document;
    const create = URL.createObjectURL, revoke = URL.revokeObjectURL;
    const element = document.createElement, body = document.body;
    const doc = document as unknown as Record<string, unknown>;
    let downloaded: Blob | undefined;
    let downloadTeller = 0;
    URL.createObjectURL = blob => { downloaded = blob as Blob; downloadTeller++; return 'blob:opslag'; };
    URL.revokeObjectURL = () => {};
    doc.createElement = () => ({ style: {}, click() {}, remove() {} });
    doc.body = { appendChild() {} };
    type Store = Awaited<ReturnType<typeof openInStore>>['store'];
    const echteOpslag = async (store: Store) => {
      const tellerVoor = downloadTeller;
      await store.getState().saveFileAs();
      const blob = downloaded;
      assert(downloadTeller > tellerVoor && blob !== undefined, 'de echte downloadroute gaf bytes');
      return new Uint8Array(await blob.arrayBuffer());
    };
    const heropenEnHerschrijf = async (name: string, saved: Uint8Array) => {
      const { store: heropend } = await openInStore(saved, `${name}-heropend.ifc`);
      const opnieuw = await echteOpslag(heropend);
      realWriteClock(opnieuw);
      identical(opnieuw, saved);
      return heropend;
    };
    try {
      for (const [name, bytes] of [['zorgcentrum-plus-wand', zorgWand], ['latin1', latin1]] as const) {
        clock();
        let { store } = await openInStore(bytes, `${name}.ifc`);
        const task = lengthenedTask(buildWriteIFCInput(store.getState(), 'merge'));
        store.getState().updateTask(task.id, { time: { ...task.time, scheduleDuration: task.time.scheduleDuration + 1 } });
        const langereDuur = store.getState().tasks.find(t => t.id === task.id)!.time.scheduleDuration;
        assert(langereDuur > task.time.scheduleDuration, 'de duurwijziging maakt de taak langer');
        const metNaam = (s: Store, naam: string) => s.getState().tasks.filter(t => t.name === naam);
        let saved = await echteOpslag(store);
        store = await heropenEnHerschrijf(name, saved);
        assert.equal(metNaam(store, task.name).length, 1, 'de verlengde taak staat er na het eerste heropenen precies één keer');
        assert.equal(metNaam(store, task.name)[0].time.scheduleDuration, langereDuur, 'de langere duur overleeft opslaan en heropenen');
        const anker = metNaam(store, task.name)[0].id;
        store.getState().addTask({ name: 'Kloktaak na heropenen', position: { anchorId: anker, where: 'below' } },
          { phaseAssignments: 'move', answered: true });
        saved = await echteOpslag(store);
        store = await heropenEnHerschrijf(name, saved);
        assert.equal(metNaam(store, 'Kloktaak na heropenen').length, 1, 'de toegevoegde taak staat er na het tweede heropenen precies één keer');
        assert.equal(metNaam(store, task.name)[0].time.scheduleDuration, langereDuur, 'de langere duur staat er na het tweede heropenen nog');
        const modifiedAtVoorHernoeming = store.getState().project.modifiedAt;
        clock('uur');
        store.getState().setProject({ name: 'Echte projectwijziging na heropenen' });
        const modifiedAtNaHernoeming = store.getState().project.modifiedAt;
        assert.notEqual(modifiedAtNaHernoeming, modifiedAtVoorHernoeming, 'de hernoeming op de verschoven klok wijzigt modifiedAt');
        store.setState(s => { s.project.startDate = ''; s.project.endDate = ''; });
        store.getState().saveBaseline('Klokbaseline');
        store.setState(s => { if (s.baselines?.length) s.baselines[0].createdAt = ''; });
        clock('milliseconde');
        saved = await echteOpslag(store);
        clock('laatste-grens');
        const heropend = await heropenEnHerschrijf(name, saved);
        const changed = buildWriteIFCInput(heropend.getState(), 'merge');
        assert.equal(changed.project.modifiedAt, modifiedAtNaHernoeming, 'heropenen onder een andere klok bewaart exact de opgeslagen modifiedAt');
        assert.equal(changed.project.startDate, '', 'lege planstart overleeft schrijven en heropenen');
        assert.equal(changed.baselines![0].createdAt, '', 'baseline zonder aanmaakdatum overleeft schrijven en heropenen');
      }
    } finally {
      URL.createObjectURL = create; URL.revokeObjectURL = revoke;
      doc.createElement = element; doc.body = body;
      if (!previousDocument) delete browser.document;
    }
  });

  await check('terugval is per ontbrekend projectveld; gewoon openen houdt zijn klok', () => {
    clock();
    const original = readIFC(office).project;
    const fallback = { createdAt: '2040-01-02T03:04:05.000Z', modifiedAt: '2041-02-03T04:05:06.000Z' };
    for (const [property, field, present] of [
      ['CreatedAt', 'createdAt', 'modifiedAt'], ['ModifiedAt', 'modifiedAt', 'createdAt'],
    ] as const) {
      const missing = office.replace(`'${property}'`, `'Ontbrekend${property}'`);
      assert.notEqual(missing, office);
      clock('milliseconde');
      const ordinary = readIFC(missing).project;
      assert.equal(ordinary[field], new RealDate(BASE + 1).toISOString());
      const reread = readIFC(missing, {}, { projectTimestampFallback: fallback }).project;
      assert.equal(reread[field], fallback[field]);
      assert.equal(reread[present], original[present], 'opgeslagen waarde wint van de terugval');
    }
  });

  await check('echte opgeslagen projectdatums blijven leidend bij de herlezing', async () => {
    clock();
    const { store } = await openInStore(own);
    const input = buildWriteIFCInput(store.getState(), 'merge');
    for (const field of ['CreatedAt', 'ModifiedAt'] as const) {
      const original = new TextDecoder().decode(own);
      const tampered = original.replace(new RegExp(`'${field}',\\$,IFCTEXT\\('[^']*'\\)`), `'${field}',$,IFCTEXT('2031-02-03T04:05:06.000Z')`);
      assert.notEqual(tampered, original, `${field}: de uitvoer is werkelijk gemuteerd`);
      const { store: reread } = await openInStore(new TextEncoder().encode(tampered));
      // Ongewijzigde-byte-uitvoer met een andere opgeslagen datum: de scan/kaart is geldig,
      // maar de vaste herlezing moet het verschil met de oorspronkelijke planning zien.
      const source = { ...reread.getState().ifcSource!, opened: input };
      await assert.rejects(() => prepareIfcWrite(input, source), (e: unknown) =>
        e instanceof MergeNeedsPhase2Error && e.cases.some(c => c.kind === 'planning-na-openen'));
    }
  });

  await check('lege planstart en baseline zonder eigen datum hebben dezelfde vergelijkingsklok', async () => {
    clock();
    const { store } = await openInStore(own);
    store.getState().saveBaseline('Klokbaseline');
    const input = structuredClone(buildWriteIFCInput(store.getState(), 'merge'));
    input.tasks = []; input.sequences = []; input.assignments = [];
    input.project.startDate = ''; input.project.endDate = '';
    input.baselines![0].createdAt = '';
    const before = planningCanon(input);
    clock('uur');
    assert.equal(planningCanon(input), before);
    input.baselines![0].createdAt = '2032-03-04T05:06:07.000Z';
    assert.notEqual(planningCanon(input), before, 'een echte baseline-aanmaakdatum telt wel mee');
  });

  // Gemeten op basis 648a75c0db458ff1f274da8b7c8ffeba1a2054aa, dezelfde invoer,
  // klok BASE, TZ=Europe/Amsterdam en seed 0x804. Referentie wordt nooit tijdens de check gemaakt.
  const writerReference: { name: string; bytes: number; sha256: string }[] = [
  {
    "name": "03-kantoorgebouw-zuidas.ifc",
    "bytes": 86375,
    "sha256": "730410007944b6f0d10a82ac8a5c81ee013958b4879f4f64f999520f78cd8718"
  },
  {
    "name": "10-villa-wassenaar.ifc",
    "bytes": 59137,
    "sha256": "5a2c4c53997e172af8a71d2e70aed83c04fa66d048ee848aad6e94f5c16cbf09"
  },
  {
    "name": "showcase-verbouwing-eengezinswoning.ifc",
    "bytes": 32622,
    "sha256": "62b90d8aaade89669c2a4f75f47dcf280be241b81c2e3980a2609d120c33ebb8"
  }
];
  for (const row of writerReference) await check(`gewone writer bytegelijk aan basis: ${row.name}`, async () => {
    const zone = process.env.TZ; process.env.TZ = 'Europe/Amsterdam';
    try {
      clock(); reseed(0x804);
      const input = readIFC(readFileSync(join(root, 'public/examples', row.name), 'utf8'));
      const output = writeIFC(input);
      assert.equal(Buffer.byteLength(output), row.bytes);
      assert.equal(sha(output), row.sha256);
      realWriteClock(output);
      const { store } = await openInStore(new TextEncoder().encode(output));
      assert.equal(store.getState().ifcSource, null, 'de app houdt van een gewone planning geen bron vast');
      const source = (await openForeignRaw(new TextEncoder().encode(output))).ifcSource!;
      const prepared = await prepareIfcWrite(buildWriteIFCInput(store.getState(), 'merge'), source);
      realWriteClock(prepared.bytes);
      const regular = await prepareIfcOutput(store.getState(), buildWriteIFCInput(store.getState(), 'merge'));
      assert.equal(typeof regular.content, 'string'); realWriteClock(regular.content!);
    } finally { if (zone === undefined) delete process.env.TZ; else process.env.TZ = zone; }
  });

  await check('Download en nieuwe siteversie bevatten uitsluitend de echte schrijfklok', async () => {
    clock();
    const { store } = await openInStore(own);
    const state = store.getState(), task = lengthenedTask(buildWriteIFCInput(state, 'merge'));
    state.updateTask(task.id, { time: { ...task.time, scheduleDuration: task.time.scheduleDuration + 1 } });
    const browser = globalThis as unknown as { document?: Document };
    const previousDocument = browser.document;
    browser.document ??= {} as Document;
    const create = URL.createObjectURL, revoke = URL.revokeObjectURL;
    const element = document.createElement, body = document.body;
    let downloaded: Blob | undefined, version: Blob | undefined;
    URL.createObjectURL = blob => { downloaded = blob as Blob; return 'blob:klok'; };
    URL.revokeObjectURL = () => {};
    const doc = document as unknown as Record<string, unknown>;
    doc.createElement = () => ({ style: {}, click() {}, remove() {} });
    doc.body = { appendChild() {} };
    const win = window as unknown as Record<string, unknown>;
    try {
      clock('uur');
      await store.getState().saveFileAs();
      assert(downloaded, 'de echte downloadroute heeft bytes');
      const output = new Uint8Array(await downloaded.arrayBuffer());
      realWriteClock(output); assert.notEqual(sha(output), sha(own));
      win.openaecHost = { storage: {
        list: async () => [], versions: async () => [],
        open: async () => ({ file: { id: 'klokbestand', name: 'klok.ifc', version: 'v1' }, data: own }),
        save: async (request: { data: Blob }) => { version = request.data; return { id: 'klokbestand', name: 'klok.ifc', version: 'v2' }; },
      } };
      store.setState(s => {
        s.filePath = null; s.fileHandle = null; s.siteFileId = 'klokbestand'; s.siteFileVersion = 'v1';
        s.foreignSourceMark = { ...s.foreignSourceMark!, filePath: null, siteFileId: 'klokbestand' };
      });
      await store.getState().saveFile();
      assert(version, 'de echte siteversieroute heeft bytes');
      realWriteClock(new Uint8Array(await version.arrayBuffer()));
    } finally {
      URL.createObjectURL = create; URL.revokeObjectURL = revoke;
      doc.createElement = element; doc.body = body; delete win.openaecHost;
      if (!previousDocument) delete browser.document;
    }
  });
} finally { globalThis.Date = RealDate; Math.random = realRandom; }
console.log(`IFC-klok: ${passed} proeven geslaagd, ${failed} fouten`);
if (failed) process.exitCode = 1;
checkVoltooid();
