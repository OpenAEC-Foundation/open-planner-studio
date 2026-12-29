// Eén tabel voor de echte app-route, vers gebundeld tegen main én tegen de branch.
// De referentie bevat hashes van de volledige payload en opslagbytes, geen nagebouwde parseruitkomsten.
import { resolveObjectURL, type Blob as NodeBlob } from 'node:buffer';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { Worker, isMainThread, parentPort, workerData } from 'node:worker_threads';
import * as ids from '@/utils/id';
import { resetWebWriteRefusalForTests } from '@/services/fileAccess/webBackend';
import { installBrowserStubs, installDeterminism } from './ifcPariteitKern';
import { oudeKop, oudeKopVelden, oudeWand } from './ifcOudeKop';
import { scanTargetBytes } from '@/services/ifc/foreign/targetModelVerdict';
import { capturePayload } from '@/state/documentContract';
import { createAppStoreContext } from '@/state/appStoreFactory';
import { settledAfterOpen } from './scanNaOpenen';

type Fields = [string, string, string];
export interface OldHeaderCase { name: string; text: string; }
export function oldHeaderCases(root: string): OldHeaderCase[] {
  const original = readFileSync(join(root, 'tests/planning/fixtures/oude-tags/v2026.7.12-ohara-showcase-verbouwing-eengezinswoning.ifc'), 'utf8');
  const body = original.slice(original.indexOf('\nDATA;\n') + 7);
  const pset = "#99001=IFCPROPERTYSINGLEVALUE('ExternVeld',$,IFCTEXT('bewaren'),$);\n"
    + "#99002=IFCPROPERTYSET('0abcdefghijkmnopqrstuv',$,'ExternPset',$,(#99001));\n";
  const fields: Array<[string, Fields]> = [
    ...oudeKopVelden.map((f, i) => [`Terra-${i}`, f] as [string, Fields]),
    ...["O'Hara", "'Naam", "Naam'", "O''Hara's", 'Gewone naam', "Één O'Hara", "O'Hara; Noord",
      "O'Hara DATA; ENDSEC; Fase 1", "O'Hara DATA; END-ISO-10303-21; Fase 1", "O'Hara DATA; ((Noord))",
      "O'Hara DATA; /* commentaar */ Noord", "O'Hara DATA; /*", "O'Hara DATA; */", "O'Hara DATA; -- commentaar",
      "O'Hara DATA; FILE_NAME( Noord )", "O'Hara DATA; FILE_NAME( 'Noord' )", "A' , 'extra", "A' ) extra", "A( 'extra", "A, 'extra", "A'\t, 'extra", "A(\t'extra", "A,\u00a0'extra",
      "X' ); FILE_POPULATION( 'extern' ); FILE_NAME( 'tail",
    ].map((n, i) => [`naam-${i}`, [n, 'Aannemer', 'Bouwbedrijf Van Dijk BV']] as [string, Fields]),
  ];
  const injected = [
    "X';ENDSEC;DATA;#999999=IFCWALL( '0abcdefghijkmnopqrstuv' ,$,'Wand' ,$,$,$,$,$,$);ENDSEC;/*",
    "X;ENDSEC;DATA;#999999=IFCWALL( '0abcdefghijkmnopqrstuv' ,$,'Wand' ,$,$,$,$,$,$);ENDSEC;/*",
    "X';ENDSEC;DATA;#999999=IFCWALL($);ENDSEC;/*",
    "X';ENDSEC;DATA;#999999=IFCWALL($);ENDSEC;",
    "X';ENDSEC;DATA;#999999\t=IFCWALL($);ENDSEC;",
    "X';ENDSEC;DATA;#naam_9 = ifcwall( $ );ENDSEC;/*",
    "X';ENDSEC;DATA;# 999999 = IFCWALL( $ );ENDSEC;/*",
    "X';ENDSEC;DATA;#999999 = IFCWALL( $ );ENDSEC;/*",
    "X';ENDSEC;DATA;#999/* commentaar */999=IFCWALL( $ );ENDSEC;/*",
    "X';ENDSEC;DATA;#999999=IFCPROPERTYSINGLEVALUE( 'ExternVeld' ,$,IFCTEXT( 'bewaren' ),$);ENDSEC;/*",
    "X';ENDSEC;DATA;#999999=IFCPROPERTYSET( '0abcdefghijkmnopqrstuv' ,$,'ExternPset' ,$,());ENDSEC;/*",
  ];
  injected.forEach((value, i) => {
    for (const field of [0, 1, 2]) {
      const f: Fields = ['Eigen planning', 'Aannemer', 'Bouwbedrijf Van Dijk BV']; f[field] = value;
      fields.push([`Sol-entiteit-${i}-veld-${field}`, f]);
    }
  });
  const cases: OldHeaderCase[] = fields.map(([name, f]) => ({ name, text: oudeKop(...f) + body }));
  // Alle gewone Terra-velden ook met een echte wand: dezelfde reparatie, zonder stil modelverlies.
  oudeKopVelden.forEach((f, i) => cases.push({ name: `Terra-wand-${i}`, text: oudeKop(...f) + body.replace('\nENDSEC;\nEND-ISO', '\n' + oudeWand + 'ENDSEC;\nEND-ISO') }));
  const long = "O'Hara " + 'x'.repeat(70 << 10);
  for (const [kind, extra] of [['wand', oudeWand], ['wand-tweede-sectie', 'ENDSEC;\nDATA;\n' + oudeWand], ['vreemde-property', pset]]) {
    cases.push({ name: `Sol-lange-auteur-${kind}`, text: oudeKop('Eigen planning', long) + body.replace('\nENDSEC;\nEND-ISO', '\n' + extra + 'ENDSEC;\nEND-ISO') });
  }
  // Meet exact dezelfde byteprefix als main, inclusief multibyte-tekst vlak rond de grens.
  for (const unicode of [false, true]) for (const delta of [-1, 0, 1]) {
    const author = unicode ? "Één O'Hara " : "O'Hara ";
    const h = oudeKop('Eigen planning', author);
    const size = new TextEncoder().encode(h.slice(0, h.indexOf('\nFILE_SCHEMA') + 1)).length;
    const bounded = oudeKop('Eigen planning', author + 'x'.repeat((64 << 10) + delta - size));
    for (const [kind, extra] of [['wand', oudeWand], ['wand-tweede-sectie', 'ENDSEC;\nDATA;\n' + oudeWand], ['vreemde-property', pset]]) {
      cases.push({ name: `grens-${unicode}-${delta}-${kind}`, text: bounded + body.replace('\nENDSEC;\nEND-ISO', '\n' + extra + 'ENDSEC;\nEND-ISO') });
    }
  }
  cases.push({ name: 'controle-wand', text: oudeKop('Gewone naam') + body.replace('\nENDSEC;\nEND-ISO', '\n' + oudeWand + 'ENDSEC;\nEND-ISO') });
  return cases;
}
const sha = (value: string | Uint8Array) => createHash('sha256').update(value).digest('hex');
function stable(value: unknown): unknown {
  if (value === undefined) return '<undefined>';
  if (value === null || typeof value !== 'object') return value;
  if (value instanceof Map) return [...value.entries()].map(([k, v]) => [k, stable(v)]).sort();
  if (value instanceof Set) return [...value].map(stable).sort();
  if (Array.isArray(value)) return value.map(stable);
  return Object.fromEntries(Object.entries(value).sort(([a], [b]) => a.localeCompare(b)).map(([k, v]) => [k, stable(v)]));
}
const enc = new TextEncoder();
const dec = new TextDecoder();
function memoryFile(initial: string) {
  let text = initial;
  const writes: string[] = [];
  const handle = {
    kind: 'file' as const, name: 'proef.ifc', isSameEntry: async (other: unknown) => other === handle,
    getFile: async () => new File([text], 'proef.ifc'), queryPermission: async () => 'granted' as const, requestPermission: async () => 'granted' as const,
    createWritable: async () => { let next = ''; return { write: async (chunk: unknown) => { next += typeof chunk === 'string' ? chunk : chunk instanceof Blob ? await chunk.text() : dec.decode(chunk as Uint8Array); },
      close: async () => { text = next; writes.push(next); } }; },
  };
  return { handle: handle as unknown as FileSystemFileHandle, writes, text: () => text };
}
export interface OldHeaderRoute {
  opened: boolean; tasks: number; payload: string; notices: unknown;
  target: string; writes: string[]; intact: boolean; reopen: { opened: boolean; tasks: number; payload: string } | null;
  // saveAsWrites gaat over dit geopende document; targetWrites over een andere planning naar dit bestaande doel.
  saveAsWrites: string[]; saveAsSourceIntact: boolean;
  foreign: boolean; sourceBytesEqual: boolean; hasForeignBytes: boolean; foreignRetained: boolean;
  targetWrites: string[]; targetIntact: boolean;
  saveTargetRefusal?: boolean; asTargetRefusal?: boolean;
}
export interface OldHeaderRow { name: string; input: string; routes: OldHeaderRoute[]; }

const { resetIdCounterForTests }: Partial<typeof ids> = ids;

function measureBatch(root: string, cases: OldHeaderCase[], verifyCopies: boolean): Promise<OldHeaderRow[]> {
  return new Promise((resolve, reject) => {
    const worker = new Worker(new URL(import.meta.url), { workerData: { root, oldHeaderCases: cases, verifyCopies } });
    let rows: OldHeaderRow[] | undefined;
    worker.once('message', (result: OldHeaderRow[]) => { rows = result; });
    worker.once('error', reject);
    worker.once('exit', code => {
      if (code === 0 && rows?.length === cases.length) resolve(rows);
      else reject(new Error(`oude kop ${cases[0].name}: worker exit ${code}, ${rows?.length ?? 0}/${cases.length} rijen`));
    });
  });
}

export async function oldHeaderTable(root: string, { verifyCopies = false } = {}): Promise<OldHeaderRow[]> {
  const zone = process.env.TZ;
  process.env.TZ = 'Europe/Amsterdam';
  try {
    const cases = oldHeaderCases(root);
    const batchSize = resetIdCounterForTests ? 20 : 1;
    const rows: OldHeaderRow[] = [];
    for (let start = 0; start < cases.length; start += batchSize) {
      rows.push(...await measureBatch(root, cases.slice(start, start + batchSize), verifyCopies));
    }
    return rows;
  } finally {
    if (zone === undefined) delete process.env.TZ;
    else process.env.TZ = zone;
  }
}

async function measureHeaders(root: string, cases: OldHeaderCase[], verifyCopies: boolean): Promise<OldHeaderRow[]> {
  const reseed = installDeterminism();
  const baseline = readFileSync(join(root, 'tests/planning/fixtures/oude-tags/v2026.7.12-ohara-showcase-verbouwing-eengezinswoning.ifc'), 'utf8');
  // Bron/vingerafdruk/handle horen bij de concrete invoerbytes, niet bij de planning onder de controlekop.
  // Opslagblokkade en volledige bronintegriteit worden hieronder apart via writes en intact vergeleken.
  const payload = (store: ReturnType<typeof createAppStoreContext>['store']) => {
    const captured = capturePayload(store.getState());
    const { ifcSource: _source, foreignSourceMark: _mark, fileHandle: _handle, knownTargetFingerprint: _known,
      fileFormat, ifcxReferences, ifcxSource, recoveredIfcxBom, ifcUnreadableJson, autoSaveStart, recordedRecalcPending, ...planning } = captured;
    if (recordedRecalcPending !== false) throw new Error('oude kop: een geopende planning wacht ten onrechte op herberekening');
    if ('autoSaveStart' in captured && autoSaveStart !== 'off') throw new Error('oude kop: AutoSave staat standaard aan bij openen');
    const rest = ifcUnreadableJson === null ? planning : { ...planning, ifcUnreadableJson };
    if (fileFormat !== 'ifc') throw new Error(`oude kop: een STEP-bestand werd een ${fileFormat}-document`);
    if ('ifcxReferences' in captured && ifcxReferences !== null) throw new Error('oude kop: een STEP-bestand kreeg IFCX-verwijzingen');
    if (ifcxSource !== null) throw new Error('oude kop: een STEP-bestand kreeg een IFCX-bron');
    if (recoveredIfcxBom) throw new Error('oude kop: een STEP-bestand kreeg de codering van een hersteld IFCX-bestand');
    const tasks = rest.tasks.map(({ time: { calculatedFromStart, ...time }, ...task }) => {
      if (calculatedFromStart !== time.scheduleStart) throw new Error('oude kop: een geopende taak is niet vanaf haar eigen start berekend');
      return { ...task, time };
    });
    return sha(JSON.stringify(stable({ ...rest, tasks, assignments: rest.assignments.map(({ id: _id, ...a }) => a) })));
  };
  const open = async (text: string, file: ReturnType<typeof memoryFile>) => {
    reseed(804); const store = createAppStoreContext().store;
    const error = console.error; console.error = () => {};
    try { await store.getState().openOpenedFile({ name: 'proef.ifc', content: '', bytes: enc.encode(text), ref: { kind: 'handle', handle: file.handle } }); } finally { console.error = error; }
    await settledAfterOpen(store);
    return store;
  };
  const targetRefused = (store: ReturnType<typeof createAppStoreContext>['store']) => store.getState().ui.notifications
    .some(n => n.messageKey === 'notifications.ifcForeignTargetSave' || n.messageKey === 'notifications.ifcUnreadableTargetSave');
  const rows: OldHeaderRow[] = [];
  for (const c of cases) {
    resetIdCounterForTests?.();
    resetWebWriteRefusalForTests();
    installBrowserStubs();
    const downloads: { name: string; blob: NodeBlob }[] = [];
    Object.assign(globalThis, {
      document: {
        documentElement: {},
        createElement: () => ({
          href: '', download: '',
          click() { downloads.push({ name: this.download, blob: resolveObjectURL(this.href)! }); },
        }),
      },
    });
    const win = window as unknown as Record<string, unknown>;
    const routes: OldHeaderRoute[] = [];
    {
      const file = memoryFile(c.text);
      const store = await open(c.text, file);
      const state = store.getState();
      const opened = state.fileHandle === file.handle;
      const before = { opened, tasks: state.tasks.length, payload: opened ? payload(store) : '',
        notices: stable(state.ui.notifications.map(({ id: _id, ...n }) => n)) };
      const foreign = state.ifcSource?.foreign === true;
      const sourceBytesEqual = state.ifcSource !== null && sha(state.ifcSource.bytes) === sha(c.text);
      const foreignParts = [oudeWand, "#99001=IFCPROPERTYSINGLEVALUE('ExternVeld',$,IFCTEXT('bewaren'),$);",
        "#99002=IFCPROPERTYSET('0abcdefghijkmnopqrstuv',$,'ExternPset',$,(#99001));"].filter(part => c.text.includes(part));
      if (opened) await state.saveFile();
      const saveTargetRefusal = targetRefused(store);
      const saveWrites = file.writes.map(sha);
      const intact = file.text() === c.text;
      const foreignRetained = foreignParts.every(part => file.text().includes(part));
      if (verifyCopies && downloads.length) throw new Error(`${c.name}: Opslaan startte een download`);
      const saveAs = memoryFile('');
      win.showOpenFilePicker = async () => [];
      win.showSaveFilePicker = async () => saveAs.handle;
      try { if (opened) await store.getState().saveFileAs(); } finally { delete win.showOpenFilePicker; delete win.showSaveFilePicker; }
      if (verifyCopies) {
        const expected = opened && foreign ? 1 : 0;
        if (downloads.length !== expected) throw new Error(`${c.name}: ${downloads.length} downloads, verwacht ${expected}`);
        if (expected) {
          const { name, blob } = downloads[0];
          const download = new File([await blob.arrayBuffer()], name, { type: blob.type });
          const handle = { kind: 'file' as const, name, getFile: async () => download };
          reseed(804);
          const { store: restored } = createAppStoreContext();
          win.showOpenFilePicker = async () => [handle];
          try { await restored.getState().openFile(); } finally { delete win.showOpenFilePicker; }
          await settledAfterOpen(restored);
          if (restored.getState().fileHandle !== handle || payload(restored) !== before.payload) {
            throw new Error(`${c.name}: planning uit de download wijkt af van de geopende planning`);
          }
          const copy = await download.text();
          if (!copy.includes('IFCWORKSCHEDULE(') || !foreignParts.every(part => copy.includes(part))) {
            throw new Error(`${c.name}: planning of vreemd model ontbreekt in de download`);
          }
        }
      }
      const saveAsSourceIntact = file.text() === c.text;
      const reopened = opened ? await open(file.text(), file) : null;
      const reopen = reopened ? { opened: reopened.getState().fileHandle === file.handle, tasks: reopened.getState().tasks.length, payload: payload(reopened) } : null;
      // De bestaande doelen van Sol: echte Opslaan als vanuit een andere, veilige planning.
      const safe = await open(baseline, memoryFile(baseline));
      const target = memoryFile(c.text);
      const beforeTarget = downloads.length;
      win.showOpenFilePicker = async () => [];
      win.showSaveFilePicker = async () => target.handle;
      try { await safe.getState().saveFileAs(); } finally { delete win.showOpenFilePicker; delete win.showSaveFilePicker; }
      if (verifyCopies && downloads.length !== beforeTarget) throw new Error(`${c.name}: Opslaan als naar een bestaand doel startte een download`);
      routes.push({ ...before, target: await scanTargetBytes(enc.encode(c.text)), writes: saveWrites, intact, saveAsWrites: saveAs.writes.map(sha), saveAsSourceIntact,
        foreign, sourceBytesEqual, hasForeignBytes: foreignParts.length > 0, foreignRetained, reopen, targetWrites: target.writes.map(sha), targetIntact: target.text() === c.text, saveTargetRefusal, asTargetRefusal: targetRefused(safe) });
    }
    rows.push({ name: c.name, input: sha(c.text), routes });
  }
  return rows;
}

if (!isMainThread && workerData?.oldHeaderCases) {
  parentPort!.postMessage(await measureHeaders(workerData.root, workerData.oldHeaderCases, workerData.verifyCopies));
  process.exit(0);
}

/** Kopherkenning: (a) main, (b) leeg main-project gerepareerd, of (c) aantoonbaar veiliger.
 * PR 4: (d) daarnaast alleen de bewezen sterkere doelweigering, met ongewijzigde opening en nieuwe-doeluitvoer.
 * Bij (c) moeten alle taken én alle bronbytes aanwezig zijn en moeten beide opslagacties nul writes hebben.
 */
export function compareOldHeaderTable(main: OldHeaderRow[], current: OldHeaderRow[]) {
  const problems: string[] = [];
  const evidence: string[] = [];
  let same = 0, repaired = 0, safer = 0, protectedTarget = 0, modelRefused = 0;
  const equal = (a: unknown, b: unknown) => JSON.stringify(stable(a)) === JSON.stringify(stable(b));
  // Een nieuw geregistreerde eigen bron zonder vreemd deel verandert de open-/opslaguitkomst niet.
  // Bij een vreemd deel blijft de bytegelijkheid juist onderdeel van de vergelijking.
  const observable = ({ sourceBytesEqual, saveTargetRefusal: _save, asTargetRefusal: _as, ...route }: OldHeaderRoute) => ({ ...route, ...(route.foreign ? { sourceBytesEqual } : {}) });
  // PR 4 verandert uitsluitend de doelpoort. De opening én uitvoer naar een nieuw doel blijven exact main.
  const outsideExistingTarget = (r: OldHeaderRoute) => {
    const { writes: _writes, intact: _intact, saveAsSourceIntact: _asIntact, foreignRetained: _retained,
      reopen: _reopen, targetWrites: _targetWrites, targetIntact: _targetIntact, ...rest } = observable(r);
    return rest;
  };
  const controls = [main.find(r => r.name === 'naam-4')!, main.find(r => r.name === 'controle-wand')!];
  if (main.length !== current.length) problems.push(`aantal: ${current.length} != ${main.length}`);
  for (const row of current) {
    const previous = main.find(r => r.name === row.name);
    if (!previous || previous.input !== row.input) { problems.push(`${row.name}: invoer wijkt af`); continue; }
    let allowed = row.routes.length === previous.routes.length, repair = false, safe = false, protect = false, model = false;
    const firstSection = row.name.endsWith('-wand-tweede-sectie') ? main.find(r => r.name === row.name.replace(/-tweede-sectie$/, '')) : undefined;
    const routeCategories: string[] = [];
    for (let i = 0; i < row.routes.length; i++) {
      const got = row.routes[i], before = previous.routes[i];
      if (!before) { allowed = false; problems.push(`${row.name}: route wijkt af`); continue; }
      if (equal(observable(got), observable(before))) { routeCategories[i] = 'a'; continue; }
      const control = controls[row.name.startsWith('Terra-wand-') ? 1 : 0]?.routes[i];
      const fullPlanning = controls[0]?.routes[i];
      const emptyRepaired = before.opened && before.tasks === 0 && control && equal(observable(got), observable(control));
      // Het vreemde deel moet concreet in de invoer staan; main moet opening weigeren óf die bytes wegschrijven.
      // Alle beschermingen zijn EN-voorwaarden, ook nul writes bij beide onafhankelijke opslagacties.
      const saferRoute = got.hasForeignBytes && got.foreign && got.sourceBytesEqual && got.opened
        && got.tasks === fullPlanning?.tasks && got.payload === fullPlanning?.payload
        && got.writes.length === 0 && got.saveAsWrites.length === 0
        && got.intact && got.saveAsSourceIntact && got.foreignRetained
        && (!before.opened || (before.writes.length > 0 && !before.foreignRetained));
      // Een aanvullende weigering van het bestaande doel is veilig bij nul writes en bytebehoud;
      // een eerder geweigerd doel nieuw vrijgeven mag nooit.
      const targetSafe = !((before.target === 'model' || before.target === 'unreadable') && got.target === 'no-model')
        && ((equal(got.targetWrites, before.targetWrites) && got.targetIntact === before.targetIntact)
          || (got.targetWrites.length === 0 && got.targetIntact));
      // De nieuwe T-weigering is geen ruimere kopherkenning: geen enkele afwijking in openen toestaan.
      // Beide echte bestaande-doelpogingen moeten getypeerd weigeren en alle doelbytes behouden.
      const newlyProtected = equal(outsideExistingTarget(got), outsideExistingTarget(before))
        && before.writes.length > 0 && before.targetWrites.length > 0
        && got.saveTargetRefusal === true && got.asTargetRefusal === true
        && got.writes.length === 0 && got.targetWrites.length === 0
        && got.intact && got.saveAsSourceIntact && got.targetIntact && got.foreignRetained
        && got.reopen?.opened === got.opened && got.reopen?.tasks === got.tasks;
      const wallInFirstSection = firstSection?.routes[i];
      const sameModelRefusal = !!wallInFirstSection && !wallInFirstSection.opened
        && !got.opened && got.tasks === 0 && got.writes.length === 0 && got.saveAsWrites.length === 0
        && got.intact && got.saveAsSourceIntact && (got.target === before.target || got.target === 'model')
        && equal({ ...observable(got), target: null }, { ...observable(wallInFirstSection), target: null });
      if (emptyRepaired && targetSafe) { repair = true; routeCategories[i] = 'b'; }
      else if (saferRoute && targetSafe) { safe = true; routeCategories[i] = 'c'; }
      else if (newlyProtected && targetSafe) { protect = true; routeCategories[i] = 'd'; }
      else if (sameModelRefusal && targetSafe) { model = true; routeCategories[i] = 'e'; }
      else {
        allowed = false; routeCategories[i] = 'ROOD';
        const keys = Object.keys(got) as (keyof OldHeaderRoute)[];
        const changed = keys.filter(k => !equal(got[k], before[k])).join(', ');
        problems.push(`${row.name}: buiten (a)/(b)/(c)/doelbescherming (${changed}); taken ${before.tasks}->${got.tasks}; doel ${before.target}->${got.target}; writes ${got.writes.length}/${got.saveAsWrites.length}; bron gelijk ${got.intact && got.saveAsSourceIntact}`);
      }
    }
    const category = !allowed ? 'ROOD' : model ? 'e' : protect ? 'd' : safe ? 'c' : repair ? 'b' : 'a';
    if (allowed) { if (model) modelRefused++; else if (protect) protectedTarget++; else if (safe) safer++; else if (repair) repaired++; else same++; }
    evidence.push(`${row.name}: (${category}) ` + row.routes.map((r, i) => `(${routeCategories[i]}) taken=${r.tasks} (main ${previous.routes[i]?.tasks}), writes Opslaan=${r.writes.length}, Opslaan als=${r.saveAsWrites.length}, bronbytes gelijk=${r.intact && r.saveAsSourceIntact}, vreemd=${r.foreign}, bronregistratie gelijk=${r.sourceBytesEqual}`).join(' | '));
  }
  return { cases: current.length, same, repaired, safer, protectedTarget, modelRefused, other: current.length - same - repaired - safer - protectedTarget - modelRefused, problems, evidence };
}
