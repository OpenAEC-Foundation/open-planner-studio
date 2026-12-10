// Taak T21 — de vier DOCUMENT-tools + de twee BESTANDS-tools (spec §Tool-set Documenten regel 90,
// §Bestands-tools 107-111, §Sessie-semantiek/drift-anker 116).
//
// Draait headless tegen de ECHTE Zustand-store. De fs/Tauri-rand is GEFAKED via de geëxporteerde
// dependency-naad `fileToolDeps.getFs` (in-memory bestandsmap). De 188-regressie in de bestaande
// IFC2X3-kopieroute gebruikt ook echte Node-fs via de plugin-JS-client (geen Rust/Tauri-runtime).
// De T16-hook `markDuplicateBorn` loopt via de requestcontext en wordt hier bespioneerd.
import { appStoreContext, makeMcpContext, useAppStore, test, assert, assertEq, run, type McpContextOverrides } from './harness';
import { getTool } from '@/services/mcp/toolRegistry';
import { handleMcpMessage } from '@/services/mcp/dispatcher';
import type { McpContext, McpToolResult, McpToolOk, McpToolErr } from '@/services/mcp/contracts';
import { fileToolDeps, normalizeAbsolutePath, checkScope, realFs, type McpFileFs } from '@/services/mcp/tools/fileTools';
import { generateBenchmarkProject } from '@/services/benchmark/generateProject';
import { writeIFC } from '@/services/ifc/ifcWriter';
import { writeCSV } from '@/services/csv/csvWriter';
import { writeMSPDI } from '@/services/msproject/mspdiWriter';
import { writeP6XML } from '@/services/p6/p6xmlWriter';
import { buildWriteIFCInput } from '@/state/ifcSaveInput';
import { installDOMParser } from '../planning/xmldom-shim';
import type { CPMResult } from '@/engine/scheduler/CPMSolver';
import { mkdtempSync, writeFileSync, readFileSync, symlinkSync, linkSync, readlinkSync, existsSync, readdirSync, rmSync } from 'node:fs';
import { join, sep } from 'node:path';
import { tmpdir } from 'node:os';
import { installNodeFileIpc } from '../planning/nodeFileIpc';
import { replaceRecordId } from '@/services/fileAccess/replaceRecords';
import { mergeProblems, openForeign } from '../planning/ifcMergeKern';
import { createHash } from 'node:crypto';
import { scanForeignTargetBytes } from '@/services/ifc/foreign/targetForeignScan';
import { lowerForeignOpenWarnBytesForTests } from '@/services/ifc/foreignOpenSize';
import { fileURLToPath } from 'node:url';
import { writeUserTextFileTauri, USER_FILE_TMP_SUFFIX } from '@/services/fileAccess/atomicWrite';
import { isProjectFileWriteBusy, runProjectFileWrite } from '@/services/fileAccess/writeCoordinator';
// T8-spec-review (B1): CFB-/Props-boilerplate NIET opnieuw uitschrijven — hergebruik de gedeelde
// builders uit tests/planning/mppFixtures.ts (M6-fixturebouwers, ook door check-mpp-import.ts's
// I4-fixture gebruikt). Sinds T11 (fixture-consolidatie) ook `buildVarMetaBytes` cross-suite van
// daar — voorheen een vierde lokale kopie naast de drie in de planning-checks. Alleen de
// TASK-specifieke encoders hieronder blijven lokaal, naar hetzelfde (getrimde, 1-taaks) patroon
// als I4.
import { buildNestedCfb, encodeCompObjFileFormat, encodePropsEntries, encodePropsSingleByteEntry, buildVarMetaBytes, type CfbTreeNode } from '../planning/mppFixtures';

const S = () => useAppStore.getState();
const MCP_ROOT = join(fileURLToPath(new URL('.', import.meta.url)), '..', '..');

function makeCtx(over: McpContextOverrides = {}): McpContext {
  return makeMcpContext(appStoreContext, {
    ...over,
  });
}

/** Roep een geregistreerde tool aan (sync of async) en geef het rauwe resultaat terug. */
async function call(name: string, args: unknown = {}, ctx: McpContext = makeCtx()): Promise<McpToolResult> {
  const tool = getTool(name);
  assert(!!tool, `tool ${name} niet geregistreerd`);
  return await tool!.handler(args, ctx);
}

/** Idem, maar eist ok:true en levert de `data`. */
async function callOk(name: string, args: unknown = {}, ctx: McpContext = makeCtx()): Promise<any> {
  const res = await call(name, args, ctx);
  assert(res.ok, `tool ${name} gaf een fout: ${res.ok ? '' : res.error}`);
  return (res as McpToolOk).data;
}

/** Idem, maar eist ok:false en levert de fout. */
async function callErr(name: string, args: unknown = {}, ctx: McpContext = makeCtx()): Promise<McpToolErr> {
  const res = await call(name, args, ctx);
  assert(!res.ok, `tool ${name} had een fout moeten geven maar slaagde`);
  return res as McpToolErr;
}

/** De identiteitsregressies doorlopen ook de echte tools/call-schemapoort. */
async function exportRpc(path: string, overwrite = true, ctx = makeCtx()): Promise<McpToolResult> {
  const raw = await handleMcpMessage(JSON.stringify({
    jsonrpc: '2.0', id: 113, method: 'tools/call',
    params: { name: 'planner_export_ifc', arguments: { path, overwrite } },
  }), ctx);
  const response = JSON.parse(raw);
  assert(response.result !== undefined, `JSON-RPC-fout in plaats van toolresultaat: ${raw}`);
  return response.result.structuredContent as McpToolResult;
}

// --- Fake fs (in-memory) -------------------------------------------------------------------------

const HOME = '/home/tester';
let files = new Map<string, string>();
// T8-spec-review (B1): een LOSSE binaire kaart naast `files`. `readFile` gaf voorheen altijd
// `new TextEncoder().encode(files.get(p))` terug — dat round-trippt alleen bytes die zelf geldige
// UTF-8-tekst zijn. Een echte CFB/MPP-container is willekeurige binaire data (sectorkoppen e.d.),
// dus dat pad zou 'm stilzwijgend corrumperen. `binFiles` draagt de bytes ONGEWIJZIGD.
let binFiles = new Map<string, Uint8Array>();
// Expliciete OS-aliasfixtures: casevariant, link of maplink. De fake doet zelf geen lowercasing.
let aliases = new Map<string, string>();

/** Zet een binair testbestand klaar (bv. een synthetische .mpp) — de bytes komen ongewijzigd
 *  terug uit `readFile`, in tegenstelling tot `files` (tekst, via `readTextFile`). */
function setBinaryFile(path: string, bytes: Uint8Array): void {
  binFiles.set(path, bytes);
}

/** Call-log van `readFile` (T2-review A2): de fake bedient `readFile` en `readTextFile` uit
 *  aparte kaarten, dus een verkeerde routering (bv. een binair formaat dat toch via
 *  `readTextFile` binnenkomt) zou anders onzichtbaar blijven. T8 asserteert hierop dat een
 *  binair formaat (.mpp) echt via het bytes-pad (`readFile`) loopt. */
export const readFileCalls: string[] = [];

function installFakeFs(): McpFileFs {
  files = new Map<string, string>();
  binFiles = new Map<string, Uint8Array>();
  aliases = new Map<string, string>();
  readFileCalls.length = 0;
  const fs: McpFileFs = {
    homeDir: async () => HOME,
    exists: async (p) => files.has(aliases.get(p) ?? p) || binFiles.has(aliases.get(p) ?? p),
    stat: async (p) => {
      const paths = [...files.keys(), ...binFiles.keys()];
      const index = paths.indexOf(aliases.get(p) ?? p);
      if (index < 0) throw `failed to get metadata of path: ${p} with error: No such file or directory (os error 2)`;
      return { isFile: true, dev: 1, ino: index + 1 };
    },
    writeTextFile: async (p, c) => { files.set(aliases.get(p) ?? p, c); },
    readTextFile: async (p) => {
      const v = files.get(p);
      if (v === undefined) throw new Error(`ENOENT: ${p}`);
      return v;
    },
    readFile: async (p) => {
      readFileCalls.push(p);
      const bin = binFiles.get(p);
      if (bin !== undefined) return bin;
      const v = files.get(p);
      if (v === undefined) throw new Error(`ENOENT: ${p}`);
      return new TextEncoder().encode(v);
    },
  };
  fileToolDeps.getFs = async () => fs;
  return fs;
}

// --- Minimale synthetische MPP14-fixture (T8-spec-review B1) -------------------------------------
//
// Eén taak, geen hiërarchie/mijlpaal/kalender — het testdoel hier is de MCP-ROUTERING (bytes-pad,
// formaatherkenning, opslagdoel-guard), niet de MPP-veldlaag zelf (die heeft zijn eigen, veel
// zwaardere dekking in tests/planning/check-mpp-import.ts's I4-fixture, waar dit patroon van is
// afgeleid). `createTaskFieldMap`/`createResourceFieldMap`/… vallen terug op de LETTERLIJKE
// default-offsets uit fieldMap14.ts zodra de Props geen eigen veldmap dragen (net als I4) — vandaar
// dat er hier geen enkele FIELD_MAP-Props-sleutel wordt geschreven.
const MPP_PASSWORD_FLAG_KEY = 893386752;
const MPP_PROJECT_START_DATE_KEY = 37748738;
const MPP_PROJECT_FINISH_DATE_KEY = 37748739;
const MPP_MINUTES_PER_DAY_KEY = 37748765;
const MPP_TITLE_KEY = 37748744;
const MPP_TASK_FIXED_META_ITEM_SIZE = 47;

function mppEncodeUnicodeStringAscii(s: string): Uint8Array {
  const out = new Uint8Array(s.length * 2);
  const view = new DataView(out.buffer);
  for (let i = 0; i < s.length; i++) view.setUint16(i * 2, s.charCodeAt(i), true);
  return out;
}

function mppTimestampBytes(time: number, days: number): Uint8Array {
  const out = new Uint8Array(4);
  const view = new DataView(out.buffer);
  view.setUint16(0, time, true);
  view.setUint16(2, days, true);
  return out;
}

function mppInt32Payload(value: number): Uint8Array {
  const out = new Uint8Array(4);
  new DataView(out.buffer).setInt32(0, value, true);
  return out;
}

/** Eén TBkndTask/FixedData-record (130 bytes) op de defaultoffsets uit fieldMap14.ts
 *  (uniqueId@0, id@4, outlineLevel@40, scheduledDuration@42, scheduledStart@64/66,
 *  scheduledFinish@68/70) — zelfde constructie als check-mpp-import.ts's I4-fixture. */
function mppBuildTaskFixedDataRecord(): Uint8Array {
  const out = new Uint8Array(130);
  const view = new DataView(out.buffer);
  view.setInt32(0, 10, true); // uniqueId
  view.setInt32(4, 1, true); // id
  view.setInt16(40, 1, true); // outlineLevel
  view.setInt32(42, 4800, true); // 4800 tienden-van-minuut = 1 werkdag @ 480 min/dag
  view.setInt16(56, 0, true); // constraintType = 0 (ASAP)
  view.setUint16(64, 0, true); view.setUint16(66, 15000, true); // scheduledStart
  view.setUint16(68, 0, true); view.setUint16(70, 15001, true); // scheduledFinish
  view.setInt32(118, -1, true); // calendarUniqueId: geen taak-override
  return out;
}

function mppBuildTaskFixedMetaBlob(): Uint8Array {
  const items = 4; // drie no-op-vulrecords + het echte taakrecord, spiegelt I4's opzet
  const out = new Uint8Array(16 + items * MPP_TASK_FIXED_META_ITEM_SIZE);
  const view = new DataView(out.buffer);
  view.setUint32(0, 0xfadfadba, true);
  view.setInt32(8, items, true);
  // item 3 (het echte record) wijst naar FixedData-offset 0; flags=0 (niet verwijderd).
  const rec = 16 + 3 * MPP_TASK_FIXED_META_ITEM_SIZE;
  view.setInt32(rec, 0, true);
  view.setInt32(rec + 4, 0, true);
  return out;
}

/** Bouwt een minimale, geldige MPP14-CFB met precies één taak ('Fixture'). `readMPP(...)` op deze
 *  bytes geeft een `ImportResult` met 1 taak, geen exception — genoeg om de MCP-import_schedule-
 *  route (bytes-pad, formaatherkenning, opslagdoel-guard) end-to-end te bewijzen. */
function buildMinimalMppBytes(): Uint8Array {
  const projectPropsBytes = encodePropsEntries([
    { key: MPP_PROJECT_START_DATE_KEY, data: mppTimestampBytes(0, 15000) },
    { key: MPP_PROJECT_FINISH_DATE_KEY, data: mppTimestampBytes(0, 15001) },
    { key: MPP_MINUTES_PER_DAY_KEY, data: mppInt32Payload(480) },
    { key: MPP_TITLE_KEY, data: mppEncodeUnicodeStringAscii('MCP Fixture Project') },
  ]);

  const nameBytes = mppEncodeUnicodeStringAscii('Fixture');
  const var2Data = new Uint8Array(4 + nameBytes.length);
  new DataView(var2Data.buffer).setInt32(0, nameBytes.length, true);
  var2Data.set(nameBytes, 4);

  const tree: Record<string, CfbTreeNode> = {
    '\x01CompObj': { data: encodeCompObjFileFormat('MSProject.MPP14') },
    Props14: { data: encodePropsSingleByteEntry(MPP_PASSWORD_FLAG_KEY, 0) },
    '   114': {
      children: {
        Props: { data: projectPropsBytes },
        TBkndTask: {
          children: {
            FixedMeta: { data: mppBuildTaskFixedMetaBlob() },
            FixedData: { data: mppBuildTaskFixedDataRecord() },
            VarMeta: { data: buildVarMetaBytes([{ uniqueId: 10, offset: 0, type: 14 }]) }, // 14 = varDataKey NAME
            Var2Data: { data: var2Data },
          },
        },
      },
    },
  };
  return buildNestedCfb(tree);
}

function xerFixture(projectName: string): string {
  return [
    'ERMHDR\t23.12\t2026-01-01\t\t\t\t\t\tEUR',
    '%T\tPROJECT',
    '%F\tproj_id\tproj_short_name\tclndr_id\tlast_recalc_date',
    `%R\tP1\t${projectName}\tC1\t2026-01-01 08:00`,
    '%T\tTASK',
    '%F\ttask_id\tproj_id\ttask_code\ttask_name\ttarget_start_date\ttarget_end_date',
    '%R\tT1\tP1\tA1\tTaak\t2026-01-01 08:00\t2026-01-01 16:00',
    '%E',
  ].join('\n');
}

function xerMultiFixture(): Uint8Array {
  return new TextEncoder().encode([
    'ERMHDR\t23.12\t2026-01-01\t\t\t\t\t\tEUR',
    '%T\tPROJECT',
    '%F\tproj_id\tproj_short_name\tclndr_id\tlast_recalc_date',
    '%R\tP-A\tKlein\tC1\t2026-01-01 08:00',
    '%R\tP-B\tGroot\tC1\t2026-01-01 08:00',
    '%T\tTASK',
    '%F\ttask_id\tproj_id\ttask_code\ttask_name\ttarget_start_date\ttarget_end_date',
    '%R\tA1\tP-A\tA1\tEen\t2026-01-01\t2026-01-02',
    '%R\tB1\tP-B\tB1\tEen\t2026-01-01\t2026-01-02',
    '%R\tB2\tP-B\tB2\tTwee\t2026-01-02\t2026-01-03',
    '%E',
  ].join('\n'));
}

function xerUtf16(text: string, littleEndian: boolean): Uint8Array {
  const out = new Uint8Array(2 + text.length * 2);
  out.set(littleEndian ? [0xff, 0xfe] : [0xfe, 0xff]);
  for (let index = 0; index < text.length; index++) {
    const value = text.charCodeAt(index);
    out[2 + index * 2] = littleEndian ? value & 0xff : value >>> 8;
    out[3 + index * 2] = littleEndian ? value >>> 8 : value & 0xff;
  }
  return out;
}

function xerCp1252(text: string): Uint8Array {
  return Uint8Array.from([...text].map(character => {
    if (character === '€') return 0x80;
    if (character === 'é') return 0xe9;
    return character.charCodeAt(0);
  }));
}
installFakeFs();

/** Vers document met een klein doorgerekend benchmarkproject; retourneert het aantal taken. */
function loadSmallProject(name: string): number {
  const gen = generateBenchmarkProject(12);
  S().applyLoadedProject(gen, { filePath: null, recompute: true });
  S().setProject({ name, startDate: '2026-06-01' });
  S().runCPM();
  return gen.tasks.length;
}

/** Reset naar één enkel, leeg (pristine) document. */
function resetToSingleEmptyDocument(): void {
  for (const d of [...S().documents]) {
    if (d.id !== S().activeDocumentId) S().closeDocument(d.id);
  }
  S().closeDocument(S().activeDocumentId); // laatste sluiten ⇒ reset naar één vers, leeg document
}

// =================================================================================================
// 1. Registratie
// =================================================================================================
test('registratie: 6 document-/bestands-tools met planner_-prefix, description en batchable:false', () => {
  const names = [
    'planner_list_documents', 'planner_new_document', 'planner_duplicate_document',
    'planner_switch_document', 'planner_export_ifc', 'planner_import_schedule',
  ];
  for (const n of names) {
    const t = getTool(n);
    assert(!!t, `tool ${n} ontbreekt in de registry`);
    assert(t!.description.trim().length > 40, `${n} mist een zinvolle description`);
    assertEq(t!.batchable, false, `${n} is spec-uitgesloten van batch ⇒ batchable:false`);
  }
  assertEq(getTool('planner_list_documents')!.annotations.readOnlyHint, true, 'list_documents is een leestool');
  assertEq(getTool('planner_switch_document')!.annotations.idempotentHint, true, 'switch_document is idempotent (spec regel 65)');
  assertEq(getTool('planner_import_schedule')!.annotations.destructiveHint, true, 'import_schedule draagt destructiveHint (spec regel 65)');
  // Bestands-tools raken de wereld BUITEN de app (spec regel 65: "behalve de expliciete bestands-tools").
  assertEq(getTool('planner_export_ifc')!.annotations.openWorldHint, true, 'export_ifc raakt het bestandssysteem');
  assertEq(getTool('planner_list_documents')!.annotations.openWorldHint, false, 'document-tools blijven binnen de app');
});

// =================================================================================================
// 2. list_documents — verrijkte velden over twee documenten
// =================================================================================================
test('list_documents: twee documenten met titel, dirty/actief, projectstart, projecteinde en taakaantal', async () => {
  resetToSingleEmptyDocument();
  const taskCount = loadSmallProject('Basis');
  const firstId = S().activeDocumentId;
  const secondId = S().newDocument();
  S().setProject({ name: 'Tweede', startDate: '2026-09-07' });

  const data = await callOk('planner_list_documents');
  assertEq(data.activeDocumentId, secondId, 'envelop/data moet het tweede document als actief melden');
  assertEq(data.documents.length, 2, 'twee open documenten verwacht');

  const first = data.documents.find((d: any) => d.id === firstId);
  assertEq(first.title, 'Basis', 'titel valt terug op de projectnaam (geen filePath)');
  assertEq(first.isActive, false, 'het eerste document is niet meer actief');
  assertEq(first.isDirty, true, 'setProject heeft het eerste document vuil gemaakt');
  assertEq(first.taskCount, taskCount, 'taakaantal van het geparkeerde document');
  assertEq(first.projectStart, '2026-06-01', 'projectstart komt uit project.startDate (het anker)');
  assert(typeof first.projectEnd === 'string' && first.projectEnd.length >= 10, 'projecteinde komt uit cpmResult.projectEnd');
  assertEq(first.notCalculated, undefined, 'een doorgerekend document draagt geen niet-doorgerekend-signaal');

  const second = data.documents.find((d: any) => d.id === secondId);
  assertEq(second.isActive, true, 'het tweede document is actief');
  assertEq(second.taskCount, 0, 'een vers document heeft geen taken');
  assertEq(second.projectStart, '2026-09-07', 'projectstart van het tweede document');
  // Leestools rekenen een nooit doorgerekend ACTIEF document eerst door (freshenScheduleForRead), dus
  // het "niet doorgerekend"-signaal blijft alleen voor geparkeerde documenten over (case 3).
  assertEq(second.notCalculated, undefined, 'het actieve document is vóór het lezen doorgerekend');
  assert(S().cpmResult !== null, 'list_documents heeft het actieve document doorgerekend');
  assertEq(second.scheduleStale, undefined, 'het actieve document is na het lezen vers');
});

// =================================================================================================
// 3. "Niet doorgerekend" komt uit cpmResult == null, NIET uit scheduleStale (simulated restore)
//
// NOOT (2026-07-27): `restoreDocuments` markeert een hersteld document sinds `5e4b85a` bewust ALS
// verouderd ("meld herstelde planning als verouderd"). Daarmee verviel de oorspronkelijke opzet van
// deze case — die leunde op de combinatie stale=false + cpmResult=null om te bewijzen dat de vlag
// niet uit `scheduleStale` komt. Die combinatie is nu niet meer via de herstelweg te maken, en met
// stale=true én cpmResult=null zou de vlag uit béide bronnen kunnen volgen: de case zou meelopen met
// een fout die hij hoort te vangen. De discriminerende richting is daarom omgedraaid en gebeurt
// hieronder expliciet: een document dat WÉL verouderd is maar WÉL een cpmResult heeft, mag géén
// "niet doorgerekend" melden. Alleen `cpmResult == null` mag de vlag zetten.
// =================================================================================================
test('list_documents: hersteld document zonder cpmResult meldt "niet doorgerekend" — de vlag volgt cpmResult, niet scheduleStale', async () => {
  resetToSingleEmptyDocument();
  const gen = generateBenchmarkProject(8);
  const base = {
    project: gen.project, calendar: gen.calendar, tasks: gen.tasks, sequences: gen.sequences,
    resources: gen.resources, assignments: gen.assignments, filePath: null, isDirty: false, datesAsRecorded: false,
  };
  S().restoreDocuments(
    [
      { id: 'doc-hersteld-a', ...base, project: { ...gen.project, name: 'Hersteld A' } },
      { id: 'doc-hersteld-b', ...base, project: { ...gen.project, name: 'Hersteld B' } },
    ],
    'doc-hersteld-a',
  );

  const data = await callOk('planner_list_documents');
  const active = data.documents.find((d: any) => d.id === 'doc-hersteld-a');
  const restored = data.documents.find((d: any) => d.id === 'doc-hersteld-b');
  assertEq(active.notCalculated, undefined, 'het actieve herstelde document is door restoreDocuments doorgerekend');
  assertEq(restored.notCalculated, true, 'het niet-actieve herstelde document meldt "niet doorgerekend"');
  const payload = S().documents.find((d) => d.id === 'doc-hersteld-b')!.payload!;
  assertEq(payload.cpmResult, null, 'voorwaarde van de case: het herstelde document heeft géén cpmResult');

  // De discriminerende helft: verouderd MÉT een cpmResult mag de vlag NIET zetten. Zou de tool op
  // `scheduleStale` leunen, dan valt precies deze assertie om.
  useAppStore.setState((s) => {
    const doc = s.documents.find((d) => d.id === 'doc-hersteld-b')!;
    doc.payload!.scheduleStale = true;
    doc.payload!.cpmResult = { ...(S().cpmResult as CPMResult) };
  });
  const naSet = await callOk('planner_list_documents');
  const verouderdMetResultaat = naSet.documents.find((d: any) => d.id === 'doc-hersteld-b');
  assertEq(
    verouderdMetResultaat.notCalculated, undefined,
    'verouderd MÉT cpmResult is wél doorgerekend — de vlag mag niet uit scheduleStale komen',
  );
  assertEq(verouderdMetResultaat.scheduleStale, true,
    'een geparkeerd verouderd document kan niet doorgerekend worden en meldt dat per rij');
});

// =================================================================================================
// 4. Leeg projectEnd door cpmResult.error wordt APART gemeld
// =================================================================================================
test('list_documents: cpmResult.error wordt apart gemeld i.p.v. een leeg projecteinde', async () => {
  resetToSingleEmptyDocument();
  loadSmallProject('Kring');
  const broken: CPMResult = { ...(S().cpmResult as CPMResult), projectEnd: '', error: 'Circular dependency detected: A → B → A' };
  useAppStore.setState({ cpmResult: broken });

  const data = await callOk('planner_list_documents');
  const row = data.documents.find((d: any) => d.id === S().activeDocumentId);
  assertEq(row.projectEnd, undefined, 'geen projecteinde te melden');
  assertEq(row.notCalculated, undefined, 'er IS gerekend — het is geen niet-doorgerekend-geval');
  assert(String(row.calculationError).includes('Circular'), 'de rekenfout wordt apart gemeld');
});

// =================================================================================================
// 5. new_document — leeg document, actief, drift-anker verzet
// =================================================================================================
test('new_document: leeg + actief nieuw document en het drift-anker verzet mee', async () => {
  resetToSingleEmptyDocument();
  loadSmallProject('Bron');
  const before = S().activeDocumentId;
  const ctx = makeCtx({ expectedDocId: before });

  const data = await callOk('planner_new_document', {}, ctx);
  assert(data.documentId !== before, 'er is een NIEUW document-id');
  assertEq(S().activeDocumentId, data.documentId, 'het nieuwe document is actief');
  assertEq(S().tasks.length, 0, 'het nieuwe document is leeg (géén projectwizard)');
  assertEq(ctx.expectedDocId, data.documentId, 'het drift-anker is verzet naar het nieuwe document');
  assertEq(S().ui.showNewProjectDialog, false, 'new_document opent GEEN projectwizard (die zou alle vervolgtools blokkeren)');
});

// =================================================================================================
// 6. duplicate_document — markDuplicateBorn + anker + kopie-eigenschappen
// =================================================================================================
test('duplicate_document: kopie actief, markDuplicateBorn aangeroepen, anker verzet, filePath genuld', async () => {
  resetToSingleEmptyDocument();
  const taskCount = loadSmallProject('Basis');
  useAppStore.setState({ filePath: '/home/tester/basis.ifc' });
  const sourceId = S().activeDocumentId;

  const born: string[] = [];
  const ctx = makeCtx({
    expectedDocId: sourceId,
    markDuplicateBorn: (id) => { born.push(id); },
  });
  const data = await callOk('planner_duplicate_document', {}, ctx);
  assert(data.documentId !== sourceId, 'de kopie heeft een eigen document-id');
  assertEq(S().activeDocumentId, data.documentId, 'de kopie is actief');
  assertEq(ctx.expectedDocId, data.documentId, 'het drift-anker is meeverzet naar de kopie');
  assertEq(born, [data.documentId], 'markDuplicateBorn is aangeroepen met het NIEUWE doc-id (T16-contract)');
  assertEq(S().filePath, null, 'de kopie heeft geen bronbestand (anders overschrijft Ctrl+S de bron)');
  assertEq(S().tasks.length, taskCount, 'de kopie draagt dezelfde taken');
  assertEq(S().project.name, 'Basis (variant 2)', 'variant-naamnummering');
  assertEq(data.title, 'Basis (variant 2)', 'de respons meldt de nieuwe titel');
});

test('duplicate_document: eigen naam via {name} en drift-fail wanneer de user van tabblad wisselde', async () => {
  resetToSingleEmptyDocument();
  loadSmallProject('Basis');
  const sourceId = S().activeDocumentId;

  // Drift: het anker wijst naar een ander document dan het actieve ⇒ dupliceren zou de VERKEERDE
  // planning kopiëren, dus fail-closed.
  const drifted = await callErr('planner_duplicate_document', {}, makeCtx({ expectedDocId: 'doc-iets-anders' }));
  assertEq(drifted.code, 'DOC_DRIFT', 'duplicate_document faalt gesloten op document-drift');
  assertEq(S().activeDocumentId, sourceId, 'en er is niets gedupliceerd');

  const data = await callOk('planner_duplicate_document', { name: 'Variant zonder vorstverlet' }, makeCtx({ expectedDocId: sourceId }));
  assertEq(S().project.name, 'Variant zonder vorstverlet', 'een meegegeven naam wint van de variant-nummering');
  assertEq(data.title, 'Variant zonder vorstverlet', 'respons-titel volgt de meegegeven naam');
});

// =================================================================================================
// 7. switch_document — wisselen, anker, NOT_FOUND
// =================================================================================================
test('switch_document: wisselt van document en verzet het anker; onbekend id ⇒ NOT_FOUND', async () => {
  resetToSingleEmptyDocument();
  loadSmallProject('Eerste');
  const firstId = S().activeDocumentId;
  const secondId = S().newDocument();

  const ctx = makeCtx({ expectedDocId: secondId });
  const data = await callOk('planner_switch_document', { documentId: firstId }, ctx);
  assertEq(S().activeDocumentId, firstId, 'het gevraagde document is actief geworden');
  assertEq(data.documentId, firstId, 'de respons meldt het nieuwe actieve document');
  assertEq(ctx.expectedDocId, firstId, 'het drift-anker is verzet');
  assertEq(S().project.name, 'Eerste', 'de projectdata van het doeldocument is ingeladen');

  const err = await callErr('planner_switch_document', { documentId: 'doc-bestaat-niet' });
  assertEq(err.code, 'NOT_FOUND', 'een onbekend document-id geeft NOT_FOUND');
  assertEq(S().activeDocumentId, firstId, 'en er is niet gewisseld');
});

test('switch_document lost drift OP: het mag draaien terwijl het anker naar een ander document wijst', async () => {
  resetToSingleEmptyDocument();
  loadSmallProject('Eerste');
  const firstId = S().activeDocumentId;
  const secondId = S().newDocument();

  // De user wisselde zelf: anker staat nog op het eerste document, actief is het tweede.
  const ctx = makeCtx({ expectedDocId: firstId });
  await callOk('planner_switch_document', { documentId: secondId }, ctx);
  assertEq(ctx.expectedDocId, secondId, 'switch_document is de drift-bevestiging en zet het anker recht');
});

// =================================================================================================
// 8. export_ifc
// =================================================================================================
test('export_ifc: schrijft een IFC-bestand binnen de $HOME-scope', async () => {
  installFakeFs();
  resetToSingleEmptyDocument();
  loadSmallProject('Export');
  const path = `${HOME}/export/plan.ifc`;

  const data = await callOk('planner_export_ifc', { path });
  const written = files.get(path);
  assert(!!written, 'het bestand is geschreven op het gevraagde pad');
  assert(written!.startsWith('ISO-10303-21'), 'de inhoud is een IFC-STEP-bestand');
  assert(written!.includes('IFCPROJECT'), 'de IFC-inhoud bevat het project');
  assertEq(data.path, path, 'de respons meldt het geschreven pad');
  assert(data.characters > 100, 'de respons meldt de omvang in tekens');
  assertEq(data.overwritten, false, 'er stond nog niets op dit pad ⇒ overwritten:false');
});

test('export_ifc: met de flag ifcx aan geen STEP met een IFCX-naam; met de flag uit zoals main (T6, #804 F3-4)', async () => {
  installFakeFs();
  resetToSingleEmptyDocument();
  loadSmallProject('Export');
  const path = `${HOME}/export/plan.ifcx`;
  try {
    useAppStore.setState((s) => { s.ui.featureFlags = { ifcx: true }; });
    const refused = await callErr('planner_export_ifc', { path });
    assertEq(refused.code, 'VALIDATION', 'met de flag aan: een validatiefout');
    assert(refused.error.includes('.ifc'), 'de fout noemt de extensie .ifc');
    assertEq(files.has(path), false, 'met de flag aan: niets geschreven');
    useAppStore.setState((s) => { s.ui.featureFlags = {}; });
    await callOk('planner_export_ifc', { path });
    assert(files.get(path)!.startsWith('ISO-10303-21'), 'met de flag uit: STEP op dit pad, zoals main');
  } finally {
    useAppStore.setState((s) => { s.ui.featureFlags = {}; });
  }
});

test('export_ifc: `overwritten` meldt de WERKELIJKHEID, niet de meegestuurde vlag', async () => {
  installFakeFs();
  resetToSingleEmptyDocument();
  loadSmallProject('Export');

  // overwrite:true op een LEEG pad ⇒ er is niets overschreven; de vlag mag niet als "feit" terugkomen.
  const fresh = await callOk('planner_export_ifc', { path: `${HOME}/nieuw.ifc`, overwrite: true });
  assertEq(fresh.overwritten, false, 'overwrite:true op een nieuw pad ⇒ overwritten:false');

  // Zelfde call op datzelfde (nu bestaande) pad ⇒ er is wél vervangen.
  const again = await callOk('planner_export_ifc', { path: `${HOME}/nieuw.ifc`, overwrite: true });
  assertEq(again.overwritten, true, 'een bestaand bestand vervangen ⇒ overwritten:true');
});

// Knownbug 1907 (vervolg op #1022): met `overwrite: true` verving export_ifc het bestand van een ander open document
// zonder melding; dat tabblad wees er nog naar. Nu dezelfde doelcontrole als Opslaan als in de app: geweigerd, ook via een
// andere schrijfwijze van hetzelfde bestand. Het eigen bestand van het actieve document en een vrije naam blijven gewoon.
test('export_ifc met overwrite: true over het bestand van een ander open document: geweigerd, doel bytegelijk (knownbug 1907)', async () => {
  installFakeFs();
  resetToSingleEmptyDocument();
  loadSmallProject('Tabblad B');
  const other = `${HOME}/tabblad-b.ifc`;
  const otherText = 'ISO-10303-21;\nHEADER;\nENDSEC;\nDATA;\nENDSEC;\nEND-ISO-10303-21;\n';
  files.set(other, otherText);
  useAppStore.setState({ filePath: other });
  S().newDocument();
  loadSmallProject('Tabblad A');
  const own = `${HOME}/tabblad-a.ifc`;
  files.set(own, 'ISO-10303-21;\n');
  useAppStore.setState({ filePath: own });
  aliases.set(`${HOME}/Tabblad-B.ifc`, other);
  for (const path of [other, `${HOME}/Tabblad-B.ifc`]) {
    const error = await callErr('planner_export_ifc', { path, overwrite: true });
    assertEq(error.code, 'VALIDATION', `${path}: het bestand van een ander open document ⇒ validatiefout`);
    assert(error.error.includes('another open document') && error.error.includes('another path'),
      `${path}: de Engelse fout zegt waarom en wat wel kan (${error.error})`);
    assertEq(files.get(other), otherText, `${path}: het bestand van het andere document is bytegelijk`);
  }
  const ownExport = await callOk('planner_export_ifc', { path: own, overwrite: true });
  assertEq(ownExport.overwritten, true, 'het eigen bestand van het actieve document: vervangen zoals main');
  await callOk('planner_export_ifc', { path: `${HOME}/vrij.ifc` });
  assert(files.get(`${HOME}/vrij.ifc`)?.startsWith('ISO-10303-21') === true, 'een vrije naam: geschreven');
  assertEq(files.get(other), otherText, 'het bestand van het andere document blijft bytegelijk');
});

test('export_ifc over het eigen bestand legt de letterlijke kalenders vast (knownbug 1026, review #872 ronde 3)', async () => {
  const fs = installFakeFs();
  resetToSingleEmptyDocument();
  loadSmallProject('Export');
  const own = `${HOME}/eigen.ifc`;
  files.set(own, 'ISO-10303-21;\n');
  useAppStore.setState({ filePath: own, ifcLiteralCalendarIds: null });
  // Een urentaak van vier uur maakt de projectkalender letterlijk (T17).
  S().addTask({ name: 'Uurtaak', time: { ...S().tasks[0].time, durationUnit: 'hours', durationMinutes: 240 } });
  S().runCPM();
  await callOk('planner_export_ifc', { path: `${HOME}/ander.ifc` });
  assert(files.get(`${HOME}/ander.ifc`)!.includes("'LiteralTimes'"), 'de export schrijft de kalender letterlijk');
  assertEq(S().ifcLiteralCalendarIds, null, 'een export naar een ander bestand verandert de keuze niet');
  // Een andere schrijfwijze van hetzelfde bestand (zelfde identiteit) is het eigen bestand.
  aliases.set(`${HOME}/Eigen.ifc`, own);
  // Review #872 ronde 4 (Terra): schrijven en vastleggen onder de lock van Opslaan en AutoSave. Na de write vraagt de
  // export de identiteit op (`stat`); de lock moet dan nog vastzitten, anders kan AutoSave er tussendoor schrijven.
  const write = fs.writeTextFile;
  const stat = fs.stat!;
  let written = false;
  const busyAfterWrite: boolean[] = [];
  fs.writeTextFile = async (p, c) => { busyAfterWrite.push(isProjectFileWriteBusy()); await write(p, c); written = true; };
  fs.stat = async (p) => { if (written) busyAfterWrite.push(isProjectFileWriteBusy()); return stat(p); };
  await callOk('planner_export_ifc', { path: `${HOME}/Eigen.ifc`, overwrite: true });
  fs.writeTextFile = write;
  fs.stat = stat;
  assert(busyAfterWrite.length >= 2 && busyAfterWrite.every(Boolean),
    `de write en de identiteitscontrole erna staan onder de schrijflock (${JSON.stringify(busyAfterWrite)})`);
  // Review #872 ronde 5 (Terra): wachten op de lock is een await. Pauzeert de planner de AI tijdens het wachten, of
  // verandert het document (een opslag in de wachtrij), dan schrijft de export niets.
  const waitFor = async (during: () => void) => {
    let release!: () => void;
    const hold = runProjectFileWrite(() => new Promise<void>(r => { release = r; }), () => undefined);
    const before = files.get(own);
    const pending = callErr('planner_export_ifc', { path: own, overwrite: true });
    await new Promise(r => setTimeout(r, 50));
    during();
    release();
    await hold;
    const err = await pending;
    assertEq(files.get(own), before, 'het eigen bestand is niet geschreven');
    return err;
  };
  let pausedErr: McpToolErr;
  try {
    pausedErr = await waitFor(() => useAppStore.setState((s) => { s.ui.aiPaused = true; }));
  } finally {
    useAppStore.setState((s) => { s.ui.aiPaused = false; });
  }
  assertEq(pausedErr.code, 'PAUSED', 'pauze tijdens het wachten op de lock wint');
  // Review #872 ronde 5 (Sol): ook alleen-lezen, een dialoog, de sluitvraag en een documentwissel tijdens het wachten.
  const ownDoc = S().activeDocumentId;
  for (const [code, during, undo] of [
    ['READ_ONLY', () => useAppStore.setState((s) => { s.ui.aiReadOnly = true; }), () => useAppStore.setState((s) => { s.ui.aiReadOnly = false; })],
    ['DIALOG_OPEN', () => useAppStore.setState((s) => { s.ui.showProjectSettings = true; }), () => useAppStore.setState((s) => { s.ui.showProjectSettings = false; })],
    ['DIALOG_OPEN', () => useAppStore.setState((s) => { s.ui.pendingCloseDocId = ownDoc; }), () => useAppStore.setState((s) => { s.ui.pendingCloseDocId = null; })],
  ] as const) {
    let err: McpToolErr;
    try { err = await waitFor(during); } finally { undo(); }
    assertEq(err.code, code, `${code} tijdens het wachten op de lock wint, en er is niets geschreven`);
  }
  {
    let switchErr: McpToolErr;
    try {
      switchErr = await waitFor(() => { S().newDocument(); });
    } finally {
      S().switchDocument(ownDoc);
    }
    assert(['DOC_DRIFT', 'VALIDATION'].includes(switchErr.code), `een documentwissel tijdens het wachten weigert (${switchErr.code})`);
    assertEq(S().activeDocumentId, ownDoc, 'terug op het eigen document');
  }
  const changedErr = await waitFor(() => { S().addTask({ name: 'Tussendoor' }); });
  assertEq(changedErr.code, 'VALIDATION', 'een gewijzigd document tijdens het wachten ⇒ validatiefout');
  assert(changedErr.error.includes('changed while the export waited'), 'de Engelse fout zegt waarom');
  assert(files.get(own)!.includes("'LiteralTimes'"), 'het eigen bestand is nu letterlijk');
  assertEq(S().ifcLiteralCalendarIds, [S().calendar.id], 'een export over het eigen bestand legt de keuze vast');
});

test('export_ifc: pad buiten de $HOME-fs-scope ⇒ code SCOPE (ook via ..-traversal)', async () => {
  installFakeFs();
  resetToSingleEmptyDocument();
  loadSmallProject('Export');

  const outside = await callErr('planner_export_ifc', { path: '/etc/opgeslagen.ifc' });
  assertEq(outside.code, 'SCOPE', 'buiten $HOME ⇒ SCOPE');
  assert(outside.error.includes(HOME), 'de fout legt uit welke scope wél mag');

  const traversal = await callErr('planner_export_ifc', { path: `${HOME}/../../etc/opgeslagen.ifc` });
  assertEq(traversal.code, 'SCOPE', '..-traversal buiten de scope wordt genormaliseerd en geweigerd');
  assertEq(files.size, 0, 'er is niets geschreven');

  const relative = await callErr('planner_export_ifc', { path: 'plan.ifc' });
  assertEq(relative.code, 'SCOPE', 'een relatief pad is niet te scopen ⇒ geweigerd');
});

test('bestandstools weigeren UNC/devicepaden vóór bestandstoegang (knownbug 213)', async () => {
  resetToSingleEmptyDocument();
  loadSmallProject('UNC-weigering');
  const unsupported = [
    String.raw`\\server\share\plan.ifc`, '//server/share/plan.ifc',
    String.raw`\\?\UNC\server\share\plan.ifc`, String.raw`\\?\C:\plan.ifc`,
    String.raw`\\.\C:\plan.ifc`, '///server/share/plan.ifc',
  ];
  for (const path of unsupported) {
    assertEq(normalizeAbsolutePath(path), null, `geen lokale interpretatie van ${path}`);
    const scope = checkScope(HOME, path);
    assert(!scope.ok && scope.reason.includes('not supported'), 'duidelijke niet-ondersteundmelding');
  }
  assertEq(normalizeAbsolutePath('/home/tester//sub/../plan.ifc'), '/home/tester/plan.ifc', 'lokaal POSIX blijft werken');
  assertEq(normalizeAbsolutePath(String.raw`C:\Users\tester\sub\..\plan.ifc`), 'C:/Users/tester/plan.ifc', 'driveletter blijft werken');
  assert(checkScope('C:/Users/tester', 'c:/users/TESTER/plan.ifc').ok, 'lokale Windows-scope blijft hoofdletterongevoelig');
  // 331: een lokale wortelmap mag bij tilde-expansie geen kunstmatig UNC-pad worden.
  for (const [home, expected] of [['/', '/plan.ifc'], ['/home/tester/', '/home/tester/plan.ifc'],
    ['C:/', 'C:/plan.ifc'], ['C:\\', 'C:/plan.ifc']]) {
    for (const input of ['~/plan.ifc', String.raw`~\plan.ifc`]) {
      const scope = checkScope(home, input);
      assert(scope.ok, `lokale tilde-expansie toegestaan: ${home} + ${input}`);
      if (scope.ok) assertEq(scope.path, expected, 'precies één scheidingsteken aan de wortel');
    }
  }
  assert(!checkScope('/', '~/../plan.ifc').ok, 'boven de lokale wortel blijft geweigerd');
  const rootFs = installFakeFs();
  rootFs.homeDir = async () => '/';
  const rootExport = await exportRpc('~/plan.ifc');
  assert(rootExport.ok, 'echte dispatcher expandeert tilde onder de lokale wortel');
  assert(files.has('/plan.ifc') && !files.has('//plan.ifc'), 'export schrijft alleen het lokale pad via de fake fs');

  for (const [home, path] of [
    ...unsupported.map(path => [HOME, path]),
    [String.raw`\\server\share`, '~/plan.ifc'],
    ['//server/share', '/server/share/plan.ifc'],
    ['//', '~/plan.ifc'],
    ['//server/share/', '~/plan.ifc'],
  ]) {
    const fs = installFakeFs();
    fs.homeDir = async () => home;
    let access = 0;
    const unexpected = async (): Promise<never> => { access++; throw new Error('bestandstoegang vóór scopeweigering'); };
    fs.exists = unexpected;
    fs.readFile = unexpected;
    fs.readTextFile = unexpected;
    fs.writeTextFile = unexpected;
    fs.confine = unexpected;
    for (const tool of ['planner_export_ifc', 'planner_import_schedule']) {
      const result = await callErr(tool, { path });
      assertEq(result.code, 'SCOPE', `${tool}: geen verkeerde lokale padinterpretatie`);
      assert(result.error.includes('not supported'), `${tool}: duidelijke UNC-melding`);
    }
    assertEq(access, 0, 'geen fysieke controle, lees- of schrijfactie');
  }
});

test('export_ifc: SIBLING-PREFIX-ontsnapping ⇒ SCOPE (de scope-grens loopt op mapniveau)', async () => {
  installFakeFs();
  resetToSingleEmptyDocument();
  loadSmallProject('Export');

  // `/home/tester-evil/…` deelt de TEKSTprefix `/home/tester` met de home-map maar ligt er buiten.
  // Een naïeve `startsWith(home)` zou dit doorlaten — dit is de enige plek waar de AI buiten de app
  // kan schrijven, dus de mapgrens moet vastgepind zijn.
  const sibling = await callErr('planner_export_ifc', { path: `${HOME}-evil/x.ifc` });
  assertEq(sibling.code, 'SCOPE', 'een buurmap met dezelfde tekstprefix valt BUITEN de scope');

  // Idem voor de `~`-expansie: alleen `~` en `~/…` zijn de home-map; `~evil` is een ándere gebruiker.
  const tildeUser = await callErr('planner_export_ifc', { path: '~evil/x.ifc' });
  assertEq(tildeUser.code, 'SCOPE', "'~evil' is niet de home-map van deze gebruiker ⇒ geweigerd");

  // Ter contrast: de home-map zelf mét slash is wél binnen de scope.
  await callOk('planner_export_ifc', { path: '~/binnen-scope.ifc' });
  assert(files.has(`${HOME}/binnen-scope.ifc`), '~/ expandeert naar de home-map en mag wél');
  assertEq(files.size, 1, 'de twee ontsnappingspogingen hebben niets geschreven');
});

test('export_ifc: bestaand bestand zonder overwrite ⇒ nette fout; mét overwrite:true ⇒ ok', async () => {
  installFakeFs();
  resetToSingleEmptyDocument();
  loadSmallProject('Export');
  const path = `${HOME}/plan.ifc`;
  files.set(path, 'BESTAAND BESTAND');

  const err = await callErr('planner_export_ifc', { path });
  assertEq(err.code, 'VALIDATION', 'overschrijven zonder toestemming is een nette weigering');
  assert(err.error.includes('overwrite'), 'de fout noemt de vereiste overwrite-vlag');
  assertEq(files.get(path), 'BESTAAND BESTAND', 'het bestaande bestand is ONgemoeid');

  await callOk('planner_export_ifc', { path, overwrite: true });
  assert(files.get(path)!.startsWith('ISO-10303-21'), 'met overwrite:true wordt het bestand vervangen');
});

// Review #336 punt 4 (issue #292): de app verandert een bestandstype nooit stil. Een document dat als
// IFC2X3 is geopend (een schema dat de app niet schrijft) heeft een open schemavraag; exporteren over
// zijn EIGEN bestand zou dat bestand stil IFC 4.3 ADD2 maken ⇒ geweigerd, ook met overwrite:true. Naar
// een ander pad mag het; dan meldt het antwoord welk schema het werd, en de export draagt geen markering
// "IFC2X3" die niet bij zijn kop past.
const zetSchemaVraag = (path: string | null, schema: 'IFC4' | undefined, open: string) => {
  useAppStore.setState((s) => {
    s.filePath = path;
    if (schema) s.project.ifcSchema = schema; else delete s.project.ifcSchema;
    s.project.ifcSchemaUnconfirmed = open;
  });
};
test('export_ifc: IFC2X3-document over zijn eigen pad ⇒ VALIDATION; het bestand blijft ongemoeid', async () => {
  installFakeFs();
  resetToSingleEmptyDocument();
  loadSmallProject('Export');
  const own = `${HOME}/modellen/model-2x3.ifc`;
  files.set(own, 'ORIGINEEL IFC2X3');
  zetSchemaVraag(own, undefined, 'IFC2X3');

  const err = await callErr('planner_export_ifc', { path: own, overwrite: true });
  assertEq(err.code, 'VALIDATION', 'over het eigen bestand met een niet-schrijfbaar schema ⇒ geweigerd');
  assert(err.error.includes('IFC2X3') && err.error.includes('IFC4X3_ADD2'), 'de fout noemt het schema van het bestand en wat het zou worden');
  assertEq(files.get(own), 'ORIGINEEL IFC2X3', 'het eigen bestand is ONgemoeid');
  // Dezelfde map, maar via ~ en een omweg geschreven: ook het eigen pad.
  const viaTilde = await callErr('planner_export_ifc', { path: '~/modellen/../modellen/model-2x3.ifc', overwrite: true });
  assertEq(viaTilde.code, 'VALIDATION', 'het eigen pad wordt herkend na normaliseren');
  assertEq(S().project.ifcSchemaUnconfirmed, 'IFC2X3', 'het document houdt zijn vraag');
});

test('export_ifc: IFC2X3-document naar een ander pad ⇒ ok, het antwoord meldt het schema, geen valse markering', async () => {
  installFakeFs();
  resetToSingleEmptyDocument();
  loadSmallProject('Export');
  zetSchemaVraag(`${HOME}/model-2x3.ifc`, undefined, 'IFC2X3');
  const other = `${HOME}/kopie.ifc`;

  const data = await callOk('planner_export_ifc', { path: other });
  assertEq(data.ifcSchema, 'IFC4X3_ADD2', 'het antwoord meldt het geschreven schema');
  assert(typeof data.schemaNotice === 'string' && data.schemaNotice.includes('IFC2X3'), 'en dat het bestand als IFC2X3 geopend was');
  const written = files.get(other)!;
  assert(written.includes("FILE_SCHEMA(('IFC4X3_ADD2'));"), 'de kop is IFC4X3_ADD2');
  assert(!written.includes("'IfcSchemaUnconfirmed'"), 'geen markering IFC2X3 die niet bij de kop past');
  assertEq(S().project.ifcSchemaUnconfirmed, 'IFC2X3', 'het document houdt zijn vraag');

  // Review #519, sidefinding 188: de gekozen kopienaam is nieuw, het oude tijdelijke pad kan
  // toch al naar de bron wijzen. Doorloop de echte tool + schrijfadapter op het CI-filesysteem.
  const root = mkdtempSync(join(tmpdir(), 'ops-mcp-export-'));
  const ipc = installNodeFileIpc();
  const previousGetFs = fileToolDeps.getFs;
  const source = join(root, 'bron.ifc');
  const target = join(root, 'kopie.ifc');
  const legacy = target + USER_FILE_TMP_SUFFIX;
  try {
    const { stat } = await import('@tauri-apps/plugin-fs');
    // Afgeleid objecttype: standalone past dit op McpFileFs, en ook na #519 met verplichte stat.
    // De echte plugin-JS-client houdt daarbij dezelfde foutvorm als de toekomstige schemaguard.
    const fs = {
      homeDir: async () => root,
      exists: async (p: string) => existsSync(p),
      stat,
      writeTextFile: writeUserTextFileTauri,
      readTextFile: async (p: string) => readFileSync(p, 'utf8'),
      readFile: async (p: string) => readFileSync(p),
    };
    fileToolDeps.getFs = async () => fs;
    for (const preplaced of (sep === '\\' ? ['file', 'missing'] : ['symlink', 'file', 'missing'])) {
      rmSync(target, { force: true });
      rmSync(legacy, { force: true });
      writeFileSync(source, 'ORIGINEEL IFC2X3');
      if (preplaced === 'symlink') symlinkSync(source, legacy);
      if (preplaced === 'file') writeFileSync(legacy, 'ANDERMANS TMP');
      const missing = await fs.stat(target).then(() => null, (error: unknown) => error);
      assertEq(missing, `failed to get metadata of path: ${target} with error: No such file or directory (os error 2)`, 'nieuw doel gebruikt plugin-ENOENT/2, geen rauwe Node-fout');
      if (preplaced === 'symlink') {
        const linkInfo = await fs.stat(legacy);
        const sourceInfo = await fs.stat(source);
        assertEq([linkInfo.isFile, linkInfo.dev, linkInfo.ino], [true, sourceInfo.dev, sourceInfo.ino], 'stat volgt de tijdelijke bronlink');
      }
      zetSchemaVraag(source, undefined, 'IFC2X3');
      const result = await callOk('planner_export_ifc', { path: target });
      assertEq(result.ifcSchema, 'IFC4X3_ADD2', `${preplaced}: schema van kopie gemeld`);
      assert(readFileSync(target, 'utf8').includes("FILE_SCHEMA(('IFC4X3_ADD2'));"), `${preplaced}: volledige IFC-kopie`);
      assertEq(readFileSync(source, 'utf8'), 'ORIGINEEL IFC2X3', `${preplaced}: bron intact`);
      assertEq(S().project.ifcSchemaUnconfirmed, 'IFC2X3', `${preplaced}: schemavraag niet beantwoord door export`);
      if (preplaced === 'symlink') assertEq(readlinkSync(legacy), source, 'oude tijdelijke link behouden');
      if (preplaced === 'file') assertEq(readFileSync(legacy, 'utf8'), 'ANDERMANS TMP', 'oud tijdelijk bestand behouden');
      assertEq(readdirSync(root).length, preplaced === 'missing' ? 2 : 3, 'geen eigen tijdelijke resten');
    }

    // Schrijven van de kopie mislukt halverwege: geen succesantwoord, bron én oude kopie intact.
    ipc.faults.writeErrorAfter = 5;
    const before = readFileSync(target, 'utf8');
    const failure = await callErr('planner_export_ifc', { path: target, overwrite: true });
    assertEq(failure.code, 'INTERNAL', 'schrijffout bereikt de MCP-client');
    assert(failure.error.includes('No space left'), 'MCP-fout behoudt de echte schrijfreden');
    assertEq([readFileSync(source, 'utf8'), readFileSync(target, 'utf8')], ['ORIGINEEL IFC2X3', before], 'bron en bestaande kopie niet afgekapt');
    assertEq(readdirSync(root).sort(), ['bron.ifc', 'kopie.ifc'], 'alleen eigen halffabricaat opgeruimd');
    assertEq(ipc.openHandles(), 0, 'geen gelekte handles na fout');
  } finally {
    fileToolDeps.getFs = previousGetFs;
    ipc.dispose();
    rmSync(root, { recursive: true, force: true });
  }
});

test('export_ifc: case-alias en links beschermen dezelfde IFC2X3-inhoud via tools/call', async () => {
  installFakeFs();
  resetToSingleEmptyDocument();
  loadSmallProject('Identiteit');
  const own = `${HOME}/modellen/Model.ifc`;
  files.set(own, 'ORIGINEEL IFC2X3');
  zetSchemaVraag(own, undefined, 'IFC2X3');
  const before = { path: S().filePath, dirty: S().isDirty, question: S().project.ifcSchemaUnconfirmed };
  for (const target of [
    `${HOME}/modellen/model.ifc`, // case-insensitive volume: hetzelfde OS-object
    `${HOME}/symlink.ifc`,
    `${HOME}/hardlink.ifc`,
    `${HOME}/maplink/Model.ifc`,
  ]) {
    aliases.set(target, own);
    const result = await exportRpc(target);
    assert(!result.ok && result.code === 'VALIDATION' && result.error.includes('IFC2X3'),
      `${target}: dezelfde bestandsidentiteit weigert de stille schemawijziging`);
    assertEq(files.get(own), 'ORIGINEEL IFC2X3', 'geen alias mag de originele inhoud vervangen');
  }
  assertEq(files.size, 1, 'er is ook geen kopie of halffabricaat gemaakt');
  assertEq({ path: S().filePath, dirty: S().isDirty, question: S().project.ifcSchemaUnconfirmed }, before,
    'de geweigerde export verandert opslagdoel, dirty-status en schemavraag niet');

  // Ook als het geopende pad de link is, moet de echte doelnaam beschermd blijven.
  zetSchemaVraag(`${HOME}/symlink.ifc`, undefined, 'IFC2X3');
  const reverse = await exportRpc(own);
  assert(!reverse.ok && reverse.code === 'VALIDATION', 'bronlink en echt exportpad zijn hetzelfde bestand');
  assertEq(files.get(own), 'ORIGINEEL IFC2X3', 'de omgekeerde alias blijft eveneens onaangeroerd');
});

test('export_ifc: case-sensitive volume houdt twee bestaande namen uit elkaar, met overwrite-toestemming', async () => {
  installFakeFs();
  resetToSingleEmptyDocument();
  loadSmallProject('Verschillende bestanden');
  const own = `${HOME}/Model.ifc`;
  const other = `${HOME}/model.ifc`;
  // Zelfs gelijke inhoud bewijst geen identiteit; de twee bestanden hebben verschillende inodes.
  files.set(own, 'ORIGINEEL IFC2X3');
  files.set(other, 'ORIGINEEL IFC2X3');
  zetSchemaVraag(own, undefined, 'IFC2X3');
  const denied = await exportRpc(other, false);
  assert(!denied.ok && denied.code === 'VALIDATION' && denied.error.includes('overwrite'),
    'een ander bestaand bestand vereist nog steeds expliciete overschrijftoestemming');
  assertEq(files.get(other), 'ORIGINEEL IFC2X3', 'zonder toestemming blijft ook de kopie ongemoeid');
  const result = await exportRpc(other);
  assert(result.ok, 'een bewezen ander bestand mag met toestemming worden vervangen');
  assert(files.get(other)!.includes("FILE_SCHEMA(('IFC4X3_ADD2'));"), 'de andere naam krijgt de export');
  assertEq(files.get(own), 'ORIGINEEL IFC2X3', 'het geopende bestand houdt zijn oorspronkelijke schema');
  assertEq(S().filePath, own, 'een export verzet het opslagdoel niet');
  assertEq(S().project.ifcSchemaUnconfirmed, 'IFC2X3', 'de open vraag blijft bij het document');
});

test('export_ifc: onbekende identiteit en metadatarechten falen veilig; een nieuw doel blijft mogelijk', async () => {
  const fs = installFakeFs();
  resetToSingleEmptyDocument();
  loadSmallProject('Metadata');
  const own = `${HOME}/Model.ifc`;
  const target = `${HOME}/ander.ifc`;
  files.set(own, 'ORIGINEEL IFC2X3');
  files.set(target, 'BESTAAND');
  zetSchemaVraag(own, undefined, 'IFC2X3');
  const originalStat = fs.stat;
  fs.stat = async () => ({ isFile: true, dev: null, ino: null }); // plugin-fs op Windows
  const unknown = await exportRpc(target);
  assert(!unknown.ok && unknown.code === 'VALIDATION' && unknown.error.includes('identity'),
    'ontbrekende IDs worden niet door een padgok vervangen');
  fs.stat = async () => { throw 'forbidden path: metadata'; };
  fs.exists = async () => false; // Path::exists maskeert ook sommige metadatafouten
  const forbidden = await exportRpc(target);
  assert(!forbidden.ok && forbidden.code === 'VALIDATION', 'exists:false maakt een metadatafout niet tot een vrij doel');
  assertEq([...files.values()], ['ORIGINEEL IFC2X3', 'BESTAAND'], 'geen bestaand bestand aangeraakt');

  fs.stat = async p => p === own ? { isFile: true, dev: null, ino: null } : originalStat(p);
  const fresh = await exportRpc(`${HOME}/nieuw/model.ifc`, false);
  assert(fresh.ok, 'een aantoonbaar nieuw doel mag ook zonder bruikbare bron-ID en in een nog niet bestaande map');
  assertEq(files.get(own), 'ORIGINEEL IFC2X3', 'de nieuwe export raakt de bron niet');
});

test('export_ifc: een bron buiten de lexicale home-scope kan via een toegestane alias hetzelfde bestand zijn', async () => {
  installFakeFs();
  resetToSingleEmptyDocument();
  loadSmallProject('Bron buiten home');
  const own = '/mnt/model.ifc'; // eerder door de bestandskiezer vrijgegeven
  const target = `${HOME}/link.ifc`;
  files.set(own, 'ORIGINEEL IFC2X3');
  aliases.set(target, own);
  zetSchemaVraag(own, undefined, 'IFC2X3');
  const result = await exportRpc(target);
  assert(!result.ok && result.code === 'VALIDATION', 'de bron wordt niet vanwege zijn pad buiten de identiteitscontrole gelaten');
  assertEq(files.get(own), 'ORIGINEEL IFC2X3', 'ook dit bronbestand blijft beschermd');
});

test('export_ifc: site- en browserhandle-doelen worden nooit als lokaal pad vergeleken', async () => {
  for (const kind of ['site', 'handle'] as const) {
    const fs = installFakeFs();
    resetToSingleEmptyDocument();
    loadSmallProject('Geen lokaal opslagdoel');
    const target = `${HOME}/weergavenaam.ifc`;
    zetSchemaVraag(target, undefined, 'IFC2X3');
    useAppStore.setState(s => {
      if (kind === 'site') s.siteFileId = 'site-bestand';
      else s.fileHandle = { kind: 'file', name: 'weergavenaam.ifc' } as FileSystemFileHandle;
    });
    fs.stat = async () => { throw new Error('Een site-id of handle is geen lokaal pad'); };
    const result = await exportRpc(target, false);
    assert(result.ok, `${kind}: filePath is een weergavenaam, niet het lokale opslagdoel`);
  }
});

test('export_ifc: pauze, alleen-lezen, dialoog, documentdrift en doel-/schemawijziging tijdens stat blokkeren schrijven', async () => {
  const cases: Array<{ code: string; change(): void }> = [
    { code: 'PAUSED', change: () => S().setAiPaused(true) },
    { code: 'READ_ONLY', change: () => S().setAiReadOnly(true) },
    { code: 'DIALOG_OPEN', change: () => S().setUI({ showTaskDialog: true }) },
    { code: 'DOC_DRIFT', change: () => { S().newDocument(); } },
    { code: 'VALIDATION', change: () => { useAppStore.setState(s => { s.filePath = `${HOME}/kopie.ifc`; }); } },
    { code: 'VALIDATION', change: () => { useAppStore.setState(s => { s.project.ifcSchema = 'IFC4'; }); } },
    { code: 'VALIDATION', change: () => { useAppStore.setState(s => { delete s.project.ifcSchemaUnconfirmed; }); } },
  ];
  for (const scenario of cases) {
    const fs = installFakeFs();
    resetToSingleEmptyDocument();
    loadSmallProject('Late guard');
    const own = `${HOME}/bron.ifc`;
    const target = `${HOME}/kopie.ifc`;
    files.set(own, 'ORIGINEEL IFC2X3');
    files.set(target, 'BESTAAND');
    zetSchemaVraag(own, undefined, 'IFC2X3');
    const originalStat = fs.stat;
    let changed = false;
    fs.stat = async p => {
      const info = await originalStat(p);
      if (!changed) { changed = true; scenario.change(); }
      return info;
    };
    try {
      const result = await exportRpc(target);
      assert(!result.ok && result.code === scenario.code, `wijziging tijdens stat ⇒ ${scenario.code}`);
      assertEq([...files.values()], ['ORIGINEEL IFC2X3', 'BESTAAND'], 'na een late guard is niets geschreven');
    } finally {
      S().setAiPaused(false);
      S().setAiReadOnly(false);
      S().setUI({ showTaskDialog: false });
    }
  }
});

test('export_ifc: meldt het schema; een IFC4-document mag over zijn eigen pad (het type blijft IFC4)', async () => {
  installFakeFs();
  resetToSingleEmptyDocument();
  loadSmallProject('Export');
  const plain = await callOk('planner_export_ifc', { path: `${HOME}/gewoon.ifc` });
  assertEq([plain.ifcSchema, plain.schemaNotice], ['IFC4X3_ADD2', undefined], 'een gewoon project: de standaard, zonder melding');

  const own = `${HOME}/model-ifc4.ifc`;
  files.set(own, 'ORIGINEEL IFC4');
  zetSchemaVraag(own, 'IFC4', 'IFC4');
  const data = await callOk('planner_export_ifc', { path: own, overwrite: true });
  assertEq([data.ifcSchema, data.overwritten], ['IFC4', true], 'het eigen IFC4-bestand blijft IFC4');
  assert(files.get(own)!.includes("FILE_SCHEMA(('IFC4'));"), 'de kop is IFC4');
});

// =================================================================================================
// 9. import_schedule
// =================================================================================================
test('import_schedule: hergebruikt een leeg-en-ongewijzigd actief tabblad (geen extra document)', async () => {
  installFakeFs();
  resetToSingleEmptyDocument();
  loadSmallProject('Bron voor import');
  const ifc = writeIFC(buildWriteIFCInput(S(), 'planOnly'));
  const path = `${HOME}/onderaannemer.ifc`;
  files.set(path, ifc);

  const pristineId = S().newDocument(); // leeg + ongewijzigd ⇒ pristine
  const docsBefore = S().documents.length;
  const ctx = makeCtx({ expectedDocId: pristineId });

  const data = await callOk('planner_import_schedule', { path }, ctx);
  assertEq(S().documents.length, docsBefore, 'het pristine tabblad is HERGEBRUIKT (geen extra document)');
  assertEq(S().activeDocumentId, pristineId, 'hetzelfde document blijft actief');
  assertEq(data.documentId, pristineId, 'de respons meldt het hergebruikte document');
  assertEq(data.reusedActiveTab, true, 'de respons meldt expliciet dat het tabblad hergebruikt is');
  assertEq(data.documentsOpened, 1, 'de bestaande enkelprojectrespons meldt één geopend document');
  assertEq(data.documents?.map((document: { documentId: string }) => document.documentId), [pristineId],
    'de enkelprojectrespons blijft compatibel en vult de documentinventaris aan');
  assert(S().tasks.length > 0, 'de planning is ingeladen');
  assertEq(data.tasks, S().tasks.length, 'de respons meldt het aantal geïmporteerde taken');
  assertEq(ctx.expectedDocId, pristineId, 'het drift-anker wijst naar het resulterende document');
});

test('import_schedule: niet-pristine tabblad ⇒ NIEUW document + drift-anker verzet mee', async () => {
  installFakeFs();
  resetToSingleEmptyDocument();
  loadSmallProject('Master');
  const path = `${HOME}/onderaannemer.ifc`;
  files.set(path, writeIFC(buildWriteIFCInput(S(), 'planOnly')));

  const masterId = S().activeDocumentId;
  const docsBefore = S().documents.length;
  const ctx = makeCtx({ expectedDocId: masterId });

  const data = await callOk('planner_import_schedule', { path }, ctx);
  assertEq(S().documents.length, docsBefore + 1, 'een gevuld tabblad wordt niet overschreven ⇒ nieuw document');
  assert(data.documentId !== masterId, 'het importdocument is een ander document');
  assertEq(S().activeDocumentId, data.documentId, 'het importdocument is actief');
  assertEq(data.reusedActiveTab, false, 'de respons meldt dat er een nieuw tabblad is');
  assertEq(ctx.expectedDocId, data.documentId, 'het drift-anker verzet mee (anders zet de import zichzelf klem)');
});

test('import_schedule (#804, knownbug 1957): een pad dat al open is ⇒ met de flag het bestaande document, met de flag uit een nieuw', async () => {
  const fs = installFakeFs();
  resetToSingleEmptyDocument();
  loadSmallProject('Kantoor');
  const path = `${HOME}/kantoor.ifc`;
  const link = `${HOME}/link-naar-kantoor.ifc`;
  const ifc = writeIFC(buildWriteIFCInput(S(), 'planOnly'));
  files.set(path, ifc);
  files.set(link, ifc);
  aliases.set(link, path);
  try {
    useAppStore.setState((s) => { s.ui.featureFlags = { ifcForeignContent: true }; });
    S().newDocument();
    const ctx = makeCtx({ expectedDocId: S().activeDocumentId });
    const first = await callOk('planner_import_schedule', { path }, ctx);
    const kantoorId = first.documentId as string;
    assertEq(first.alreadyOpen, undefined, 'de eerste import is gewoon een import');
    assertEq(S().knownTargetFingerprint, null, 'buiten de desktopapp is een pad geen opslagdoel: het tabblad kent zijn versie niet');
    assertEq(S().ifcSource, null, 'een gewone planning houdt geen bron vast');
    const read = new TextEncoder().encode(ifc);
    const known = { sha256: createHash('sha256').update(read).digest('hex'), byteLength: read.byteLength, origin: 'opened' as const };
    useAppStore.setState((st) => { st.knownTargetFingerprint = known; });
    S().addTask({ name: 'Onopgeslagen werk' });
    const work = { tasks: S().tasks.map(t => t.name), isDirty: S().isDirty };
    const masterId = S().newDocument();
    loadSmallProject('Ander project');
    const docsBefore = S().documents.length;
    const history = [S().historyEvents, S().nextHistorySequence];
    {
      const label = 'hetzelfde pad';
      S().switchDocument(masterId);
      const ctx2 = makeCtx({ expectedDocId: masterId });
      const again = await callOk('planner_import_schedule', { path }, ctx2);
      assertEq(S().documents.length, docsBefore, `${label}: geen nieuw document`);
      assertEq([S().activeDocumentId, again.documentId], [kantoorId, kantoorId], `${label}: het open document is actief en teruggegeven`);
      assertEq([again.alreadyOpen, again.documentsOpened, again.reusedActiveTab], [true, 0, false], `${label}: alreadyOpen, niets geopend`);
      assertEq(again.documents?.map((d: { documentId: string }) => d.documentId), [kantoorId], `${label}: de inventaris noemt het open document`);
      assert(typeof again.notice === 'string' && again.notice.includes('already open') && again.notice.includes('unsaved changes'),
        `${label}: een korte Engelse tekst voor de AI`);
      assertEq({ tasks: S().tasks.map(t => t.name), isDirty: S().isDirty }, work, `${label}: het document houdt zijn werk`);
      assert(S().historyEvents === history[0] && S().nextHistorySequence === history[1], `${label}: ongedaan maken onveranderd`);
      assertEq(ctx2.expectedDocId, kantoorId, `${label}: het drift-anker wijst naar het open document`);
      assertEq([again.changedOnDisk, S().documents.some(d => d.changedOnDisk)], [undefined, false],
        `${label}: dezelfde versie, geen melding`);
    }

    const stat = fs.stat;
    let stats = 0;
    fs.stat = async (p) => { stats++; return stat(p); };
    S().switchDocument(masterId);
    const viaLink = await callOk('planner_import_schedule', { path: link }, makeCtx({ expectedDocId: masterId }));
    assertEq([S().documents.length, stats, 'alreadyOpen' in viaLink], [docsBefore + 1, 0, false],
      'een link: een eigen document, geen stat, geen alreadyOpen');
    assertEq(S().getOpenDocumentPayloads().find(d => d.id === kantoorId)?.payload.filePath, path, 'een link: Kantoor onaangeroerd');
    S().closeDocument(viaLink.documentId as string);
    fs.stat = stat;

    const elsewhere = `${HOME}/kantoor-nieuwe-naam.ifc`;
    const readFile = fs.readFile;
    fs.readFile = async (p) => {
      fs.readFile = readFile;
      S().switchDocument(kantoorId);
      useAppStore.setState((st) => { st.filePath = elsewhere; });
      S().switchDocument(masterId);
      return readFile(p);
    };
    S().switchDocument(masterId);
    const moved = await callOk('planner_import_schedule', { path }, makeCtx({ expectedDocId: masterId }));
    assertEq(S().documents.length, docsBefore + 1, 'ander bestand tijdens het lezen: een nieuw document');
    assert(moved.documentId !== kantoorId && !('alreadyOpen' in moved), 'een ander document, zonder alreadyOpen');
    assertEq([S().filePath, S().tasks.some(t => t.name === 'Onopgeslagen werk')], [path, false], 'de inhoud van het gevraagde bestand');
    assertEq(S().getOpenDocumentPayloads().find(d => d.id === kantoorId)?.payload.filePath, elsewhere, 'het oude tabblad houdt zijn nieuwe naam');
    S().closeDocument(moved.documentId as string);

    S().switchDocument(masterId);
    fs.readFile = async (p) => {
      fs.readFile = readFile;
      useAppStore.setState((st) => { st.filePath = path; st.knownTargetFingerprint = known; });
      return readFile(p);
    };
    const saved = await callOk('planner_import_schedule', { path }, makeCtx({ expectedDocId: masterId }));
    assertEq([S().documents.length, saved.documentId, saved.alreadyOpen], [docsBefore, masterId, true],
      'Opslaan als tijdens het lezen: het tabblad dat nu op het pad staat, geen tweede');
    assertEq(S().getOpenDocumentPayloads().filter(d => d.payload.filePath === path).length, 1, 'één tabblad op het pad');
    useAppStore.setState((st) => { st.filePath = null; });

    useAppStore.setState((s) => { s.ui.featureFlags = {}; });
    S().switchDocument(masterId);
    const off = await callOk('planner_import_schedule', { path }, makeCtx({ expectedDocId: masterId }));
    assertEq(S().documents.length, docsBefore + 1, 'flag uit: een nieuw document');
    assertEq(S().filePath, path, 'flag uit: het gevraagde pad');
    assert(off.documentId !== kantoorId && !('alreadyOpen' in off), 'flag uit: een ander document, zonder alreadyOpen');
    assertEq(S().tasks.some(t => t.name === 'Onopgeslagen werk'), false, 'flag uit: de inhoud van het bestand');
  } finally {
    useAppStore.setState((s) => { s.ui.featureFlags = {}; });
  }
});

test('import_schedule: IFC neemt het bronpad over als opslagdoel, CSV NIET (Ctrl+S mag de bron niet overschrijven)', async () => {
  installFakeFs();
  resetToSingleEmptyDocument();
  loadSmallProject('Bron');
  const s = S();
  const csvPath = `${HOME}/onderaannemer.csv`;
  files.set(csvPath, writeCSV(s.project, s.calendar, s.tasks, s.sequences, s.resources, s.assignments));
  const ifcPath = `${HOME}/onderaannemer.ifc`;
  files.set(ifcPath, writeIFC(buildWriteIFCInput(s, 'planOnly')));

  // Knownbug 128: ook via MCP een gevulde onherkende datum weigeren vóór openAsDocument.
  const badPath = `${HOME}/onleesbaar.csv`;
  const ctx = makeCtx({ expectedDocId: s.activeDocumentId });
  const headers = ['Name', 'Duration', 'Start', 'Finish', 'Actual Start', 'Actual Finish'];
  for (const index of [2, 3, 4, 5]) {
    const row = ['Onleesbaar', '1', '2015-01-06', '2015-01-06', '', ''];
    row[index] = '2 maart 2026';
    const content = [headers.join(';'), 'Geldig;1;2015-01-05;2015-01-05;;', row.join(';')].join('\n');
    files.set(badPath, content);
    const before = S();
    const documentsBefore = JSON.stringify(before.getOpenDocumentPayloads());
    const error = await callErr('planner_import_schedule', { path: badPath }, ctx);
    assertEq(error.code, 'VALIDATION', 'onherkende CSV-datum ⇒ validatiefout');
    assert(error.error.includes('CSV record 3') && error.error.includes(headers[index])
      && error.error.includes('2 maart 2026') && error.error.includes('DD/MM/YYYY'),
    'de Engelse fout noemt rij, oorspronkelijke kolom, celwaarde en ondersteunde vormen');
    assertEq(S().activeDocumentId, before.activeDocumentId, 'geen documentwissel bij weigering');
    assert(S().documents === before.documents && S().tasks === before.tasks && S().project === before.project,
      'geen nieuw of gedeeltelijk geladen document, ook niet van de geldige eerste rij');
    assertEq(JSON.stringify(S().getOpenDocumentPayloads()), documentsBefore, 'alle documentvelden blijven gelijk');
    assert(S().historyEvents === before.historyEvents, 'geen undo-mutatie');
    assertEq(S().nextHistorySequence, before.nextHistorySequence, 'geen verbruikte undo-volgorde');
    assert(S().ui.notifications === before.ui.notifications, 'MCP gebruikt het bestaande foutantwoord zonder extra toast');
    assertEq(S().filePath, before.filePath, 'het opslagdoel blijft staan');
    assertEq(S().isDirty, before.isDirty, 'de dirty-status blijft staan');
    assertEq(ctx.expectedDocId, s.activeDocumentId, 'het drift-anker blijft staan');
    assertEq(files.get(badPath), content, 'de CSV-bron blijft intact');
  }

  const csv = await callOk('planner_import_schedule', { path: csvPath });
  assertEq(csv.format, 'CSV', 'de extensie bepaalt het formaat');
  // Opslaan schrijft ALTIJD IFC: met csvPath als opslagdoel zou een Ctrl+S het CSV-bronbestand van
  // de gebruiker met IFC-inhoud overschrijven.
  assertEq(S().filePath, null, 'na een CSV-import heeft het document GEEN opslagdoel');
  assertEq(csv.filePath, null, 'en de respons meldt dat ook');
  assert(String(csv.notice).includes('save target'), 'de respons benoemt het ontbrekende opslagdoel');
  assert(String(csv.notice).includes('calendar'), 'en het CSV-kalenderverlies');

  const ifc = await callOk('planner_import_schedule', { path: ifcPath });
  assertEq(ifc.format, 'IFC', 'IFC wordt als native formaat herkend');
  assertEq(S().filePath, ifcPath, 'een IFC-import neemt het bronpad wél over (opslaan = terugschrijven)');
  assertEq(ifc.filePath, ifcPath, 'en de respons meldt dat opslagdoel');
});

// #804 fase 1a: een document met een vreemd deel (gebouwmodel) gaat nog niet naar IFC; met de flag `ifcForeignContent`
// leest import_schedule IFC als bytes, zoals Bestand → Openen.
test('export_ifc: weigert een document met een vreemd deel, en import_schedule leest met de flag als bytes (#804 fase 1a)', async () => {
  const fakeFs = installFakeFs();
  // De inhoudslezer hoort ook bij de proef naar een nieuw doel: alleen bewezen afwezig is toestemming.
  const scanned: string[] = [];
  fakeFs.scanTarget = async (p) => {
    scanned.push(p);
    const bytes = binFiles.get(p) ?? (files.has(p) ? new TextEncoder().encode(files.get(p)!) : undefined);
    return bytes ? await scanForeignTargetBytes(bytes) : null;
  };
  resetToSingleEmptyDocument();
  loadSmallProject('Met model');
  const bonsai = new Uint8Array(readFileSync(join(MCP_ROOT, 'tests/fixtures/ifc-foreign/council/proef-bonsai-achtig.ifc')));
  const bonsaiPath = `${HOME}/proef-bonsai-achtig.ifc`;
  setBinaryFile(bonsaiPath, bonsai);
  files.set(bonsaiPath, new TextDecoder().decode(bonsai));
  try {
    // Zonder flag: tekst, en de modelweigering zoals nu.
    const refused = await callErr('planner_import_schedule', { path: bonsaiPath });
    assert(refused.error.includes('building model'), 'zonder flag blijft de modelweigering');
    assertEq(readFileCalls.includes(bonsaiPath), false, 'zonder flag leest import_schedule IFC als tekst');

    // Met de echte flag: bytes, en het document krijgt de bron.
    useAppStore.setState((s) => { s.ui.featureFlags = { ifcForeignContent: true }; });
    const ctx = makeCtx();
    const imported = await callOk('planner_import_schedule', { path: bonsaiPath }, ctx);
    assertEq(readFileCalls.includes(bonsaiPath), true, 'met de flag leest import_schedule IFC als bytes');
    assert(S().ifcSource?.foreign === true && S().ifcSource?.bytes === bonsai, 'het document houdt de bron met het vreemde deel');
    assertEq(imported.filePath, bonsaiPath, 'het bestand is het opslagdoel');

    const task = S().tasks.find(t => !t.childIds.length && !t.isMilestone)!;
    S().updateTask(task.id, { time: { ...task.time, scheduleDuration: task.time.scheduleDuration + 1 } });
    S().runCPM();
    const target = `${HOME}/export/model.ifc`;
    const error = await callErr('planner_export_ifc', { path: target, overwrite: true }, ctx);
    assertEq(error.code, 'VALIDATION', 'een vreemd deel ⇒ validatiefout');
    assert(error.error.includes('merge-needs-phase2') && error.error.includes('another format'),
      'de Engelse fout zegt waarom en wat wel kan');
    assertEq(files.has(target), false, 'er is niets geschreven');

    // Zonder vreemd deel schrijft export_ifc gewoon, ook met de flag. Het modeldocument blijft open in een ander tabblad.
    S().newDocument();
    loadSmallProject('Zonder model');
    assertEq(S().ifcSource, null, 'een geladen planning zonder bestand heeft geen bron');
    // Fixronde 1: niet over het bronbestand van het andere open document met een vreemd deel.
    const sourceError = await callErr('planner_export_ifc', { path: bonsaiPath, overwrite: true });
    assertEq(sourceError.code, 'VALIDATION', 'het bronbestand van een document met een vreemd deel ⇒ validatiefout');
    // Fixronde 1 van #1071, punt 3: het open tabblad gaat voor (was de fout over het bronbestand van een open document).
    assert(sourceError.error.includes('file of another open document') && sourceError.error.includes('another path'),
      'de Engelse fout zegt waarom en wat wel kan');
    assertEq(files.get(bonsaiPath), new TextDecoder().decode(bonsai), 'het modelbestand is niet veranderd');
    // Fixronde 2 van #1071: met de flag uit (het modeltabblad blijft open) de reden en de tekst van main.
    useAppStore.setState((s) => { s.ui.featureFlags = {}; });
    const offError = await callErr('planner_export_ifc', { path: bonsaiPath, overwrite: true });
    useAppStore.setState((s) => { s.ui.featureFlags = { ifcForeignContent: true }; });
    assertEq(offError.code, 'VALIDATION', 'flag uit: validatiefout');
    assert(offError.error.includes('source file of an open document') && offError.error.includes('another path'),
      `flag uit: de tekst van main (${offError.error})`);
    assertEq(files.get(bonsaiPath), new TextDecoder().decode(bonsai), 'flag uit: het modelbestand is niet veranderd');
    await callOk('planner_export_ifc', { path: target, overwrite: true });
    assert(files.get(target)?.startsWith('ISO-10303-21') === true, 'zonder vreemd deel schrijft export_ifc');

    // Fixronde 2: met de flag ook niet over een bestaand bestand met een gebouwmodel dat niet open is (de app leest het
    // doel als stroom). Een bestaande eigen IFC mag; een onleesbaar doel weigert.
    const otherModelPath = `${HOME}/ander-model.ifc`;
    const otherModel = new Uint8Array(readFileSync(join(MCP_ROOT, 'tests/fixtures/ifc-foreign/model-ifc4.ifc')));
    setBinaryFile(otherModelPath, otherModel);
    const modelError = await callErr('planner_export_ifc', { path: otherModelPath, overwrite: true });
    assertEq(modelError.code, 'VALIDATION', 'een bestaand modelbestand ⇒ validatiefout');
    assert(modelError.error.includes('already contains a building model') && modelError.error.includes('another path'),
      'de Engelse fout zegt waarom en wat wel kan');
    assertEq(binFiles.get(otherModelPath), otherModel, 'het modelbestand is niet veranderd');
    assertEq(scanned.includes(otherModelPath), true, 'de app las het doel');
    await callOk('planner_export_ifc', { path: target, overwrite: true });
    assertEq(scanned.includes(target), true, 'een bestaande eigen IFC: gelezen, en hij mag');
    // Review van #870, ronde 6 (besluit Trias): een STEP-bestand waarin de grammatica geen datasectie vindt (hier een
    // kapotte bestandsnaam), weigert als doel: een scan zonder uitkomst is geen vrijbrief.
    const psetPath = `${HOME}/externe-pset.ifc`;
    const pset = new TextEncoder().encode(files.get(target)!.replace('ENDSEC;\nEND-ISO-10303-21;',
      "#99001=IFCPROPERTYSINGLEVALUE('ExternVeld',$,IFCTEXT('behouden'),$);\n" +
      "#99002=IFCPROPERTYSET('0abcdefghijkmnopqrstuv',$,'ExternPset',$,(#99001));\nENDSEC;\nEND-ISO-10303-21;"));
    setBinaryFile(psetPath, pset);
    const psetError = await callErr('planner_export_ifc', { path: psetPath, overwrite: true });
    assertEq(psetError.code, 'VALIDATION', 'gesloten externe pset weigert');
    assert(psetError.error.includes('data from other programs'), 'getypeerde vreemde-doelweigering');
    assertEq(binFiles.get(psetPath), pset, 'externe pset blijft bytegelijk');
    const brokenPath = `${HOME}/kapotte-kop.ifc`;
    const brokenText = new TextDecoder().decode(otherModel).replace(/FILE_NAME\('[^']*'/, "FILE_NAME('Van 't Hof.ifc'");
    setBinaryFile(brokenPath, new TextEncoder().encode(brokenText));
    const brokenError = await callErr('planner_export_ifc', { path: brokenPath, overwrite: true });
    assertEq(brokenError.code, 'VALIDATION', 'een kapotte kop ⇒ validatiefout');
    assert(brokenError.error.includes('cannot read reliably') && brokenError.error.includes('another path'),
      'de Engelse fout zegt waarom en wat wel kan');
    assertEq(new TextDecoder().decode(binFiles.get(brokenPath)), brokenText, 'het bestand met de kapotte kop is niet veranderd');
    // PR 4: ook de MCP-route weigert een onleesbaar bestaand doel.
    fakeFs.scanTarget = async () => { throw new Error('leesfout'); };
    const unreadable = await callErr('planner_export_ifc', { path: otherModelPath, overwrite: true });
    assertEq(unreadable.code, 'VALIDATION', 'leesfout weigert');
    assertEq(binFiles.get(otherModelPath), otherModel, 'leesfout laat het doel intact');
    // #886 fixronde 2 (Sol, besluit Trias): na crashherstel van een document met een vreemd deel ontbreken de bronbytes;
    // export_ifc weigert zolang het kenmerk er is, ook naar een nieuw pad.
    const gen = generateBenchmarkProject(3);
    S().restoreDocuments([{ id: 'hersteld-model', project: gen.project, calendar: gen.calendar, tasks: gen.tasks,
      sequences: gen.sequences, resources: gen.resources, assignments: gen.assignments, filePath: null, isDirty: true,
      datesAsRecorded: false, recoveryForeignSource: { sha256: 'a'.repeat(64), byteLength: bonsai.length } }], 'hersteld-model');
    const restoredTarget = `${HOME}/export/na-herstel.ifc`;
    const restoredError = await callErr('planner_export_ifc', { path: restoredTarget, overwrite: true });
    assertEq(restoredError.code, 'VALIDATION', 'na herstel van een document met een vreemd deel ⇒ validatiefout');
    assertEq(files.has(restoredTarget), false, 'na herstel is er niets geschreven');
  } finally {
    delete fakeFs.scanTarget;
    useAppStore.setState((s) => { s.ui.featureFlags = {}; });
  }
});

test('import_schedule in de app, op de echte bestandslaag (realFs): een model boven de drempel opent met de waarschuwing in notice, op de drempel zonder (#804)', async () => {
  const root = mkdtempSync(join(tmpdir(), 'ops-mcp-grens-'));
  const ipc = installNodeFileIpc();
  const previousGetFs = fileToolDeps.getFs;
  resetToSingleEmptyDocument();
  useAppStore.setState((s) => { s.ui.featureFlags = { ifcForeignContent: true }; });
  try {
    // De echte app-naad; alleen de thuismap (de scope) en het lezen bij openen komen uit Node.
    const fs: McpFileFs = { ...(await realFs()), homeDir: async () => root, readFile: async p => new Uint8Array(readFileSync(p)) };
    fileToolDeps.getFs = async () => fs;
    const model = new Uint8Array(readFileSync(join(MCP_ROOT, 'tests/fixtures/ifc-foreign/eigen-plus-model.ifc')));
    const path = join(root, 'groot-model.ifc'); writeFileSync(path, model);
    const warning = 'This file is larger than 150 MB. Saving can fail because memory runs out. Recent changes can then be lost. Tell the user.';
    lowerForeignOpenWarnBytesForTests(model.length - 1);
    const large = await callOk('planner_import_schedule', { path }) as { notice?: string; alreadyOpen?: boolean };
    assertEq([S().ifcSource?.foreign, S().filePath, large.alreadyOpen ?? false], [true, path, false], 'boven de drempel opent het model met zijn bron');
    assert((large.notice ?? '').includes(warning), `boven de drempel staat de waarschuwing in notice (${large.notice})`);
    assertEq(S().ui.notifications.filter(n => n.messageKey === 'notifications.ifcForeignOpenLarge').map(n => n.sticky ?? false), [true],
      'de app toont de planner dezelfde waarschuwing zonder timer');
    resetToSingleEmptyDocument();
    useAppStore.setState((s) => { s.ui.notifications = []; });
    lowerForeignOpenWarnBytesForTests(model.length);
    const atLimit = await callOk('planner_import_schedule', { path }) as { notice?: string };
    assertEq(S().ifcSource?.foreign, true, 'precies op de drempel opent het model met zijn bron');
    assert(!(atLimit.notice ?? '').includes('larger than'), `precies op de drempel geen waarschuwing (${atLimit.notice})`);
    assertEq(S().ui.notifications.filter(n => n.messageKey === 'notifications.ifcForeignOpenLarge').length, 0, 'precies op de drempel geen melding');
  } finally {
    lowerForeignOpenWarnBytesForTests();
    ipc.dispose(); fileToolDeps.getFs = previousGetFs;
    useAppStore.setState((s) => { s.ui.featureFlags = {}; }); resetToSingleEmptyDocument();
    rmSync(root, { recursive: true, force: true });
  }
});

// T8-spec-review (B1, blokkerend): .mpp moet ECHT via het BYTES-pad (`readFile`, niet
// `readTextFile`) binnenkomen, als 'MPP14' herkend worden mét de bijbehorende notice, en — als
// binair bronformaat — GEEN opslagdoel krijgen. Gebruikt de minimale synthetische MPP14-fixture
// hierboven (`buildMinimalMppBytes`) i.p.v. een corpusbestand: deze suite is bewust
// corpus-onafhankelijk (zie de suite-tabel in .claude/rules/tests.md), en het testdoel hier is de MCP-ROUTERING,
// niet de veldlaag (die heeft zijn eigen dekking in tests/planning/check-mpp-import.ts).
test('import_schedule: .mpp gaat via het bytes-pad, wordt als MPP14 herkend mét notice, en krijgt GEEN opslagdoel', async () => {
  installFakeFs();
  resetToSingleEmptyDocument();
  const mppPath = `${HOME}/plan.mpp`;
  setBinaryFile(mppPath, buildMinimalMppBytes());

  const data = await callOk('planner_import_schedule', { path: mppPath });

  // (1) routering: het pad kwam via `readFile` (bytes), NOOIT via `readTextFile`.
  assertEq(readFileCalls, [mppPath], 'de .mpp-bron is via het BYTES-pad gelezen (readFileCalls)');
  assert(!files.has(mppPath), 'de tekst-kaart (readTextFile) heeft dit pad nooit gezien');

  // (2) formaatherkenning + notice.
  assertEq(data.format, 'MPP14', 'formatOf herkent .mpp als MPP14');
  assert(String(data.notice).includes('read-only'), 'de notice benoemt het alleen-lezen-karakter');
  assert(String(data.notice).includes('MSPDI'), 'de notice wijst naar MSPDI-XML als exportroute');
  assert(String(data.notice).includes('save target'), 'de notice benoemt ook het ontbrekende opslagdoel (formaat ≠ IFC)');

  // (3) opslagdoel-guard: een binair bronformaat wordt nooit filePath, ook al importeerde het prima.
  assertEq(S().filePath, null, 'na een MPP-import heeft het document GEEN opslagdoel');
  assertEq(data.filePath, null, 'en de respons meldt dat ook');
  assert(data.tasks >= 1, 'de fixture-taak is daadwerkelijk geïmporteerd (geen stille lege import)');
});

test('import_schedule: .xer behoudt CP1252 en beide UTF-16-BOM-payloads via MCP-readFile en krijgt GEEN opslagdoel', async () => {
  const source = xerFixture('Café €');
  const fixtures = [
    ['cp1252', xerCp1252(source)],
    ['utf16le', xerUtf16(source, true)],
    ['utf16be', xerUtf16(source, false)],
  ] as const;
  for (const [encoding, bytes] of fixtures) {
    installFakeFs();
    resetToSingleEmptyDocument();
    const path = `${HOME}/plan-${encoding}.xer`;
    setBinaryFile(path, bytes);

    const data = await callOk('planner_import_schedule', { path });

    assertEq(readFileCalls, [path], `${encoding}: MCP leest .xer uitsluitend via readFile`);
    assertEq(data.format, 'XER', `${encoding}: MCP rapporteert het XER-formaat`);
    assertEq(S().project.name, 'Café €', `${encoding}: projectnaam overleeft zonder re-encoding`);
    assertEq(data.tasks, 1, `${encoding}: de activiteit is geïmporteerd`);
    assertEq(S().filePath, null, `${encoding}: .xer wordt nooit het Ctrl+S-opslagdoel`);
    assert(String(data.notice).includes('read-only'), `${encoding}: notice noemt alleen-lezen`);
  }
});

test('import_schedule: meerproject-XER fan-out antwoordt met exact aantal en inventaris van alle documenten', async () => {
  installFakeFs();
  resetToSingleEmptyDocument();
  const path = `${HOME}/meerproject.xer`;
  setBinaryFile(path, xerMultiFixture());

  const data = await callOk('planner_import_schedule', { path });
  const docs = S().getOpenDocumentPayloads();
  const expectedInventory = docs.map(document => ({
    documentId: document.id,
    projectId: document.payload.project.id,
    projectName: document.payload.project.name,
    tasks: document.payload.tasks.length,
    sequences: document.payload.sequences.length,
    resources: document.payload.resources.length,
    filePath: document.payload.filePath,
  }));

  assertEq(docs.map(document => document.payload.project.id), ['P-A', 'P-B'],
    'de echte planner_import_schedule-route opent beide niet-lege XER-projecten');
  assertEq(data.documentsOpened, 2, 'de respons meldt exact twee geopende documenten');
  assertEq(data.documents, expectedInventory, 'de respons inventariseert exact de aangemaakte/hergebruikte ids');
  assertEq(data.documentId, docs[1].id, 'documentId blijft compatibel en wijst naar het actieve grootste project');
  assertEq(S().activeDocumentId, docs[1].id, 'het grootste project is werkelijk actief');
  assert(String(data.notice).includes('2'), 'de XER-notice noemt het werkelijke aantal projecten/documenten');
  assert(!String(data.notice).includes('one non-empty P6 project'), 'de oude onware enkelvoudsclaim is verdwenen');
});

// Import/export-audit 2026-09 (bevinding 3): de XML-variant werd op VRIJE TEKST gekozen
// (`content.includes('Primavera')`), in de registry én in dit label. Een MS Project-XML met
// "Primavera" in de projectnaam ging zo naar de P6-lezer: leeg document "P6 Import", label P6-XML.
// Nu beslist het root-element/de namespace (`detectXmlFlavor`, gedeeld met formatRegistry).
test('import_schedule: MS Project-XML met "Primavera" in de naam blijft MSPDI; een echte P6-export blijft P6', async () => {
  installDOMParser();
  installFakeFs();
  resetToSingleEmptyDocument();
  const taskCount = loadSmallProject('Residencial Primavera');
  const s = S();
  const mspPath = `${HOME}/residencial.xml`;
  files.set(mspPath, writeMSPDI(s.project, s.calendar, s.tasks, s.sequences, s.resources, s.assignments, s.calendars));
  const p6Path = `${HOME}/residencial-p6.xml`;
  files.set(p6Path, writeP6XML(s.project, s.calendar, s.tasks, s.sequences, s.resources, s.assignments, s.calendars));

  const invalidPath = `${HOME}/lijst.xml`;
  files.set(invalidPath, '<Lijst><Naam>Primavera</Naam></Lijst>');
  const beforeInvalid = JSON.stringify(S().getOpenDocumentPayloads());
  const raw = await handleMcpMessage(JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/call',
    params: { name: 'planner_import_schedule', arguments: { path: invalidPath } } }), makeCtx());
  const invalid = JSON.parse(raw).result.structuredContent;
  assertEq(invalid.code, 'VALIDATION', 'onbekende XML is een validatiefout via de dispatcher');
  assertEq(invalid.error, `'${invalidPath}' could not be read as a schedule: Unknown XML format: the root element is not an MS Project (Project) or Primavera P6 (APIBusinessObjects) schedule`, 'volledig Engelse MCP-fout');
  assertEq(JSON.stringify(S().getOpenDocumentPayloads()), beforeInvalid, 'afgewezen XML verandert geen document');

  const msp = await callOk('planner_import_schedule', { path: mspPath });
  assertEq(msp.format, 'MSPDI-XML', 'de MS Project-XML wordt als MSPDI-XML gelabeld, ondanks "Primavera" in de naam');
  assertEq(msp.tasks, taskCount, 'alle taken komen binnen (geen leeg P6-project)');
  assertEq(S().project.name, 'Residencial Primavera', 'de projectnaam komt uit het bestand (geen "P6 Import")');

  const p6 = await callOk('planner_import_schedule', { path: p6Path });
  assertEq(p6.format, 'P6-XML', 'een echte P6-export (root APIBusinessObjects) blijft P6-XML');
  assert(p6.tasks >= taskCount, 'de P6-export komt met al zijn activiteiten binnen');
});

test('import_schedule: onbekend pad ⇒ NOT_FOUND, buiten de scope ⇒ SCOPE', async () => {
  installFakeFs();
  resetToSingleEmptyDocument();
  const missing = await callErr('planner_import_schedule', { path: `${HOME}/bestaat-niet.ifc` });
  assertEq(missing.code, 'NOT_FOUND', 'een onleesbaar/ontbrekend bestand geeft NOT_FOUND');
  const outside = await callErr('planner_import_schedule', { path: '/etc/passwd' });
  assertEq(outside.code, 'SCOPE', 'buiten $HOME ⇒ SCOPE');
});

// =================================================================================================
// 10. Dialoog-guard — en de fout BENOEMT welke dialoog blokkeert (spec §Dialoog-guard)
// =================================================================================================
test('dialoog-guard: een open modaal blokkeert de document-/bestands-tools en de fout NOEMT de dialoog', async () => {
  installFakeFs();
  resetToSingleEmptyDocument();
  loadSmallProject('Dialoog');
  const activeId = S().activeDocumentId;
  const docsBefore = S().documents.length;

  useAppStore.setState({ ui: { ...S().ui, showTaskDialog: true } });
  try {
    const doc = await callErr('planner_new_document');
    assertEq(doc.code, 'DIALOG_OPEN', 'new_document weigert terwijl er een dialoog openstaat');
    assert(doc.error.includes('showTaskDialog'), 'de fout benoemt WELKE dialoog blokkeert (spec-eis)');

    const file = await callErr('planner_export_ifc', { path: `${HOME}/x.ifc` });
    assertEq(file.code, 'DIALOG_OPEN', 'export_ifc weigert eveneens');
    assert(file.error.includes('showTaskDialog'), 'ook hier wordt de dialoog benoemd');

    const read = await callErr('planner_list_documents');
    assertEq(read.code, 'DIALOG_OPEN', 'zelfs de leestool wacht op een open modaal (halve staat)');

    assertEq(S().documents.length, docsBefore, 'er is geen document bijgekomen');
    assertEq(S().activeDocumentId, activeId, 'en er is niet gewisseld');
    assertEq(files.size, 0, 'en er is niets geschreven');
  } finally {
    useAppStore.setState({ ui: { ...S().ui, showTaskDialog: false } });
  }
  // Knownbug 1597: ook de vraag "alleen de planning" (#804 PR 9e en 13) blokkeert en wordt bij naam genoemd.
  useAppStore.setState({ ui: { ...S().ui, pendingPlanOnlyQuestion: 'export' } });
  try {
    const file = await callErr('planner_export_ifc', { path: `${HOME}/x.ifc` });
    assertEq(file.code, 'DIALOG_OPEN', 'export_ifc wacht op de vraag');
    assert(file.error.includes('pendingPlanOnlyQuestion'), 'de fout noemt de vraag bij naam');
    assertEq(files.size, 0, 'er is niets geschreven');
  } finally {
    useAppStore.setState({ ui: { ...S().ui, pendingPlanOnlyQuestion: null } });
  }
  useAppStore.setState({ ui: { ...S().ui, pendingForeignChangesQuestion: { count: 3, file: 'model.ifc' } } });
  try {
    const tool = await callErr('planner_list_documents');
    assertEq(tool.code, 'DIALOG_OPEN', 'een tool wacht op de vraag vóór opslaan');
    assert(tool.error.includes('pendingForeignChangesQuestion'), 'de fout noemt de vraag bij naam');
  } finally {
    useAppStore.setState({ ui: { ...S().ui, pendingForeignChangesQuestion: null } });
  }

  // Dialoog dicht ⇒ dezelfde call slaagt weer (bewijst dat de vlag de oorzaak was).
  await callOk('planner_list_documents');
});

// =================================================================================================
// 11. Veiligheidsvlaggen (pauze / alleen-lezen)
// =================================================================================================
test('veiligheidsvlaggen: pauze en alleen-lezen weigeren de document-/bestands-tools, lezen mag door', async () => {
  installFakeFs();
  resetToSingleEmptyDocument();
  loadSmallProject('Vlaggen');
  const activeId = S().activeDocumentId;

  const paused = await callErr('planner_new_document', {}, makeCtx({ paused: true }));
  assertEq(paused.code, 'PAUSED', 'new_document weigert tijdens pauze');
  const ro = await callErr('planner_export_ifc', { path: `${HOME}/x.ifc` }, makeCtx({ readOnly: true }));
  assertEq(ro.code, 'READ_ONLY', 'export_ifc weigert in alleen-lezen-modus');
  const roImport = await callErr('planner_import_schedule', { path: `${HOME}/x.ifc` }, makeCtx({ readOnly: true }));
  assertEq(roImport.code, 'READ_ONLY', 'import_schedule weigert in alleen-lezen-modus');
  assertEq(files.size, 0, 'er is niets naar de schijf geschreven');
  assertEq(S().activeDocumentId, activeId, 'en er is geen document bijgekomen/gewisseld');

  // Leestool mag WEL door (spec regel 116).
  const data = await callOk('planner_list_documents', {}, makeCtx({ paused: true, readOnly: true }));
  assert(data.documents.length >= 1, 'list_documents blijft werken tijdens pauze/alleen-lezen');
});

// PR 11b: de echte dispatcher en openroute, met volledige heropening of aantoonbaar nul writes.
test('export_ifc: volledige bytes, exclusief nieuw doel, bron en document intact (#804 fase 1c)', async () => {
  const fs = installFakeFs(); resetToSingleEmptyDocument();
  let byteWrites = 0, textWrites = 0;
  const textWrite = fs.writeTextFile;
  fs.writeTextFile = async (p, c) => { textWrites++; await textWrite(p, c); };
  fs.writeNewUserBytes = async (p, bytes) => {
    if (await fs.exists(p)) throw new Error('EEXIST');
    byteWrites++;
    binFiles.set(p, new Uint8Array(bytes));
  };
  fs.scanTarget = async p => {
    const data = binFiles.get(p) ?? (files.has(p) ? new TextEncoder().encode(files.get(p)!) : null);
    return data ? await scanForeignTargetBytes(data) : null;
  };
  const hash = (b: Uint8Array) => createHash('sha256').update(b).digest('hex');
  useAppStore.setState(s => { s.ui.featureFlags = { ifcForeignContent: true }; });
  try {
    for (const fixture of ['eigen-plus-model.ifc', 'eigen-latin1-variant.ifc']) {
      const raw = readFileSync(join(MCP_ROOT, 'tests/fixtures/ifc-foreign/eigen-plus-model.ifc'));
      if (fixture === 'eigen-latin1-variant.ifc') {
        const at = raw.indexOf(Buffer.from('Wand B')); assert(at >= 0, 'variant wijzigt uitsluitend de modelnaam');
        raw[at + 5] = 0xe9;
      }
      const bytes = new Uint8Array(raw);
      const original = `${HOME}/${fixture}`; setBinaryFile(original, bytes);
      const ctx = makeCtx();
      const imported = await handleMcpMessage(JSON.stringify({ jsonrpc: '2.0', id: 804, method: 'tools/call',
        params: { name: 'planner_import_schedule', arguments: { path: original } } }), ctx);
      assert(JSON.parse(imported).result.structuredContent.ok, 'bytes-import via dispatcher opent');
      if (fixture === 'eigen-plus-model.ifc') {
        const task = S().tasks.find(t => !t.childIds.length && !t.isMilestone)!;
        S().updateTask(task.id, { time: { ...task.time, scheduleDuration: task.time.scheduleDuration + 1 } }); S().runCPM();
      }
      const before = S(), target = `${HOME}/export-${fixture}`;
      const result = await exportRpc(target, false, ctx);
      assert(result.ok, `byte-export ${fixture} slaagt: ${result.ok ? '' : result.error}`);
      const output = binFiles.get(target)!; assert(!!output, 'de bytenaad schreef het bestand');
      const data = (result as McpToolOk).data as { byteLength?: number; characters?: number; overwritten: boolean };
      assertEq(mergeProblems(bytes, output).length, 0, 'vreemde bytes bytegelijk');
      assertEq(data.byteLength, output.byteLength, 'antwoord geeft byteLength');
      assertEq(data.characters, undefined, 'geen characters bij byte-uitvoer');
      assertEq(data.overwritten, false, 'nieuw bestand');
      const reopened = await openForeign(output);
      assertEq(reopened.tasks.length, before.tasks.length, 'volledig heropend');
      for (const task of before.tasks) assertEq(reopened.tasks.find(t => t.id === task.id)?.time.scheduleDuration,
        task.time.scheduleDuration, 'duur heropent');
      if (fixture === 'eigen-latin1-variant.ifc') {
        assertEq(hash(output), hash(bytes), 'ongewijzigde Latin-1-bron exact terug');
        assert(hash(new TextEncoder().encode(new TextDecoder().decode(output))) !== hash(output), 'fixture detecteert tekstrondgang');
      }
      const unchanged = () => {
        const now = S(); assert(now.ifcSource === before.ifcSource, 'bronidentiteit intact');
        assert(now.foreignSourceMark === before.foreignSourceMark, 'kenmerk intact');
        assert(now.ifcLiteralCalendarIds === before.ifcLiteralCalendarIds, 'kalenderkeuzes intact');
        assertEq(now.filePath, before.filePath, 'doel intact'); assertEq(now.isDirty, before.isDirty, 'dirty intact');
      };
      unchanged();
      const count = byteWrites, targetHash = hash(output);
      for (const path of [target, original]) {
        const denied = await exportRpc(path, true, ctx);
        assert(!denied.ok && denied.code === 'VALIDATION', 'bestaand en eigen doel weigeren ook met overwrite');
        assertEq(byteWrites, count, 'nul nieuwe bytewrites'); unchanged();
      }
      assertEq(hash(binFiles.get(target)!), targetHash, 'exportdoel intact');
      assertEq(hash(binFiles.get(original)!), hash(bytes), 'bron intact');
      for (const cause of ['flag-uit', 'sourceMissing'] as const) {
        useAppStore.setState(s => {
          if (cause === 'flag-uit') s.ui.featureFlags = {};
          else s.foreignSourceMark = { ...s.foreignSourceMark!, sourceMissing: true };
        });
        const path = `${HOME}/${cause}-${fixture}`, denied = await exportRpc(path, false, ctx);
        assert(!denied.ok && denied.code === 'VALIDATION', `${cause} weigert`);
        assertEq(binFiles.has(path), false, 'nul bytes'); assertEq(byteWrites, count, 'geen bytewrite');
        useAppStore.setState(s => { s.ui.featureFlags = { ifcForeignContent: true }; s.foreignSourceMark = before.foreignSourceMark; });
      }
    }
    const latin = new Uint8Array(readFileSync(join(MCP_ROOT, 'tests/fixtures/ifc-foreign/latin1.ifc')));
    const latinPath = `${HOME}/latin1-corpus.ifc`; setBinaryFile(latinPath, latin);
    const latinCtx = makeCtx(); await callOk('planner_import_schedule', { path: latinPath }, latinCtx);
    const { prepareIfcWrite, MergeNeedsPhase2Error } = await import('@/services/ifc/foreign/mergeWriter');
    const unchangedLatin = await prepareIfcWrite(buildWriteIFCInput(S(), 'merge'), S().ifcSource!);
    assertEq(unchangedLatin.bytes.length, latin.length, 'Latin-1-bronlengte exact');
    assertEq(unchangedLatin.sha256, hash(latin), 'Latin-1-bronhash exact');
    const latinExport = `${HOME}/latin1-corpus-export.ifc`;
    const exportedLatin = await exportRpc(latinExport, false, latinCtx);
    assert(exportedLatin.ok, 'onbewerkte Latin-1-corpus exporteert via dispatcher');
    assertEq(binFiles.get(latinExport)!.length, latin.length, 'dispatcher schrijft de bronlengte');
    assertEq(hash(binFiles.get(latinExport)!), hash(latin), 'dispatcher schrijft exact de bronbytes');
    S().setProject({ name: 'Werkelijk gewijzigde vreemde planning' });
    const editedLatin = await exportRpc(`${HOME}/latin1-corpus-bewerkt.ifc`, false, latinCtx);
    assert(editedLatin.ok, 'werkelijke bewerking van de planning van Bonsai exporteert via dispatcher');
    assertEq(hash(binFiles.get(latinPath)!), hash(latin), 'de bron blijft intact na export');
    const oldLayout = new Uint8Array(readFileSync(join(MCP_ROOT, 'tests/fixtures/ifc-foreign/council/proef-bonsai-achtig.ifc')));
    const oldPath = `${HOME}/proef-bonsai-achtig.ifc`; setBinaryFile(oldPath, oldLayout);
    const oldCtx = makeCtx(); await callOk('planner_import_schedule', { path: oldPath }, oldCtx);
    S().setProject({ name: 'Werkelijk gewijzigde vreemde planning' });
    let typedRefusal = false;
    try { await prepareIfcWrite(buildWriteIFCInput(S(), 'merge'), S().ifcSource!); }
    catch (error) { typedRefusal = error instanceof MergeNeedsPhase2Error && error.cases.some(c => c.kind === 'vreemde-herkomst'); }
    assert(typedRefusal, 'een bewerking van een vreemde planning in een lay-out die de kaart niet draagt, weigert getypeerd');
    const deniedOld = await exportRpc(`${HOME}/proef-bonsai-achtig-bewerkt.ifc`, false, oldCtx);
    assert(!deniedOld.ok && deniedOld.code === 'VALIDATION' && deniedOld.error.includes('vreemde-herkomst'),
      'corpusweigering getypeerd via dispatcher, nul bytes');
    assertEq(binFiles.has(`${HOME}/proef-bonsai-achtig-bewerkt.ifc`), false, 'geen bewerkte corpusuitvoer');
    assertEq(hash(binFiles.get(oldPath)!), hash(oldLayout), 'de bron blijft intact na de weigering');
    assertEq(byteWrites, 4, 'vier volledige byte-exports'); assertEq(textWrites, 0, 'geen tekstrondgang');
  } finally { useAppStore.setState(s => { s.ui.featureFlags = {}; }); resetToSingleEmptyDocument(); }
});

test('export_ifc: na het wissen van een taak met een koppeling van een ander programma noemt het antwoord het aantal (#804 fase 2)', async () => {
  const fs = installFakeFs(); resetToSingleEmptyDocument();
  fs.writeNewUserBytes = async (p, bytes) => {
    if (await fs.exists(p)) throw new Error('EEXIST');
    binFiles.set(p, new Uint8Array(bytes));
  };
  fs.scanTarget = async p => {
    const data = binFiles.get(p) ?? (files.has(p) ? new TextEncoder().encode(files.get(p)!) : null);
    return data ? await scanForeignTargetBytes(data) : null;
  };
  useAppStore.setState(s => { s.ui.featureFlags = { ifcForeignContent: true }; });
  try {
    const raw = readFileSync(join(MCP_ROOT, 'tests/fixtures/ifc-foreign/eigen-plus-model.ifc'), 'utf8');
    const end = raw.lastIndexOf('ENDSEC;');
    const bytes = new TextEncoder().encode(`${raw.slice(0, end)}#9001=IFCRELASSIGNSTOPRODUCT('1KoppelingMcp0000000000',$,$,$,(#51),$,#393);\n${raw.slice(end)}`);
    const original = `${HOME}/koppeling.ifc`; setBinaryFile(original, bytes);
    const ctx = makeCtx();
    await callOk('planner_import_schedule', { path: original }, ctx);
    const plain = await exportRpc(`${HOME}/zonder-wissen.ifc`, false, ctx);
    assert(plain.ok, `export zonder wissen slaagt: ${plain.ok ? '' : plain.error}`);
    assertEq(((plain as McpToolOk).data as { foreignDataChanged?: number }).foreignDataChanged, undefined, 'zonder wissen geen telling');
    S().deleteTask(S().tasks.find(t => t.name === 'Set up site')!.id);
    const target = `${HOME}/na-wissen.ifc`, result = await exportRpc(target, false, ctx);
    assert(result.ok, `export na wissen slaagt: ${result.ok ? '' : result.error}`);
    const data = (result as McpToolOk).data as { foreignDataChanged?: number; foreignDataNotice?: string };
    assertEq(data.foreignDataChanged, 1, 'het antwoord noemt de ene vervallen koppeling');
    assert(data.foreignDataNotice?.startsWith('1 IFC item(s) outside the schedule referred to something that was deleted') ?? false, 'met een zin voor de assistent');
    assert(!new TextDecoder().decode(binFiles.get(target)!).includes('#9001='), 'de koppeling staat niet in het bestand');
  } finally { useAppStore.setState(s => { s.ui.featureFlags = {}; }); resetToSingleEmptyDocument(); }
});

// Knownbug 1131 stap 4: de bestandsnaad van de app zelf (`realFs`), niet een nagebootste, op echte bestanden via de
// plugin-fs-client en de nagebootste IPC. Een nieuwe naam ontstaat via het eigen tijdelijke bestand en
// `place_file_exclusive`; een intussen verschenen bestand blijft staan; `source-changed` krijgt een eigen antwoord.
test('export_ifc in de app: nieuwe naam via eigen tijdelijk bestand en place_file_exclusive (#804, 1131 stap 4)', async () => {
  const root = mkdtempSync(join(tmpdir(), 'ops-mcp-plaatsen-'));
  const ipc = installNodeFileIpc();
  const previousGetFs = fileToolDeps.getFs;
  useAppStore.setState(s => { s.ui.featureFlags = { ifcForeignContent: true }; });
  try {
    // De echte app-naad; alleen de thuismap (de scope) en het lezen bij openen komen uit Node.
    const fs: McpFileFs = { ...(await realFs()), homeDir: async () => root, readFile: async p => new Uint8Array(readFileSync(p)) };
    fileToolDeps.getFs = async () => fs;
    const bytes = new Uint8Array(readFileSync(join(MCP_ROOT, 'tests/fixtures/ifc-foreign/eigen-plus-model.ifc')));
    const original = join(root, 'bron.ifc'); writeFileSync(original, bytes);
    const ctx = makeCtx(); await callOk('planner_import_schedule', { path: original }, ctx);
    assert(S().ifcSource?.foreign === true, 'het document heeft een gebouwmodel');
    const isTemp = (p: string | undefined) => /[\\/]save-[0-9a-z]+\.ops-save\.tmp$/.test(p ?? '');
    const subdir = join(root, 'export'), target = join(subdir, 'nieuw.ifc'), before = ipc.calls.length;
    const result = await exportRpc(target, false, ctx);
    assert(result.ok, `export slaagt: ${result.ok ? '' : result.error}`);
    assertEq(readdirSync(subdir), ['nieuw.ifc'], 'alleen het doel, geen hulpbestand');
    assertEq(mergeProblems(bytes, new Uint8Array(readFileSync(target))).length, 0, 'het gebouwmodel bytegelijk');
    const calls = ipc.calls.slice(before);
    assertEq(calls.filter(c => c.command === 'plugin:fs|write_file').map(c => [isTemp(c.path), c.options?.createNew]), [[true, true]],
      'één schrijfaanroep, in het eigen tijdelijke bestand');
    assertEq(calls.filter(c => c.command === 'place_file_exclusive').map(c => c.path), [target], 'één plaatsing op het doel');

    const busy = join(subdir, 'intussen.ifc');
    ipc.faults.place = (_from, to, real) => { writeFileSync(to, 'VAN EEN ANDER'); return real(); };
    const taken = await exportRpc(busy, false, ctx);
    assert(!taken.ok && taken.code === 'VALIDATION' && taken.error.includes('exists now') && taken.error.includes('overwrite: true'),
      'bezette naam weigert getypeerd');
    assertEq(readFileSync(busy, 'utf8'), 'VAN EEN ANDER', 'het vreemde bestand blijft bytegelijk');
    assertEq(readdirSync(subdir).sort(), ['intussen.ifc', 'nieuw.ifc'], 'geen hulpbestand achtergebleven');

    const unknown = join(subdir, 'onbekend.ifc');
    ipc.faults.place = (_from, _to, real) => { real(); return { reject: { code: 'source-changed' } }; };
    const unsure = await exportRpc(unknown, false, ctx);
    assert(!unsure.ok && unsure.error.includes('does not know whether'), 'source-changed zegt dat de stand onbekend is');
  } finally {
    ipc.faults.place = null; ipc.dispose(); fileToolDeps.getFs = previousGetFs;
    useAppStore.setState(s => { s.ui.featureFlags = {}; }); resetToSingleEmptyDocument();
    rmSync(root, { recursive: true, force: true });
  }
});

test('export_ifc in de app met een gebouwmodel over een bestaande naam: alleen met overwrite: true, langs de vervanging van Opslaan als (#804)', async () => {
  const root = mkdtempSync(join(tmpdir(), 'ops-mcp-vervangen-'));
  const appData = mkdtempSync(join(tmpdir(), 'ops-mcp-vervangen-appdata-'));
  const ipc = installNodeFileIpc({ appDataDir: appData });
  const previousGetFs = fileToolDeps.getFs;
  const hash = (b: Uint8Array) => createHash('sha256').update(b).digest('hex');
  useAppStore.setState(s => { s.ui.featureFlags = { ifcForeignContent: true }; });
  try {
    const fs: McpFileFs = { ...(await realFs()), homeDir: async () => root, readFile: async p => new Uint8Array(readFileSync(p)) };
    fileToolDeps.getFs = async () => fs;
    const bytes = new Uint8Array(readFileSync(join(MCP_ROOT, 'tests/fixtures/ifc-foreign/eigen-plus-model.ifc')));
    const plain = new Uint8Array(readFileSync(join(MCP_ROOT, 'public/examples/03-kantoorgebouw-zuidas.ifc')));
    const otherModel = new Uint8Array(bytes); otherModel[Buffer.from(otherModel).indexOf("FILE_NAME('") + 11] ^= 1;
    const original = join(root, 'Kantoor Zuidas.ifc'); writeFileSync(original, bytes);
    const ctx = makeCtx(); await callOk('planner_import_schedule', { path: original }, ctx);
    assert(S().ifcSource?.foreign === true, 'het document heeft een gebouwmodel');
    const target = join(root, 'Stand voor aannemer.ifc');
    const first = await exportRpc(target, false, ctx);
    assert(first.ok, `de eerste export naar een nieuwe naam: ${first.ok ? '' : first.error}`);
    const task = S().tasks.find(t => !t.childIds.length && !t.isMilestone)!;
    S().updateTask(task.id, { name: 'Stand van deze vrijdag' }); S().runCPM();
    const helpers = () => readdirSync(root).filter(name => name.includes('.ops-'));
    const records = () => readdirSync(appData).filter(name => replaceRecordId(name) !== null);
    const before = { source: S().ifcSource, mark: S().foreignSourceMark, literal: S().ifcLiteralCalendarIds, path: S().filePath, dirty: S().isDirty };
    const unchanged = (label: string) => {
      const now = S();
      assert(now.ifcSource === before.source && now.foreignSourceMark === before.mark && now.ifcLiteralCalendarIds === before.literal,
        `${label}: bron, kenmerk en kalenderkeuzes intact`);
      assertEq([now.filePath, now.isDirty], [before.path, before.dirty], `${label}: doel en dirty intact`);
    };
    const wrote = () => ipc.calls.filter(c => c.wrote).length;
    const previous = hash(new Uint8Array(readFileSync(target))), writes = wrote();
    const denied = await exportRpc(target, false, ctx);
    assert(!denied.ok && denied.code === 'VALIDATION' && denied.error.includes("Pass 'overwrite': true"), 'zonder overwrite de bestaande weigering');
    assertEq([wrote(), hash(new Uint8Array(readFileSync(target)))], [writes, previous], 'zonder overwrite nul schrijfacties');

    for (const [label, content] of [['een eerdere export', null], ['een modelbestand van een ander programma', otherModel], ['een gewone planning', plain]] as const) {
      if (content) writeFileSync(target, content);
      const stood = hash(new Uint8Array(readFileSync(target)));
      const replaced = await exportRpc(target, true, ctx);
      assert(replaced.ok, `${label}: vervangen: ${replaced.ok ? '' : replaced.error}`);
      const data = (replaced as McpToolOk).data as { byteLength?: number; overwritten: boolean };
      const output = new Uint8Array(readFileSync(target));
      assertEq([data.overwritten, data.byteLength], [true, output.byteLength], `${label}: overwritten en byteLength`);
      assert(hash(output) !== stood, `${label}: het bestand is vervangen`);
      assertEq(mergeProblems(bytes, output).length, 0, `${label}: het gebouwmodel bytegelijk`);
      assert((await openForeign(output)).tasks.some(t => t.name === 'Stand van deze vrijdag'), `${label}: de nieuwe stand`);
      assertEq([helpers(), records()], [[], []], `${label}: geen hulpbestand, geen herstelrecord`);
      unchanged(label);
    }

    const changed = new Uint8Array([...plain, 10]);
    writeFileSync(target, plain);
    const isTemp = (p: string | undefined) => /[\\/]save-[0-9a-z]+\.ops-save\.tmp$/.test(p ?? '');
    ipc.faults.beforeOpen = p => { if (isTemp(p)) { writeFileSync(target, changed); ipc.faults.beforeOpen = null; } };
    const raced = await exportRpc(target, true, ctx);
    ipc.faults.beforeOpen = null;
    assert(!raced.ok && raced.code === 'VALIDATION' && raced.error.includes('changed'), 'een doel dat na het lezen verandert: VALIDATION');
    assertEq(hash(new Uint8Array(readFileSync(target))), hash(changed), 'het doel houdt de versie van de ander');
    assertEq([helpers(), records()], [[], []], 'geen hulpbestand, geen herstelrecord');
    unchanged('veranderd doel');

    for (const via of ['symbolische link', 'harde link'] as const) {
      const link = join(root, `${via === 'harde link' ? 'hard' : 'sym'}.ifc`);
      if (via === 'harde link') linkSync(target, link); else symlinkSync(target, link);
      const refused = await exportRpc(link, true, ctx);
      assert(!refused.ok && refused.code === 'VALIDATION' && refused.error.includes('cannot be replaced safely'), `${via}: geweigerd`);
      assertEq(hash(new Uint8Array(readFileSync(target))), hash(changed), `${via}: het bestand bytegelijk`);
      assertEq([helpers(), records()], [[], []], `${via}: geen hulpbestand, geen herstelrecord`);
      rmSync(link);
    }

    const own = await exportRpc(original, true, ctx);
    assert(!own.ok && own.code === 'VALIDATION' && own.error.includes('file of the active document itself'), 'het eigen bestand blijft geweigerd');
    assertEq(hash(new Uint8Array(readFileSync(original))), hash(bytes), 'het eigen bestand bytegelijk');

    const id = S().activeDocumentId, second = join(root, 'tweede.ifc'); writeFileSync(second, plain);
    await callOk('planner_import_schedule', { path: second }, ctx);
    S().switchDocument(id);
    const inTab = await exportRpc(second, true, makeCtx());
    assert(!inTab.ok && inTab.code === 'VALIDATION' && inTab.error.includes('another open document'), 'het bestand van een ander tabblad blijft geweigerd');
    assertEq(hash(new Uint8Array(readFileSync(second))), hash(plain), 'het bestand van het andere tabblad bytegelijk');
    assertEq([helpers(), records()], [[], []], 'na alles geen hulpbestand en geen herstelrecord');
  } finally {
    ipc.faults.beforeOpen = null; ipc.dispose(); fileToolDeps.getFs = previousGetFs;
    useAppStore.setState(s => { s.ui.featureFlags = {}; }); resetToSingleEmptyDocument();
    rmSync(root, { recursive: true, force: true }); rmSync(appData, { recursive: true, force: true });
  }
});

const MAIN_EXPORT_IFC_DESCRIPTION =
  'Write the ACTIVE document to `path` as IFC (complete, the native format), inside the home folder. ' +
  'Replaces a file only with `overwrite: true`; documents with preserved foreign content require a new file name. Returns characters for text or byteLength for bytes. An export, not "save as": the document stays unsaved. Tell ' +
  'the user the path; pass on `schemaNotice`. Writing over the source file of an unwritable schema (e.g. IFC2X3), or over a file ' +
  'not provably different from it, is refused: choose a new file name or let the user save in the app. ' +
  'The file of another open document is refused too, even with `overwrite: true`.';

test('export_ifc in de app: de grenzen van de vervanging (fixronde 1 van #1179)', async () => {
  const root = mkdtempSync(join(tmpdir(), 'ops-mcp-grenzen-'));
  const appData = mkdtempSync(join(tmpdir(), 'ops-mcp-grenzen-appdata-'));
  const ipc = installNodeFileIpc({ appDataDir: appData });
  const previousGetFs = fileToolDeps.getFs;
  const hash = (b: Uint8Array) => createHash('sha256').update(b).digest('hex');
  const flagOn = (on: boolean) => useAppStore.setState(s => { s.ui.featureFlags = on ? { ifcForeignContent: true } : {}; });
  flagOn(true);
  try {
    const fs: McpFileFs = { ...(await realFs()), homeDir: async () => root, readFile: async p => new Uint8Array(readFileSync(p)) };
    fileToolDeps.getFs = async () => fs;
    const bytes = new Uint8Array(readFileSync(join(MCP_ROOT, 'tests/fixtures/ifc-foreign/eigen-plus-model.ifc')));
    const plain = new Uint8Array(readFileSync(join(MCP_ROOT, 'public/examples/03-kantoorgebouw-zuidas.ifc')));
    const otherModel = new Uint8Array(bytes); otherModel[Buffer.from(otherModel).indexOf("FILE_NAME('") + 11] ^= 1;
    const pset = new Uint8Array(Buffer.from(Buffer.from(plain).toString('latin1').replace(/ENDSEC;\nEND-ISO-10303-21;\n?$/,
      "#99001=IFCPROPERTYSINGLEVALUE('ExternVeld',$,IFCTEXT('behouden'),$);\n"
      + "#99002=IFCPROPERTYSET('0abcdefghijkmnopqrstuv',$,'ExternPset',$,(#99001));\nENDSEC;\nEND-ISO-10303-21;\n"), 'latin1'));
    const helpers = () => readdirSync(root).filter(name => name.includes('.ops-'));
    const records = () => readdirSync(appData).filter(name => replaceRecordId(name) !== null);
    const read = (from: number, path: string) => ipc.calls.slice(from)
      .filter(call => call.path === path && ['plugin:fs|lstat', 'plugin:fs|read_file', 'plugin:fs|open'].includes(call.command)).map(call => call.command);
    const fileHash = (path: string) => hash(new Uint8Array(readFileSync(path)));

    const listed = async () => (JSON.parse(await handleMcpMessage(JSON.stringify({ jsonrpc: '2.0', id: 1179, method: 'tools/list' }), makeCtx()))
      .result.tools as { name: string; description: string }[]).find(tool => tool.name === 'planner_export_ifc')!.description;
    flagOn(false);
    assertEq(await listed(), MAIN_EXPORT_IFC_DESCRIPTION, 'flag uit: de tooltekst van main');
    flagOn(true);
    const replacing = await listed();
    assert(replacing.includes('the replaced file is then gone') && replacing.includes('`replaceNotice`'), 'flag aan: de tekst van de vervanging');

    const psetPath = join(root, 'pset.ifc'); writeFileSync(psetPath, pset);
    const psetCtx = makeCtx(); await callOk('planner_import_schedule', { path: psetPath }, psetCtx);
    assert(S().ifcSource?.foreign === true && S().ifcSource?.buildingModel === false, 'een planning met alleen een vreemde eigenschappenset');
    const modelTarget = join(root, 'model-van-ander.ifc'); writeFileSync(modelTarget, otherModel);
    const p1 = await exportRpc(modelTarget, true, psetCtx);
    assert(!p1.ok && p1.code === 'VALIDATION' && p1.error.includes('already contains a building model'), 'P1: het modeldoel blijft geweigerd');
    assertEq([fileHash(modelTarget), helpers(), records()], [hash(otherModel), [], []], 'P1: het gebouwmodel bytegelijk');

    const original = join(root, 'Kantoor Zuidas.ifc'); writeFileSync(original, bytes);
    const ctx = makeCtx(); await callOk('planner_import_schedule', { path: original }, ctx);
    const id = S().activeDocumentId, task = S().tasks.find(t => !t.childIds.length && !t.isMilestone)!;
    S().updateTask(task.id, { name: 'Stand van deze vrijdag' }); S().runCPM();
    let from = ipc.calls.length;
    const own = await exportRpc(original, true, makeCtx());
    assert(!own.ok && own.code === 'VALIDATION' && own.error.includes('file of the active document itself'), 'het eigen bestand geweigerd');
    assertEq(read(from, original).filter(command => command !== 'plugin:fs|lstat'), [], 'het eigen bestand niet gelezen vóór de weigering');

    const tab = join(root, 'tweede.ifc'); writeFileSync(tab, plain);
    await callOk('planner_import_schedule', { path: tab }, makeCtx());
    const plainId = S().activeDocumentId;
    S().switchDocument(id);
    from = ipc.calls.length;
    const inTab = await exportRpc(tab, true, makeCtx());
    assert(!inTab.ok && inTab.code === 'VALIDATION' && inTab.error.includes('another open document'), 'het bestand van een ander tabblad geweigerd');
    assertEq(read(from, tab).filter(command => command !== 'plugin:fs|lstat'), [], 'het bestand van het andere tabblad niet gelezen');

    const target = join(root, 'stand.ifc'); writeFileSync(target, otherModel);
    const exists = fs.exists;
    fs.exists = async p => { const answer = await exists(p); flagOn(false); return answer; };
    from = ipc.calls.length;
    const off = await exportRpc(target, true, makeCtx());
    fs.exists = exists; flagOn(true);
    assert(!off.ok && off.code === 'VALIDATION' && off.error.includes('cannot save or export it as IFC yet'), 'flag uit tijdens het verzoek: geweigerd');
    assertEq(read(from, target), [], 'flag uit tijdens het verzoek: geen lstat en geen lezing van het doel');
    assertEq(fileHash(target), hash(otherModel), 'flag uit: het doel bytegelijk');

    writeFileSync(target, plain);
    const stat = fs.stat;
    let armed = false, switched = false;
    fs.exists = async p => { const answer = await exists(p); armed = true; return answer; };
    fs.stat = async p => {
      const answer = await stat(p);
      if (armed && !switched) { switched = true; S().switchDocument(plainId); S().setUI({ featureFlags: {} }); }
      return answer;
    };
    from = ipc.calls.length;
    const late = await exportRpc(target, true, makeCtx());
    fs.exists = exists; fs.stat = stat; S().switchDocument(id); flagOn(true);
    assert(switched, 'de wissel naar een gewoon tabblad en de flag uit kwamen tijdens de identiteitstoets');
    assert(!late.ok, 'een wissel tijdens de identiteitstoets: geweigerd');
    assertEq(read(from, target).filter(command => command !== 'plugin:fs|open'), [], 'geen lstat en geen volledige lezing van het doel');
    assertEq([fileHash(target), helpers(), records()], [hash(plain), [], []], 'het doel bytegelijk');

    fs.exists = async p => { const answer = await exists(p); if (p === target) rmSync(target); return answer; };
    const gone = await exportRpc(target, true, makeCtx());
    fs.exists = exists;
    assert(!gone.ok && gone.code === 'VALIDATION' && gone.error.includes('changed after the app read it'),
      `een doel dat na de bestaanstoets verdwijnt: de veranderingsmelding (${gone.ok ? 'ok' : gone.error})`);
    assertEq([existsSync(target), helpers(), records()], [false, [], []], 'niets aangemaakt, geen hulpbestand, geen record');

    for (const restored of [true, false]) {
      writeFileSync(target, plain);
      let places = 0;
      ipc.faults.place = (_from, _to, real) => {
        places++;
        if (places === 1) { const answer = real(); S().updateTask(task.id, { name: `Tijdens het opzijzetten ${restored}` }); return answer; }
        return places === 2 && !restored ? { reject: { code: 'io', message: 'nog gedeeld' } } : undefined;
      };
      const raced = await exportRpc(target, true, makeCtx());
      ipc.faults.place = null;
      if (restored) {
        assert(!raced.ok && raced.code === 'VALIDATION' && raced.error.includes('changed during the export'), 'een bewerking tijdens het opzijzetten: VALIDATION');
        assertEq([fileHash(target), helpers(), records()], [hash(plain), [], []], 'het doel bytegelijk terug, geen hulpbestand, geen record');
      } else {
        assert(!raced.ok && raced.code === 'INTERNAL' && raced.error.includes('could not be put back'), 'terugzetten mislukt: INTERNAL');
        assertEq([existsSync(target), helpers().length, records().length], [false, 1, 1], 'het record en de vorige versie blijven');
        assertEq(hash(new Uint8Array(readFileSync(join(root, helpers()[0])))), hash(plain), 'de vorige versie onder haar hulpnaam');
        for (const name of helpers()) rmSync(join(root, name));
        for (const name of records()) rmSync(join(appData, name));
      }
    }

    writeFileSync(target, plain);
    let placed = 0;
    ipc.faults.place = (_from, _to, real) => { if (++placed !== 1) return undefined; const answer = real(); S().setUI({ featureFlags: {} }); return answer; };
    const withdrawn = await exportRpc(target, true, makeCtx());
    ipc.faults.place = null; flagOn(true);
    assert(!withdrawn.ok && withdrawn.code === 'VALIDATION' && withdrawn.error.includes('cannot save or export it as IFC yet'),
      'de flag uit tijdens het opzijzetten: de weigering van main');
    assertEq([fileHash(target), helpers(), records()], [hash(plain), [], []], 'het doel bytegelijk terug, geen hulpbestand, geen record');

    const named = S().tasks.find(t => t.id === task.id)!.name;
    placed = 0;
    ipc.faults.place = (_from, _to, real) => {
      if (++placed !== 2) return undefined;
      const answer = real(); S().updateTask(task.id, { name: 'Tijdens de definitieve plaatsing' }); return answer;
    };
    const during = await exportRpc(target, true, makeCtx());
    ipc.faults.place = null;
    assert(during.ok, `een bewerking terwijl de definitieve plaatsing onderweg is: vervangen (grens 2247): ${during.ok ? '' : during.error}`);
    const exportedTasks = (await openForeign(new Uint8Array(readFileSync(target)))).tasks;
    assert(exportedTasks.some(t => t.name === named) && !exportedTasks.some(t => t.name === 'Tijdens de definitieve plaatsing'),
      'het exportbestand heeft de planning van de opdracht');
    assert(S().tasks.some(t => t.name === 'Tijdens de definitieve plaatsing') && S().isDirty, 'de bewerking staat in het document');
    assertEq([helpers(), records()], [[], []], 'geen hulpbestand, geen record');
  } finally {
    ipc.faults.place = null; ipc.dispose(); fileToolDeps.getFs = previousGetFs;
    useAppStore.setState(s => { s.ui.featureFlags = {}; }); resetToSingleEmptyDocument();
    rmSync(root, { recursive: true, force: true }); rmSync(appData, { recursive: true, force: true });
  }
});

await run();
