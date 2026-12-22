import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { openIfc, openIfcBytes } from '@/core';
import { prepareIfcWrite } from '@/services/ifc/foreign/mergeWriter';
import { IfcParseError } from '@/services/ifc/ifcErrors';
import { readIFC } from '@/services/ifc/ifcReader';
import { writeIFC } from '@/services/ifc/ifcWriter';
import { scanForeignTargetBlob, scanForeignTargetBytes, scanForeignTargetBytesAsync, textWriteCheck } from '@/services/ifc/foreign/targetForeignScan';
import { scanTargetBlob, scanTargetBytes } from '@/services/ifc/foreign/targetModelVerdict';
import { stepTextCoding } from '@/services/ifc/stepTextCoding';
import { unescapeStepQuotes } from '@/services/ifc/stepLexical';
import { decodeStepText } from '@/services/ifc/stepText';
import { cloneDomain } from './ifcMergeKern';
import { openInStore } from './ifcAppRoute';
import { installDeterminism } from './ifcPariteitKern';
import { installNodeFileIpc } from './nodeFileIpc';
import { RecoveryDeltaTracker } from '@/services/recovery/recoveryDelta';
import { runRecoveryTick } from '@/services/recovery/recoverySnapshot';
import { registerRecoveryFlush } from '@/services/recovery/recoveryFlush';
import { recoverySourceDocument } from '@/state/recoverySourceDocument';
import { checkVoltooid } from './checkKit';

const root = join(dirname(fileURLToPath(import.meta.url)), '../..');
installDeterminism();
const text = (name: string) => readFileSync(join(root, name), 'utf8');
const encode = (content: string) => new TextEncoder().encode(content);
const withLines = (content: string, lines: readonly string[]) => {
  const end = content.lastIndexOf('ENDSEC;');
  return content.slice(0, end) + lines.join('\n') + '\n' + content.slice(end);
};
const swap = (content: string, from: string, to: string) => {
  assert(content.includes(from), `de bron bevat ${from}`);
  return content.replace(from, () => to);
};

let passed = 0, failed = 0;
async function check(label: string, run: () => Promise<void>) {
  try { await run(); passed++; console.log(`OK ${label}`); }
  catch (error) { failed++; console.error(`XX ${label}`, error); }
}

type Opened = Awaited<ReturnType<typeof openInStore>>;
const open = (bytes: Uint8Array) => openInStore(bytes, 'plan.ifc');
const saveAs = async (o: Opened) => {
  const source = o.store.getState().ifcSource;
  return source ? (await prepareIfcWrite(cloneDomain(o.snapshot(o.store)), source)).bytes : encode(writeIFC(cloneDomain(o.snapshot(o.store))));
};
const readingNotices = (o: Opened) => o.store.getState().ui.notifications.filter(n => n.messageKey === 'notifications.ifcTextReadings');
const texts = (o: Opened) => {
  const s = o.store.getState();
  return {
    project: [s.project.name, s.project.description ?? ''],
    tasks: s.tasks.map(t => [t.name, t.description ?? '']),
    resources: s.resources.map(r => r.name),
    calendars: [s.calendar, ...s.calendars].map(c => c.name),
  };
};

const OPS_01_TAIL = "'Open Planner Studio 0.1','Open Planner Studio','');";
const VILLA = text('tests/planning/fixtures/oude-tags/v2026.7.7-urentaak-10-villa-wassenaar.ifc');
const VOORBEELD = text('tests/planning/fixtures/tekstcodering/v2026.9.0-voorbeeld-10-villa-wassenaar.ifc');
const NIEUW = text('tests/planning/fixtures/oude-tags/v2026.43.0-10-villa-wassenaar.ifc');
const SHARE = String.raw`\\server\share\tekening.pdf`;
const SHARE_STANDARD = String.raw`\server\share\tekening.pdf`;
const PAD_S = String.raw`C:\S\ `;
const BOMEN = "#44=IFCTASK('$F5XyziXjNzN3PA$1zGNM9',#6,'Bomen beschermen','$'";
const START = "#46=IFCTASK('ujR1g$1P1htzNPkXgryZrv',#6,'Start bouw','$'";
const BOMEN_SHARE = `#44=IFCTASK('$F5XyziXjNzN3PA$1zGNM9',#6,'Bomen beschermen','${SHARE}'`;
const RONDE_15_SHARE = swap(VILLA, BOMEN, BOMEN_SHARE);
const RONDE_15 = swap(RONDE_15_SHARE, START, `#46=IFCTASK('ujR1g$1P1htzNPkXgryZrv',#6,'Start bouw','${PAD_S}'`);
const descriptionOf = (o: Opened, name: string) => o.store.getState().tasks.find(t => t.name.startsWith(name))?.description;
const otherHeader = (content: string) => swap(content, OPS_01_TAIL, "'Autodesk Revit 2026','Autodesk Revit','');");

await check('classificatie: alle oude-tags-fixtures volgen hun IFCAPPLICATION-versie', async () => {
  for (const name of ['v2026.7.2-woongebouw-nieuwbouw', 'v2026.7.7-urentaak-10-villa-wassenaar', 'v2026.7.12-data-showcase-verbouwing-eengezinswoning',
    'v2026.7.12-ohara-showcase-verbouwing-eengezinswoning', 'v2026.9.0-10-villa-wassenaar', 'v2026.9.0-17-cijfers-10-villa-wassenaar',
    'v2026.9.0-urentaak-10-villa-wassenaar', 'main-df9eafc7d-woongebouw-nieuwbouw']) {
    assert.equal(stepTextCoding(text(`tests/planning/fixtures/oude-tags/${name}.ifc`)), 'ops-0.1', name);
  }
  for (const name of ['v2026.43.0-10-villa-wassenaar', 'v2026.43.0-halve-dag-10-villa-wassenaar', 'v2026.43.0-urentaak-10-villa-wassenaar']) {
    assert.equal(stepTextCoding(text(`tests/planning/fixtures/oude-tags/${name}.ifc`)), 'standaard', name);
  }
});

await check(`ronde 15: v2026.7.7 met een netwerkpad en C:\\S\\: openen, hernoemen, Opslaan als en heropenen houden de tekst`, async () => {
  const opened = await open(encode(RONDE_15));
  assert.deepEqual([descriptionOf(opened, 'Bomen beschermen'), descriptionOf(opened, 'Start bouw')], [SHARE, PAD_S], 'na openen: letterlijk');
  assert.equal(opened.store.getState().ifcSource, null, 'een gewone IFC houdt geen bron vast, zoals main');
  assert.deepEqual(readingNotices(opened), [], 'geen melding');
  const id = opened.store.getState().tasks.find(t => t.name === 'Bomen beschermen')!.id;
  opened.store.getState().updateTask(id, { name: 'Bomen beschermen R' });
  const first = await saveAs(opened);
  assert.equal(stepTextCoding(first), 'standaard', 'de kopie is 0.2');
  const back = await open(first);
  assert.deepEqual([descriptionOf(back, 'Bomen beschermen R'), descriptionOf(back, 'Start bouw')], [SHARE, PAD_S],
    `na Opslaan als en heropenen`);
  assert.deepEqual(readingNotices(back), [], `geen melding na heropenen`);
  const second = await saveAs(back);
  const again = await open(second);
  assert.deepEqual([descriptionOf(again, 'Bomen beschermen R'), descriptionOf(again, 'Start bouw')], [SHARE, PAD_S],
    `na een tweede opslag`);
});

await check(`voorbeeld uit public/examples van v2026.9.0: elke tekst blijft gelijk na openen, hernoemen, opslaan en heropenen`, async () => {
  assert.equal(stepTextCoding(VOORBEELD), 'ops-0.1');
  const opened = await open(encode(VOORBEELD));
  const before = texts(opened);
  assert(before.calendars.length > 0 && before.tasks.length > 10, 'het voorbeeld heeft taken en kalenders');
  const sourceTexts = new Set([...VOORBEELD.matchAll(/'((?:[^']|'')*)'/g)].map(m => m[1].replace(/''/g, "'")));
  for (const [name, description] of before.tasks) assert(sourceTexts.has(name) && (description === '' || sourceTexts.has(description)), `letterlijk: ${name}`);
  assert.deepEqual(readingNotices(opened), []);
  const first = opened.store.getState().tasks[1];
  opened.store.getState().updateTask(first.id, { name: `${first.name} R` });
  const renamed = texts(opened);
  const saved = await saveAs(opened);
  const back = await open(saved);
  assert.deepEqual(texts(back), renamed, `heropend`);
  assert.deepEqual(texts(await open(await saveAs(back))), renamed, `na een tweede opslag`);
});

const GEMENGD = otherHeader(RONDE_15_SHARE);
const WANT_READINGS = [
  { record: '#44', field: 4, standard: SHARE_STANDARD, literal: SHARE },
];
await check(`gemengd: 0.1-inhoud onder de kop van een ander programma: standaard lezen en een melding per afwijkende tekst`, async () => {
  assert.equal(stepTextCoding(GEMENGD), 'gemengd');
  const parsed = readIFC(GEMENGD);
  assert.deepEqual(parsed.ifcTextReadings, WANT_READINGS, 'de lezer noemt #44 met beide lezingen');
  const opened = await open(encode(GEMENGD));
  assert.equal(descriptionOf(opened, 'Bomen beschermen'), SHARE_STANDARD, 'standaard STEP');
  const notices = readingNotices(opened);
  assert.equal(notices.length, 1, 'één melding');
  assert.deepEqual([notices[0].severity, notices[0].sticky, notices[0].params?.count], ['info', true, 1]);
  assert.deepEqual(notices[0].detailLines?.map(l => l.params), WANT_READINGS);
});

await check('gemengd: de kern geeft OPS_01_TEXT_AMBIGUOUS met het record en beide lezingen, via tekst en bytes', async () => {
  const content = GEMENGD;
  for (const doc of [await openIfc(content), await openIfcBytes(encode(content))]) {
    const warnings = doc.openWarnings.filter(w => w.code === 'OPS_01_TEXT_AMBIGUOUS');
    assert.deepEqual(warnings, [{ code: 'OPS_01_TEXT_AMBIGUOUS', ids: ['#44'],
      detail: `#44 4: ${JSON.stringify(SHARE_STANDARD)} / ${JSON.stringify(SHARE)}` }]);
    assert.deepEqual(doc.schedule().warnings.filter(w => w.code === 'OPS_01_TEXT_AMBIGUOUS'), warnings, 'schedule() houdt de waarschuwing');
  }
});

await check(`0.2: v2026.43.0 met een backslash: standaard, geen melding, gelijk aan de lezer zonder classificatie`, async () => {
  const content = swap(NIEUW, "'Protect trees',$,", `'Protect trees','${SHARE}',`);
  assert.equal(stepTextCoding(content), 'standaard');
  const parsed = readIFC(content);
  assert.equal(parsed.ifcTextReadings, undefined);
  assert.equal(parsed.tasks.find(t => t.name === 'Protect trees')?.description, SHARE_STANDARD);
  const opened = await open(encode(content));
  assert.equal(descriptionOf(opened, 'Protect trees'), SHARE_STANDARD);
  assert.deepEqual(readingNotices(opened), []);
});

const VREEMDE_PSET = withLines(RONDE_15_SHARE, ["#9001=IFCPROPERTYSINGLEVALUE('Bron',$,IFCLABEL('extern'),$);",
  "#9002=IFCPROPERTYSET('0bonsaipsetxxxxxxxxxxx',#6,'Bonsai_Extra',$,(#9001));",
  "#9003=IFCRELDEFINESBYPROPERTIES('0bonsairelxxxxxxxxxxxx',#6,$,$,(#44),#9002);"]);
await check('besluit 5: 0.1-kop met een vreemde pset zonder applicatie: de scan ziet een vreemd deel, dus gemengd: bron, standaard gelezen, #44 in de melding, opslaan en heropenen houden de normlezing', async () => {
  assert.equal(stepTextCoding(VREEMDE_PSET), 'ops-0.1', 'zonder scan wijst niets in het bestand op een ander programma');
  const opened = await open(encode(VREEMDE_PSET));
  assert.equal(opened.store.getState().ifcSource?.foreign, true, 'de bytes-route bewaart het vreemde deel');
  assert.equal(descriptionOf(opened, 'Bomen beschermen'), SHARE_STANDARD);
  assert.deepEqual(readingNotices(opened).map(n => n.detailLines?.map(l => l.params)), [WANT_READINGS]);
  opened.store.getState().updateTask(opened.store.getState().tasks.find(t => t.name === 'Bomen beschermen')!.id, { name: 'Bomen beschermen R' });
  const saved = await saveAs(opened);
  assert(new TextDecoder().decode(saved).includes("'Bonsai_Extra'"), 'de vreemde pset blijft staan');
  assert.equal(descriptionOf(await open(saved), 'Bomen beschermen R'), SHARE_STANDARD, `heropend`);
});

const TWEEDE_DATA = (() => {
  const end = VILLA.lastIndexOf('END-ISO-10303-21;');
  return VILLA.slice(0, end) + "DATA;\n#9001= /* wand */ IFCWALL('0abcdefghijkmnopqrstuv',$,'Wand',$,$,$,$,$,$);\nENDSEC;\n" + VILLA.slice(end);
})();
await check('bevinding 1: dezelfde wand: de wand blijft in het opgeslagen bestand', async () => {
  const opened = await open(encode(TWEEDE_DATA));
  assert.equal(opened.store.getState().ifcSource?.foreign, true);
  assert.equal(opened.store.getState().tasks.length, 47);
  assert(new TextDecoder().decode(await saveAs(opened)).includes("'Wand'"), 'de wand staat in de uitvoer');
});

const GRENS = withLines(swap(VILLA, BOMEN, String.raw`#44=IFCTASK('$F5XyziXjNzN3PA$1zGNM9',#6,'Bomen beschermen','C:\S\'`),
  ["#9001=IFCAPPLICATION(#4,'2026','Revit','REVIT');"]);
const PAD_GRENS = 'C:\\S\\';
await check(`ronde 2, bevinding 2: hetzelfde gemengde bestand: na een bewerking van de projectomschrijving schrijft Opslaan als, heropenen geeft 47 taken en een tweede opslag schrijft ook`, async () => {
  const opened = await open(encode(GRENS));
  opened.store.getState().setProject({ description: 'Nieuwe omschrijving' });
  const saved = await saveAs(opened);
  assert.equal(opened.store.getState().ifcSource?.foreign, true, 'de merge-route');
  assert(new TextDecoder().decode(saved).includes(String.raw`'Bomen beschermen','C:\S\'`), 'de ongewijzigde tekst gaat byte-gelijk mee');
  const back = await open(saved);
  assert.equal(back.store.getState().tasks.length, 47, `heropend`);
  assert.equal(descriptionOf(back, 'Bomen beschermen'), PAD_GRENS, `heropend`);
  assert.equal(back.store.getState().project.description, 'Nieuwe omschrijving');
  back.store.getState().setProject({ description: 'Tweede omschrijving' });
  const again = await open(await saveAs(back));
  assert.equal(again.store.getState().tasks.length, 47, `tweede opslag`);
  assert.equal(again.store.getState().project.description, 'Tweede omschrijving');
});

const ONEIL = swap(GRENS, "FILE_NAME('Villa", "FILE_NAME('O'NeilVilla");
await check(`ronde 2, bevinding 1: gemengd met C:\\S\\ en O'Neil onontsnapt in de oude kop: alle 47 taken openen, opslaan en heropenen`, async () => {
  assert.equal(stepTextCoding(ONEIL), 'gemengd');
  const opened = await open(encode(ONEIL));
  assert.equal(opened.store.getState().tasks.length, 47, 'alle taken');
  assert.equal(descriptionOf(opened, 'Bomen beschermen'), PAD_GRENS);
  const lines = readingNotices(opened)[0]?.detailLines ?? [];
  assert(lines.some(l => l.params?.record === '#44' && l.params?.field === 4), JSON.stringify(lines));
  const saved = await saveAs(opened);
  const back = await open(saved);
  assert.equal(back.store.getState().tasks.length, 47, `heropend`);
  assert.equal(descriptionOf(back, 'Bomen beschermen'), PAD_GRENS, `heropend`);
});
const KAPOT = withLines(GRENS, ["#9002=IFCTASK('0kapotkapotkapotkapot00',#6,'Kapot',$,$,$,$,$,$,$,$,$,$;"]);
await check('ronde 2, bevinding 1: geen lezing geeft volledige recordgrenzen (C:\\S\\ plus een kapot record): nooit een gedeeltelijke planning, ook niet via openen', async () => {
  assert.throws(() => readIFC(KAPOT), (e: unknown) => e instanceof IfcParseError && e.reason === 'onduidelijke-tekstgrenzen');
  let tasks: number | undefined;
  try { tasks = (await open(encode(KAPOT))).store.getState().tasks.length; } catch { tasks = undefined; }
  assert.equal(tasks, undefined, `openen weigert in plaats van ${tasks} taken te tonen`);
});

const STRUCTUUR_BRON = text('tests/planning/fixtures/ifc-arity-oude-writer.ifc');
const STRUCTUUR = withLines(swap(swap(STRUCTUUR_BRON, "#5=IFCAPPLICATION(#4,'0.2','Open Planner Studio','OPS');",
  "#5=IFCAPPLICATION(#4,'0.1','Open Planner Studio','OPS');"), '"description":"Ruwbouw","color":"#884400"', '"description":"C:\\\\Site","color":"#aabbcc"'), ["#9001=IFCAPPLICATION(#4,'2026','Revit','REVIT');"]);
const STRUCTUUR_RECORD = /^#\d+=(IFCPROPERTYSINGLEVALUE\('structure',.*)$/m.exec(STRUCTUUR)![1];
const unreadable = (o: Opened) => o.store.getState().ifcUnreadableJson?.flatMap(entry => entry.values.map(value => value.args.join(','))) ?? [];
await check(`bevinding 4: onleesbare activiteitscodestructuur: een losse bewerking houdt het origineel byte-gelijk en de melding blijft`, async () => {
  assert.equal(stepTextCoding(STRUCTUUR), 'gemengd');
  const opened = await open(encode(STRUCTUUR));
  assert.equal(unreadable(opened).length, 1, 'de structuur is onleesbaar en wordt gemeld');
  opened.store.getState().setProject({ description: 'Nieuwe omschrijving' });
  const saved = new TextDecoder().decode(await saveAs(opened));
  assert(saved.split('\n').some(line => line.endsWith(`=${STRUCTUUR_RECORD}`)), 'het origineel staat byte-gelijk in het bestand');
  assert.equal(saved.split('\n').filter(line => line.includes("IFCPROPERTYSINGLEVALUE('structure'")).length, 1, 'één structuurrecord');
  const back = await open(encode(saved));
  assert.equal(back.store.getState().project.description, 'Nieuwe omschrijving');
  assert.deepEqual(unreadable(back), unreadable(opened), `heropend: dezelfde onleesbare waarde`);
});
await check(`bevinding 4: dezelfde structuur: een expliciete wijziging van de codes vervangt het origineel`, async () => {
  const opened = await open(encode(STRUCTUUR));
  const type = opened.store.getState().activityCodeTypes[0];
  opened.store.getState().renameActivityCodeType(type.id, 'Fase R');
  const saved = new TextDecoder().decode(await saveAs(opened));
  assert(!saved.includes(STRUCTUUR_RECORD), 'het origineel is vervangen');
  const back = await open(encode(saved));
  assert.equal(back.store.getState().activityCodeTypes[0]?.name, 'Fase R');
  assert.deepEqual(unreadable(back), []);
});

const STRUCTUUR_CODES = /"activityCodeTypes":\[.*?\]\}\]/.exec(STRUCTUUR_RECORD)![0];
const NOTITIE_RECORD = String.raw`IFCPROPERTYSINGLEVALUE('Notes',$,IFCTEXT('[{"id":"n1","text":"C:\Site","done":false}]'),$)`;
const NOTITIE = withLines(VILLA, [`#9101=${NOTITIE_RECORD};`,
  "#9102=IFCPROPERTYSET('0opsnotitie10000000001',#6,'OPS_TaskNotes',$,(#9101));",
  "#9103=IFCRELDEFINESBYPROPERTIES('0opsnotitie20000000002',#6,$,$,(#44),#9102);",
  "#9001=IFCAPPLICATION(#4,'2026','Revit','REVIT');"]);
const notesOf = (o: Opened) => o.store.getState().tasks.find(t => t.name === 'Bomen beschermen')?.notes;
function desktopSaves(o: Opened) {
  const dir = mkdtempSync(join(tmpdir(), 'ops-tekstcodering-'));
  const ipc = installNodeFileIpc({ appDataDir: mkdtempSync(join(tmpdir(), 'ops-tekstcodering-appdata-')) });
  const tracker = new RecoveryDeltaTracker();
  const unregister = registerRecoveryFlush(async () => {
    const s = o.store.getState();
    await runRecoveryTick(tracker, s.activeDocumentId, s.getOpenDocumentPayloads().map(({ id, payload }) => recoverySourceDocument(id, payload)));
  });
  const win = window as unknown as { __TAURI_INTERNALS__: { invoke: (...args: unknown[]) => Promise<unknown> } };
  const invoke = win.__TAURI_INTERNALS__.invoke;
  let target = '';
  win.__TAURI_INTERNALS__.invoke = async (...args) => (args[0] === 'plugin:dialog|save' ? target : invoke(...args));
  const save = async (name?: string, existing?: Uint8Array): Promise<string> => {
    if (name) {
      target = join(dir, name);
      if (existing) writeFileSync(target, existing);
      await o.store.getState().saveFileAs();
    } else {
      assert.equal(await o.store.getState().saveFileForDocument(o.store.getState().activeDocumentId), true,
        `Ctrl+S slaagt: ${JSON.stringify(o.store.getState().ui.notifications.filter(n => n.severity === 'error').map(n => n.messageKey))}`);
    }
    const path = o.store.getState().filePath;
    assert(path, 'het document heeft een bestand');
    return readFileSync(path, 'utf8');
  };
  return { save, dispose: () => { unregister(); ipc.dispose(); } };
}
async function saveInStore(o: Opened, name: string): Promise<string> {
  const desktop = desktopSaves(o);
  try { return await desktop.save(name); } finally { desktop.dispose(); }
}
await check(`bevinding 5: onleesbare taaknotitie: een opgeslagen vervanging en daarna wissen brengt het oude record niet terug`, async () => {
  assert.equal(stepTextCoding(NOTITIE), 'gemengd');
  const opened = await open(encode(NOTITIE));
  assert.deepEqual(unreadable(opened), [NOTITIE_RECORD.slice('IFCPROPERTYSINGLEVALUE('.length, -1)], 'de notitie is onleesbaar en wordt gedragen');
  assert.equal(notesOf(opened), undefined);
  const id = opened.store.getState().tasks.find(t => t.name === 'Bomen beschermen')!.id;
  opened.store.getState().updateTask(id, { notes: [{ id: 'n2', text: 'Nieuwe notitie', done: false }] });
  const desktop = desktopSaves(opened);
  let second = '';
  try {
    const first = await desktop.save('notitie.ifc');
    assert(!first.includes(NOTITIE_RECORD), 'de eerste opslag schrijft de vervanging, niet het oude record');
    assert(first.includes('Nieuwe notitie'));
    assert.deepEqual(unreadable(opened), [], 'het document draagt het vervangen record niet meer');
    opened.store.getState().updateTask(id, { notes: undefined });
    second = await desktop.save();
  } finally { desktop.dispose(); }
  assert(!second.includes(NOTITIE_RECORD), 'het oude record komt niet terug');
  assert(!second.includes('Nieuwe notitie'), 'de gewiste vervanging is weg');
  const back = await open(encode(second));
  assert.deepEqual(unreadable(back), [], `heropend: geen onleesbare waarde`);
  assert.equal(notesOf(back), undefined);
});
await check(`bevinding 5: dezelfde notitie: een opslag zonder vervanging houdt het record en de melding`, async () => {
  const opened = await open(encode(NOTITIE));
  opened.store.getState().setProject({ description: 'losse bewerking' });
  const saved = await saveInStore(opened, 'los.ifc');
  assert(saved.split('\n').some(line => line.endsWith(`=${NOTITIE_RECORD};`)), 'het record staat byte-gelijk in het bestand');
  assert.equal(unreadable(opened).length, 1, 'het document draagt het record nog');
});

async function browserDownloads(run: (downloads: () => Promise<string[]>) => Promise<void>): Promise<void> {
  const previousDocument = Object.getOwnPropertyDescriptor(globalThis, 'document');
  const { createObjectURL, revokeObjectURL } = URL;
  const blobs: Promise<string>[] = [];
  Object.defineProperty(globalThis, 'document', { configurable: true, value: { createElement: () => ({ href: '', download: '', click() {} }) } });
  URL.createObjectURL = ((blob: Blob) => { blobs.push(blob.text()); return 'blob:ops'; }) as typeof URL.createObjectURL;
  URL.revokeObjectURL = (() => {}) as typeof URL.revokeObjectURL;
  try {
    await run(() => Promise.all(blobs));
  } finally {
    URL.createObjectURL = createObjectURL;
    URL.revokeObjectURL = revokeObjectURL;
    if (previousDocument) Object.defineProperty(globalThis, 'document', previousDocument);
    else Reflect.deleteProperty(globalThis, 'document');
  }
}
await check(`ronde 2, bevinding 3: onleesbare taaknotitie: browser-Opslaan als (download) met een vervanging, daarna wissen en weer Opslaan als: schrijft, zonder het oude record`, async () => {
  const opened = await open(encode(NOTITIE));
  const id = opened.store.getState().tasks.find(t => t.name === 'Bomen beschermen')!.id;
  await browserDownloads(async downloads => {
    opened.store.getState().updateTask(id, { notes: [{ id: 'n2', text: 'Nieuwe notitie', done: false }] });
    await opened.store.getState().saveFileAs();
    const first = await downloads();
    assert.equal(first.length, 1, 'de eerste download');
    assert(!first[0].includes(NOTITIE_RECORD) && first[0].includes('Nieuwe notitie'), 'de vervanging, niet het oude record');
    opened.store.getState().updateTask(id, { notes: undefined });
    await opened.store.getState().saveFileAs();
    const both = await downloads();
    const errors = opened.store.getState().ui.notifications.filter(n => n.severity === 'error').map(n => n.messageKey);
    assert.equal(both.length, 2, `de tweede download: ${JSON.stringify(errors)}`);
    assert(!both[1].includes(NOTITIE_RECORD), 'het oude record komt niet terug');
    assert(!both[1].includes('Nieuwe notitie'), 'de gewiste vervanging is weg');
    const back = await open(encode(both[1]));
    assert.deepEqual(unreadable(back), [], `heropend: geen onleesbare waarde`);
    assert.equal(notesOf(back), undefined);
  });
});

const structureRecord = (content: string) => content.split('\n').filter(line => line.includes("IFCPROPERTYSINGLEVALUE('structure'")).join('\n');
const VELDNAMEN = ['C:\\map\\', 'Fréquence ü 日本 😀', 'Alles: "\\\' ü'];
const structuur = (description: string) => {
  const content = swap(STRUCTUUR, '"description":"C:\\\\Site","color":"#aabbcc"', `"description":${description},"color":"#aabbcc"`);
  return { content, codes: /"activityCodeTypes":\[.*?\]\}\]/.exec(content)![0] };
};
const STRUCTUREN = [
  ['C:\\Site', { content: STRUCTUUR, codes: STRUCTUUR_CODES }, VELDNAMEN],
  ['C:\\Site\\ (eindigt op een backslash)', structuur('"C:\\\\Site\\\\"'), ['Quote "field"']],
  ['a\\"b (backslash-aanhalingsteken)', structuur('"a\\\\\\"b"'), ['Quote "field"']],
] as const;
for (const [omschrijving, { content, codes }, namen] of STRUCTUREN) {
  for (const name of namen) {
    await check(`ronde 3, bevinding 1: onleesbare activiteitscodestructuur met ${omschrijving}: veld ${JSON.stringify(name)} opslaan, heropenen, een tweede veld, opslaan en heropenen houdt de codes, hun kleur en de melding`, async () => {
      assert.equal(stepTextCoding(content), 'gemengd');
      await browserDownloads(async downloads => {
        const opened = await open(encode(content));
        assert.equal(unreadable(opened).length, 1, 'de structuur is onleesbaar en wordt gedragen');
        const names = opened.store.getState().customFieldDefs.map(d => d.name);
        opened.store.getState().addCustomField(name, 'text');
        await opened.store.getState().saveFileAs();
        const [first] = await downloads();
        assert(structureRecord(first).includes(codes), 'de eerste opslag houdt de codes byte-gelijk');
        const back = await open(encode(first));
        assert.deepEqual(back.store.getState().customFieldDefs.map(d => d.name), [...names, name], 'het eerste veld na heropenen');
        assert.equal(unreadable(back).length, 1, 'de melding na de eerste opslag');
        back.store.getState().addCustomField('Tweede veld', 'text');
        await back.store.getState().saveFileAs();
        const all = await downloads();
        const errors = back.store.getState().ui.notifications.filter(n => n.severity === 'error').map(n => n.messageKey);
        assert.equal(all.length, 2, `de tweede download: ${JSON.stringify(errors)}`);
        assert(structureRecord(all[1]).includes(codes), `de tweede opslag houdt de codes byte-gelijk: ${structureRecord(all[1])}`);
        const again = await open(encode(all[1]));
        assert.deepEqual(again.store.getState().customFieldDefs.map(d => d.name), [...names, name, 'Tweede veld'], `heropend: beide velden`);
        assert.equal(unreadable(again).length, 1, `heropend: de melding blijft`);
      });
    });
  }
}

const structureRecords = (content: string) => content.split('\n').filter(line => line.includes("IFCPROPERTYSINGLEVALUE('structure'"));
const recordBody = (line: string) => line.slice(line.indexOf('=') + 1, -1);
const wisAlles = (o: Opened) => {
  for (const def of [...o.store.getState().customFieldDefs]) o.store.getState().removeCustomField(def.id);
  for (const type of [...o.store.getState().activityCodeTypes]) o.store.getState().removeActivityCodeType(type.id);
};
await check(`ronde 3, derde pas, punt 1: onleesbare structuur per lid te delen: elk veld en elke code wissen en opslaan wist ze, ook na heropenen`, async () => {
  const opened = await open(encode(STRUCTUUR));
  assert(opened.store.getState().customFieldDefs.length > 0 && opened.store.getState().activityCodeTypes.length > 0);
  wisAlles(opened);
  const saved = new TextDecoder().decode(await saveAs(opened));
  assert.deepEqual(structureRecords(saved), [], 'geen structuurrecord');
  const back = await open(encode(saved));
  assert.deepEqual(back.store.getState().customFieldDefs, [], `heropend: geen velden`);
  assert.deepEqual(back.store.getState().activityCodeTypes, [], `heropend: geen codes`);
  assert.equal(unreadable(back).length, 0, `heropend: niets gedragen`);
});
await check(`ronde 3, derde pas, punt 1: dezelfde structuur: wissen en ongedaan maken houdt het origineel, de velden en de melding`, async () => {
  const opened = await open(encode(STRUCTUUR));
  const names = opened.store.getState().customFieldDefs.map(d => d.name);
  const steps = names.length + opened.store.getState().activityCodeTypes.length;
  wisAlles(opened);
  for (let k = 0; k < steps; k++) opened.store.getState().undo();
  assert.deepEqual(opened.store.getState().customFieldDefs.map(d => d.name), names, 'ongedaan gemaakt');
  const saved = new TextDecoder().decode(await saveAs(opened));
  assert.deepEqual(structureRecords(saved).map(recordBody), [recordBody(`=${STRUCTUUR_RECORD}`)], 'het origineel byte-gelijk');
  const back = await open(encode(saved));
  assert.deepEqual(back.store.getState().customFieldDefs.map(d => d.name), names, `heropend`);
  assert.equal(unreadable(back).length, 1, `heropend: de melding blijft`);
});

const H7 = text('tests/planning/fixtures/h7-kalender-oude-writer.ifc');
const H7_GEMENGD = swap(H7, '\nENDSEC;\nEND-ISO-10303-21;', "\n#99001=IFCAPPLICATION(#4,'1.0','Externe planner','EXTERN');\nENDSEC;\nEND-ISO-10303-21;");
const H7_ORIGIN = /^#51=(IFCPROPERTYSINGLEVALUE\('LibraryOrigin',.*\));$/m.exec(H7)![1];
const calendarRest = (o: Opened) => {
  const { libraryOrigin: _origin, ...rest } = o.store.getState().calendar;
  return rest;
};
await check(`ronde 3, bevinding 2: onleesbare LibraryOrigin van de kalender: vervangen, Opslaan als, wissen en weer Opslaan als schrijft, zonder de oude waarde en met de andere kalendereigenschappen`, async () => {
  assert.equal(stepTextCoding(H7_GEMENGD), 'gemengd');
  const opened = await open(encode(H7_GEMENGD));
  assert.equal(unreadable(opened).length, 1, 'de LibraryOrigin is onleesbaar en wordt gedragen');
  const before = calendarRest(opened);
  const id = opened.store.getState().calendar.id;
  const origin = { companyId: 'company-nieuw', libraryItemId: 'cal-nieuw', poolVersion: 2, syncedHash: 'nieuw' };
  await browserDownloads(async downloads => {
    opened.store.getState().updateCalendar(id, { libraryOrigin: origin });
    await opened.store.getState().saveFileAs();
    const [first] = await downloads();
    assert(!first.includes(H7_ORIGIN) && first.includes('company-nieuw'), 'de vervanging, niet de oude waarde');
    opened.store.getState().updateCalendar(id, { libraryOrigin: undefined });
    await opened.store.getState().saveFileAs();
    const both = await downloads();
    const errors = opened.store.getState().ui.notifications.filter(n => n.severity !== 'info').map(n => [n.messageKey, n.params, n.detailLines]);
    assert.equal(both.length, 2, `de tweede download: ${JSON.stringify(errors)}`);
    assert(!both[1].includes(H7_ORIGIN) && !both[1].includes('company-nieuw'), 'geen oude en geen gewiste waarde');
    const back = await open(encode(both[1]));
    assert.deepEqual(unreadable(back), [], `heropend: geen onleesbare waarde`);
    assert.equal(back.store.getState().calendar.libraryOrigin, undefined);
    assert.deepEqual(calendarRest(back), before, `heropend: de andere kalendereigenschappen`);
  });
});

const welke = (content: string) => `${content.includes(NOTITIE_RECORD) ? 'origineel' : ''}${content.includes('Nieuwe notitie') ? 'vervanging' : ''}` || 'niets';
const VOLGORDES = [
  ['opslaan, ongedaan, opslaan, opnieuw, opslaan, ongedaan, opslaan', ['vervanging', 'origineel', 'vervanging', 'origineel']],
] as const;
async function volgorde(o: Opened, stappen: string, save: () => Promise<string>): Promise<string[]> {
  const id = o.store.getState().tasks.find(t => t.name === 'Bomen beschermen')!.id;
  o.store.getState().updateTask(id, { notes: [{ id: 'n2', text: 'Nieuwe notitie', done: false }] });
  const out: string[] = [];
  for (const stap of stappen.split(', ')) {
    if (stap === 'ongedaan') o.store.getState().undo();
    else if (stap === 'opnieuw') o.store.getState().redo();
    else out.push(welke(await save()));
  }
  return out;
}
for (const [stappen, verwacht] of VOLGORDES) {
  await check(`ronde 3, tweede pas, punt 2: onleesbare taaknotitie: vervangen, dan ${stappen} via browser-Opslaan als: elke download heeft de vervanging of het origineel`, async () => {
    const opened = await open(encode(NOTITIE));
    await browserDownloads(async downloads => {
      const got = await volgorde(opened, stappen, async () => {
        const before = (await downloads()).length;
        await opened.store.getState().saveFileAs();
        const all = await downloads();
        assert.equal(all.length, before + 1, 'een download');
        return all[before];
      });
      assert.deepEqual(got, verwacht);
    });
  });
  await check(`ronde 3, tweede pas, punt 2: onleesbare taaknotitie: vervangen, dan ${stappen} via een bestandspad: elke opslag heeft de vervanging of het origineel`, async () => {
    const opened = await open(encode(NOTITIE));
    const desktop = desktopSaves(opened);
    let first = true;
    try {
      const got = await volgorde(opened, stappen, async () => {
        const saved = await desktop.save(first ? 'volgorde.ifc' : undefined);
        first = false;
        return saved;
      });
      assert.deepEqual(got, verwacht);
    } finally { desktop.dispose(); }
  });
}
const VOORBEELD_PAD = swap(VOORBEELD, "'Protect trees',$", String.raw`'Protect trees','C:\S\'`);
const crlf = (content: string) => content.replace(/\n/g, '\r\n');
const REGELEINDEN = [['LF', VOORBEELD_PAD], ['CRLF', crlf(VOORBEELD_PAD)]] as const;
const descriptionIn = (content: string) => readIFC(content).tasks.find(t => t.name === 'Protect trees')?.description;
async function targetScans(content: string) {
  const bytes = encode(content);
  const check = await textWriteCheck(content);
  return {
    scanTargetBytes: await scanTargetBytes(bytes),
    scanTargetBlob: await scanTargetBlob(new Blob([bytes])),
    scanForeignTargetBytes: await scanForeignTargetBytes(bytes),
    scanForeignTargetBytesAsync: await scanForeignTargetBytesAsync(bytes),
    scanForeignTargetBlob: await scanForeignTargetBlob(new Blob([bytes])),
    textWriteCheck: typeof check === 'function' ? 'schrijft' : check,
  };
}
const scansSay = (verdict: string, write: string) => ({
  scanTargetBytes: verdict, scanTargetBlob: verdict, scanForeignTargetBytes: verdict, scanForeignTargetBytesAsync: verdict,
  scanForeignTargetBlob: verdict, textWriteCheck: write,
});
for (const [eol, content] of REGELEINDEN) {
  await check(`ronde 3, bevinding 3: puur 0.1-voorbeeld met C:\\S\\, ${eol}: elke doelscan zegt geen model, de kern en MCP schrijven, heropenen geeft 47 taken en het pad`, async () => {
    assert.equal(stepTextCoding(content), 'ops-0.1');
    assert.equal(descriptionIn(content), PAD_GRENS);
    assert.deepEqual(await targetScans(content), scansSay('no-model', 'schrijft'));
    const check = await textWriteCheck(content);
    assert.equal(typeof check === 'function' ? check(writeIFC(readIFC(content))) : check, null, 'de MCP-schrijfcontrole laat de uitvoer door');
    for (const doc of [await openIfc(content), await openIfcBytes(encode(content))]) {
      const written = doc.toIfc();
      assert.equal(readIFC(written).tasks.length, 47);
      assert.equal(descriptionIn(written), PAD_GRENS);
    }
  });
  await check(`ronde 3, bevinding 3: hetzelfde voorbeeld, ${eol}: de app slaat op over het oude bestand, heropenen geeft 47 taken en het pad`, async () => {
    const opened = await open(encode(content));
    assert.equal(opened.store.getState().tasks.length, 47);
    opened.store.getState().setProject({ description: 'Nieuwe omschrijving' });
    const desktop = desktopSaves(opened);
    let saved = '';
    try { saved = await desktop.save('voorbeeld.ifc', encode(content)); } finally { desktop.dispose(); }
    const errors = opened.store.getState().ui.notifications.filter(n => n.severity !== 'info').map(n => [n.messageKey, n.params]);
    assert.notEqual(saved, content, `de app schreef: ${JSON.stringify(errors)}`);
    const back = await open(encode(saved));
    assert.equal(back.store.getState().tasks.length, 47, `heropend`);
    assert.equal(back.store.getState().project.description, 'Nieuwe omschrijving');
    assert.equal(descriptionOf(back, 'Protect trees'), PAD_GRENS, `heropend: het pad`);
  });
  const wall = withLines(content, ["#9500=IFCWALL('0opswand0000000000000001',#6,'Wand',$,$,$,$,$,$);"]);
  await check(`ronde 3, bevinding 3: hetzelfde voorbeeld met een wand, ${eol}: de lezer en elke doelscan zeggen gebouwmodel`, async () => {
    assert.throws(() => readIFC(wall), (e: unknown) => e instanceof IfcParseError && e.reason === 'building-model');
    assert.deepEqual(await targetScans(wall), scansSay('model', 'model'));
  });
}

const TWEE_CODES = (() => {
  const bron = readIFC(STRUCTUUR_BRON);
  const written = writeIFC({ ...bron, activityCodeTypes: [
    { id: 'ac-rich-fase', name: 'Fase', values: [{ id: 'ac-rich-ruw', code: 'RUW', description: 'C:\\Site', color: '#aabbcc' }, { id: 'ac-rich-afb', code: 'AFB' }] },
    { id: 'ac-zone', name: 'Zone', values: [{ id: 'ac-zone-n', code: 'N', description: 'Noord', color: '#00ff00' }, { id: 'ac-zone-z', code: 'Z', description: 'Zuid\\West', color: '#0000ff' }] },
  ] });
  const structure = /(IFCPROPERTYSINGLEVALUE\('structure',\$,IFCTEXT\(')((?:[^']|'')*)('\),\$\))/.exec(written)!;
  const literal = decodeStepText(unescapeStepQuotes(structure[2])).replace(/'/g, "''");
  return withLines(written.replace(structure[0], () => structure[1] + literal + structure[3])
    .replace(/IFCAPPLICATION\((#\d+),'[^']*','Open Planner Studio','OPS'\)/, (_, org: string) => `IFCAPPLICATION(${org},'0.1','Open Planner Studio','OPS')`),
  ["#99001=IFCAPPLICATION(#4,'2026','Revit','REVIT');"]);
})();
type CodeRow = [string, string, [string, string, string | null, string | null][]];
const codeRows = (o: Opened): CodeRow[] => o.store.getState().activityCodeTypes.map(t => [t.id, t.name, t.values.map(v => [v.id, v.code, v.description ?? null, v.color ?? null])]);
const ORIGINELE_CODES: CodeRow[] = [
  ['ac-rich-fase', 'Fase', [['ac-rich-ruw', 'RUW', 'C:\\Site', '#aabbcc'], ['ac-rich-afb', 'AFB', null, null]]],
  ['ac-zone', 'Zone', [['ac-zone-n', 'N', 'Noord', '#00ff00'], ['ac-zone-z', 'Z', 'Zuid\\West', '#0000ff']]],
];
const typeId = (o: Opened, name: string) => o.store.getState().activityCodeTypes.find(t => t.name === name)!.id;
const CODESTAPPEN: Array<[string, (o: Opened) => void, (rows: CodeRow[]) => CodeRow[]]> = [
  ['het codetype Fase hernoemen', o => o.store.getState().renameActivityCodeType(typeId(o, 'Fase'), 'Fase R'),
    rows => rows.map(([id, name, values]) => [id, name === 'Fase' ? 'Fase R' : name, values])],
  ['een codewaarde toevoegen aan het type met de onleesbare waarde', o => o.store.getState().addActivityCodeValue(typeId(o, 'Fase'), { code: 'NIEUW' } as never),
    rows => rows.map(([id, name, values]) => [id, name, name === 'Fase' ? [...values, ['?', 'NIEUW', null, null]] : values])],
  ['het codetype Zone verwijderen', o => o.store.getState().removeActivityCodeType(typeId(o, 'Zone')),
    rows => rows.filter(([, name]) => name !== 'Zone')],
  ['het codetype Fase verwijderen', o => o.store.getState().removeActivityCodeType(typeId(o, 'Fase')),
    rows => rows.filter(([, name]) => name !== 'Fase')],
  ['de volgorde van de waarden wijzigen', o => o.store.getState().moveActivityCodeValue(typeId(o, 'Fase'), 'ac-rich-afb', -1),
    rows => rows.map(([id, name, values]) => [id, name, name === 'Fase' ? [values[1], values[0]] : values])],
  ['een omschrijving van Zone wijzigen', o => o.store.getState().updateActivityCodeValue(typeId(o, 'Zone'), 'ac-zone-n', { description: 'Noordoost' }),
    rows => rows.map(([id, name, values]) => [id, name, values.map(([vid, code, description, color]) => [vid, code, vid === 'ac-zone-n' ? 'Noordoost' : description, color])])],
];
const withoutNewIds = (rows: CodeRow[]): CodeRow[] => rows.map(([id, name, values]) => [id, name, values.map(([vid, ...rest]) => [vid.startsWith('ac-') ? vid : '?', ...rest])]);
for (const [stap, run, expected] of CODESTAPPEN) {
  await check(`ronde 3, vierde pas, punt 1: onleesbare activiteitscodes in gemengd 0.1: ${stap}, opslaan, heropenen en nog eens opslaan houdt elke andere code met omschrijving, kleur en id`, async () => {
    assert.equal(stepTextCoding(TWEE_CODES), 'gemengd');
    await browserDownloads(async downloads => {
      const opened = await open(encode(TWEE_CODES));
      assert.equal(unreadable(opened).length, 1, 'de codes zijn volgens de norm onleesbaar en worden gedragen');
      assert.deepEqual(codeRows(opened), ORIGINELE_CODES, 'de planning leest de codes zoals main: letterlijk');
      const assigned = opened.store.getState().tasks.map(t => t.activityCodes ?? {});
      run(opened);
      const want = expected(ORIGINELE_CODES);
      assert.deepEqual(withoutNewIds(codeRows(opened)), want);
      await opened.store.getState().saveFileAs();
      const [first] = await downloads();
      assert(first, `de eerste download: ${JSON.stringify(opened.store.getState().ui.notifications.filter(n => n.severity !== 'info').map(n => [n.messageKey, n.detailLines]))}`);
      const back = await open(encode(first));
      assert.deepEqual(withoutNewIds(codeRows(back)), want, `heropend`);
      assert.deepEqual(unreadable(back), [], `heropend: de planner zette de codes, dus geen onleesbare waarde meer`);
      if (stap.includes('hernoemen') || stap.includes('volgorde') || stap.includes('omschrijving')) {
        assert.deepEqual(back.store.getState().tasks.map(t => t.activityCodes ?? {}), assigned, `heropend: de toewijzingen`);
      }
      back.store.getState().addCustomField('Tweede veld', 'text');
      await back.store.getState().saveFileAs();
      const all = await downloads();
      assert.equal(all.length, 2, 'de tweede download');
      const again = await open(encode(all[1]));
      assert.deepEqual(withoutNewIds(codeRows(again)), want, `tweede opslag, heropend`);
      assert(again.store.getState().customFieldDefs.some(d => d.name === 'Tweede veld'));
    });
  });
}

console.log(`\n${passed} geslaagd, ${failed} mislukt`);
if (failed > 0) process.exit(1);
checkVoltooid();
