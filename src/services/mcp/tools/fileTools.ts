import { errorText } from '@/utils/errors';
import { dirnameOf } from '@/utils/filePath';
import { ScopeEscapeError } from '../fileScopeError';
// MCP-bridge — de TWEE BESTANDS-TOOLS.
//
// `export_ifc` en `import_schedule` zijn de enige tools die de wereld BUITEN de app raken. Daarom:
//
//  1. FS-SCOPE. De Tauri-capability dekt `$HOME` (recursief), niet de hele schijf.
//     Elk pad wordt eerst genormaliseerd (`..`/`.`/dubbele scheiders, `~`-expansie) en daarna tegen
//     de home-map gehouden; erbuiten ⇒ code `SCOPE` met uitleg. Normaliseren VÓÓR de vergelijking is
//     het hele punt: `$HOME/../../etc/x` ziet er anders uit als "binnen $HOME". Deze guard is
//     LEXICAAL — hij redeneert over de padtekst, niet over wat er op schijf staat. Een symlink
//     BINNEN `$HOME` die naar buiten wijst passeert hem dus; dat is bewust: de Tauri-fs-scope
//     (capability) is de tweede, gezaghebbende poort die zulke ontsnappingen alsnog weigert. De
//     JS-guard levert de nette, uitlegbare fout; de capability levert de harde grens.
//  2. OVERSCHRIJVEN. `export_ifc` weigert een bestaand bestand zonder expliciete `overwrite: true`.
//     Die controle is NIET atomair (check-dan-schrijf): tussen `exists` en
//     `writeTextFile` kan een ander proces het bestand aanmaken. Acceptabel voor deze
//     single-user-desktopcontext; de exclusieve aanmaak in atomicWrite beschermt alleen het
//     eigen halffabricaat. De uiteindelijke doelnaam is daarmee niet vergrendeld.
//  3. GEEN USER-DIALOOG. Bewust geaccepteerd: het pad komt uit de AI-args in plaats
//     van uit een bestandskiezer — de instemming verschuift naar de opt-in van de bridge zelf. Het
//     resultaat is altijd zichtbaar (import = een tabblad, export = een gemeld pad).
//  4. GEEN AI-BACKUP, GEEN TRANSACTIE. `import_schedule` triggert zelf géén backup
//     (de per-document-teller start op het RESULTERENDE document, zodat de eerste echte mutatie
//     precies de post-import-staat vastlegt) ⇒ `kind: 'other'`, en het laden loopt via de gedeelde
//     open-actie `openAsDocument` (→ `applyLoadedProject`, net als Bestand → Openen), niet via
//     `runInMcpTransaction`.
//  5. DRIFT-ANKER. `export_ifc` schrijft de inhoud van het ACTIEVE document weg ⇒ volle drift-check
//     (het verkeerde document exporteren is stil fout). `import_schedule` verzet het anker naar het
//     resulterende document — zonder dat zou de import zichzelf klemzetten.
//
// De fs-rand loopt via de injecteerbare naad `fileToolDeps` (zelfde motief als `backup.ts`): de
// echte implementatie importeert `@tauri-apps/*` DYNAMISCH binnen een `isTauri()`-tak (anders breekt
// de web-build), de headless tests spuiten een in-memory fs in.

import { FileTextDecodingError } from '../fileTextError';
import { isTauri } from '@/utils/platform';
import { prepareIfcOutput, IfcWriteBlockedError } from '@/state/prepareIfcOutput';
import { MergeNeedsPhase2Error } from '@/services/ifc/foreign/mergeErrors';
import { hasForeignContent } from '@/services/ifc/foreign/ifcSource';
import { settledUnchanged } from '@/state/documentSource';
import { documentContentOf } from '@/state/documentSaveState';
import { detectXmlFlavor, parseOpenedFile, readFormatForFile, readFormatInput, readOptionsFor, type FormatInput, type FormatReadOptions } from '@/services/formatRegistry';
import { IFC_FOREIGN_OPEN_WARN_MIB, opensLargeForeignSource } from '@/services/ifc/foreignOpenSize';
import { buildExportIFCInput, sameIFCSource } from '@/state/ifcSaveInput';
import { exportHitsOwnFile } from '@/state/savedLiteralCalendars';
import { runProjectFileWrite } from '@/services/fileAccess/writeCoordinator';
import { ifcSchemaBlocksSilentWrite, ifcSchemaQuestionFor } from '@/services/ifc/ifcSchemaQuestion';
import { DEFAULT_IFC_SCHEMA, projectIfcSchema } from '@/types/project';
import { extensionOf, isIfcxName } from '@/utils/filePath';
import { isMultiDocumentImport, type OpenedImport } from '@/services/importTypes';
import { findIfcxModel } from '@/services/ifc/ifcxModelSession';
import { bindExpectedDoc, buildEnvelope, guardNonTransactional, postAwaitGuards, toolError } from './runtime';
import { guardBridgeFlags } from './documentTools';
import type { McpContext, McpToolAnnotations, McpToolDef, McpToolResult } from '../contracts';
import { writeUserTextFileTauri, writeNewUserBytesTauri } from '@/services/fileAccess/atomicWrite';
import { ByteWriteError } from '@/services/fileAccess/byteWrite';
import { compareFilePaths, type FileIdentityFs } from '@/services/fileAccess/fileIdentity';
import { saveTargetRef, type FileRef, type PickedSaveTarget, type RefuseBeforePlace } from '@/services/fileAccess';
import { observeRegularFileTauri, scanTargetPathTauri } from '@/services/fileAccess/tauriBackend';
import { replaceOwnPathWithRecovery, type OwnPathReplaceResult } from '@/state/ownFileReplace';
import { precomputeSha256 } from '@/services/xerSourceArchive';
import { capturedTargetReaders } from '@/services/fileAccess/foreignSourceTarget';
import { textWriteCheck, type TargetForeignScan } from '@/services/ifc/foreign/targetForeignScan';
import { writeIFC } from '@/services/ifc/ifcWriter';
import type { AppState } from '@/state/appStore';
import type { ForeignSourceMark } from '@/services/ifc/foreign/foreignSourceMark';
import {
  exportTargetPermission, ifcFullWriteBlocked, refusedTargetContent, refusedTargetIdentity, refusedWriteTarget,
  type WriteTargetDeps, type WriteTargetRefusal,
} from '@/state/ifcForeignGuard';
import { openTabFor, readsOwnIfcx, readVersionOf, hashedForTabs, switchToOpenDocument } from '@/state/openDocumentFor';
import { ifcForeignContentEnabled, ifcxEnabled } from '@/utils/featureFlags';
import { namesFollowFormat } from '@/state/ifcxGuard';
import { writtenForeignChangeCount } from '@/state/foreignChangesWrittenNotice';

/** #804: IFC-uitvoer blijft geweigerd met ontbrekende bronbytes of de flag uit (`state/ifcForeignGuard.ts`). */
const FOREIGN_CONTENT_REFUSAL = 'The active document contains a building model or data from other programs. The app cannot ' +
  'save or export it as IFC yet, because the IFC would lose that content. Other export formats still work.';

const UNKEPT_SOURCE_REFUSAL = 'The file this document was opened from has, or may have, data from other programs that this ' +
  'server cannot keep: for example an IFC2X3 file with such data, a value from another program in a schedule field, or a ' +
  'file it could not read completely. An IFC written now could lose that data, so nothing was written. Reading and ' +
  'changing the schedule still work, but the changes made through this server stay in its memory only: neither route ' +
  'below includes them, so make them again after the new import. What the user can do: if the file holds only a schedule ' +
  '(for example one with an unusual header, or one saved by an older version), open it in the Open Planner Studio app with ' +
  'the experimental setting "Open IFC with a building model" off and save it there. That setting is in Settings > ' +
  'Advanced > Experimental; if that block is hidden, the setting keeps its last choice, and clicking the version number ' +
  'there at least twice a second for 5 seconds (or holding Enter on it) shows the block. If the file does hold data from other ' +
  'programs, saving in the app also keeps only the ' +
  'schedule; to keep that data, save the file again as IFC4 or IFC4X3 in the program that made it and import it again.';

function foreignContentRefusal(ctx: McpContext): string {
  return fileToolDeps.mainRouteUnlessForeign && ctx.app.store.getState().foreignSourceMark?.sourceMissing
    ? UNKEPT_SOURCE_REFUSAL : FOREIGN_CONTENT_REFUSAL;
}

/** #804 fase 1a, fixronde 1: het pad is het bronbestand van een open document met een vreemd deel. Blijft na fase 1c. */
const FOREIGN_SOURCE_TARGET_REFUSAL = (path: string) => `'${path}' is the source file of an open document that also ` +
  'contains a building model or data from other programs. Writing here would replace that content with only the ' +
  'schedule. Export to another path.';

/** Knownbug 1907: het pad is het bestand van een ander open document (zoals Opslaan als in de app, #1022). Geldt in de
 *  app en in de headless server, die ook meerdere documenten open kan hebben (review van #1064). */
const OPEN_DOCUMENT_TARGET_REFUSAL = (path: string) => `'${path}' is the file of another open document. Writing here ` +
  'would replace that document\'s file. Export to another path, or close that document first.';

/** #804 fixronde 2: het bestaande bestand op het pad bevat zelf een gebouwmodel (flag `ifcForeignContent` aan). */
const BUILDING_MODEL_TARGET_REFUSAL = (path: string) => `'${path}' already contains a building model. Writing here ` +
  'would replace the model with only the schedule. Export to another path.';

/** Review van #870: een bestaand STEP-bestand op het pad waarin de app geen datasectie volgens ISO 10303-21 vindt. De app
 *  kan niet zien of er een gebouwmodel in staat, dus schrijft hij er niet over (flag `ifcForeignContent` aan). */
const UNREADABLE_TARGET_REFUSAL = (path: string) => `'${path}' is an IFC/STEP file the app cannot read reliably; it may ` +
  'contain a building model. Writing here could replace that model with only the schedule. Export to another path.';

const exportIfcDescription = (replaces: boolean) =>
  'Write the ACTIVE document to `path` as IFC (complete, the native format), inside the home folder. ' +
  (replaces ? 'Replaces an existing file only with `overwrite: true`; the replaced file is then gone.'
    : 'Replaces a file only with `overwrite: true`; documents with preserved foreign content require a new file name.') +
  ' Returns characters for text or byteLength for bytes. An export, not "save as": the document stays unsaved. Tell ' +
  `the user the path; pass on \`schemaNotice\`${replaces ? ' and `replaceNotice`' : ''}. Writing over the source file of an ` +
  'unwritable schema (e.g. IFC2X3), or over a file not provably different from it, is refused: choose a new file name or ' +
  'let the user save in the app. The file of another open document is refused too, even with `overwrite: true`.';

const OWN_FILE_TARGET_REFUSAL = (path: string) => `'${path}' is the file of the active document itself. An export does not ` +
  "update a document's own file: ask the user to save in the app, or export to another path.";

const TARGET_CHANGED = (path: string) => `'${path}' changed after the app read it (another program wrote, moved or removed it). ` +
  'Nothing was replaced. Export again with overwrite: true if you still mean to replace it.';

const NOT_SAFELY_REPLACEABLE = (path: string) => `'${path}' cannot be replaced safely here (a link, or a file system without ` +
  'a safe replacement). Nothing was written. Export to a new file name.';

function writeTargetError(ctx: McpContext, path: string, reason: WriteTargetRefusal | null): McpToolResult | null {
  switch (reason) {
    case null: return null;
    case 'open-source': return toolError(ctx, 'VALIDATION', ifcForeignContentEnabled(ctx.app.store.getState().ui.featureFlags)
      ? OWN_FILE_TARGET_REFUSAL(path) : FOREIGN_SOURCE_TARGET_REFUSAL(path));
    case 'open-document': case 'source-not-secured': return toolError(ctx, 'VALIDATION', OPEN_DOCUMENT_TARGET_REFUSAL(path));
    case 'foreign-content': return toolError(ctx, 'VALIDATION', `'${path}' already contains data from other programs. Export to another path.`);
    case 'building-model': return toolError(ctx, 'VALIDATION', BUILDING_MODEL_TARGET_REFUSAL(path));
    case 'unreadable-target': return toolError(ctx, 'VALIDATION', UNREADABLE_TARGET_REFUSAL(path));
  }
}

const DOCUMENT_CHANGED_DURING_EXPORT = 'The document changed during the export. Nothing was written. Retry the export.';

function replaceError(ctx: McpContext, path: string, result: OwnPathReplaceResult, stopped: McpToolResult | null): McpToolResult | null {
  switch (result.code) {
    case 'replaced': return null;
    case 'stopped': return stopped ?? toolError(ctx, 'VALIDATION', DOCUMENT_CHANGED_DURING_EXPORT);
    case 'planning-changed': return toolError(ctx, 'VALIDATION', `The document changed during the export. '${path}' was not replaced; ` +
      'the file is as it was. Retry the export.');
    case 'replace-withdrawn': return toolError(ctx, 'VALIDATION', FOREIGN_CONTENT_REFUSAL);
    case 'target-changed': return toolError(ctx, 'VALIDATION', TARGET_CHANGED(path));
    case 'save-as-only': return toolError(ctx, 'VALIDATION', NOT_SAFELY_REPLACEABLE(path));
    case 'not-recorded': return toolError(ctx, 'INTERNAL', `'${path}' cannot be replaced safely right now, because crash recovery ` +
      'could not be updated. Nothing was written. Export to a new file name.');
    case 'failed': return toolError(ctx, 'INTERNAL', `Replacing '${path}' failed: ${result.detail}. The file is as it was.`);
    case 'unknown': return toolError(ctx, 'INTERNAL', `The app does not know whether '${path}' was written correctly: something ` +
      'changed in the folder during the write. Nothing was restored or cleaned up. Check the file, or export again to a new file name.');
    case 'target-taken': return toolError(ctx, 'INTERNAL', `While replacing '${path}', another program put a new file there. There ` +
      `are now three files: that new file at '${result.target}', the export in '${result.temp}' and the previous version in '${result.previous}'.`);
    case 'previous-stranded': return toolError(ctx, 'INTERNAL', `Replacing '${path}' failed, and the previous version could not be ` +
      `put back. It is now in '${result.previous}'.`);
  }
}

function replacedNotice(path: string, result: Extract<OwnPathReplaceResult, { code: 'replaced' }>): string | undefined {
  const lines = [
    ...(result.otherVersion ? [`Another program changed '${path}' while the app replaced it. That version was kept as '${result.otherVersion}'.`] : []),
    ...(result.leftOver ? [`A file from the replacement was left at '${result.leftOver}'. Check whether it is still needed.`] : []),
  ];
  return lines.length > 0 ? lines.join(' ') : undefined;
}

// --- fs-naad -------------------------------------------------------------------------------------

/** Minimale bestandssysteem-abstractie voor de twee bestands-tools. */
export interface McpFileFs extends FileIdentityFs {
  /** De headless host beschermt bestaande doelen ook zonder UI-flag. */
  readonly protectExistingTargets?: boolean;
  readonly warnsLargeForeignSource?: boolean;
  /** Wortel van de toegestane scope (`$HOME`). */
  homeDir(): Promise<string>;
  exists(path: string): Promise<boolean>;
  writeTextFile(path: string, content: string): Promise<void>;
  writeNewUserBytes?(path: string, bytes: Uint8Array): Promise<void>;
  readTextFile(path: string): Promise<string>;
  readFile(path: string): Promise<Uint8Array>;
  /**
   * Optioneel: de tweede, fysieke scope-poort ná de lexicale `checkScope`. Geeft een uitleg terug als
   * `path` via een link (symlink, junction) of een andere alias buiten de scope uitkomt, anders `null`.
   * De headless MCP-server (`headless/mcp-server/`, issue #570) levert hem, want daar is geen
   * Tauri-capability die zulke ontsnappingen weigert. De app laat hem weg: daar blijft de capability de
   * harde grens (zie punt 1 bovenaan), en het gedrag van de app verandert dus niet.
   */
  confine?(path: string): Promise<string | null>;
  /**
   * Optioneel (#804 fixronde 2): een bestaand bestand als stroom lezen voor de doelcontrole (bevat het een
   * model of vreemd deel?); `null` = bewezen ontbrekend. Zonder lezer weigert een inhoudscontrole veilig.
   */
  scanTarget?(path: string): Promise<TargetForeignScan | null>;
  readonly replaceUserBytes?: UserFileReplace;
}

interface UserFileReplace {
  observe(path: string): Promise<PickedSaveTarget['current'] | 'missing'>;
  replace(path: string, prepared: { bytes: Uint8Array; sha256: string }, expected: Uint8Array, guards: {
    stopBeforeWrite: () => Promise<boolean>; refuseBeforePlace: RefuseBeforePlace; planningChanged: () => boolean; replaceAllowed: () => boolean;
  }): Promise<OwnPathReplaceResult>;
}

/** Echte (Tauri-)fs; dynamisch geïmporteerd binnen een `isTauri()`-tak — spiegel van
 *  `recoveryStore.ts`/`backup.ts`, zodat de web-build niet op een top-level `@tauri-apps`-import breekt. */
export async function realFs(): Promise<McpFileFs> {
  if (!isTauri()) {
    throw new Error(
      'The file tools only work in the desktop app (Tauri): the browser version has no direct file system ' +
      'access. Use File → Open/Export there.',
    );
  }
  const { exists, stat, readTextFile, readFile, mkdir } = await import('@tauri-apps/plugin-fs');
  const { homeDir } = await import('@tauri-apps/api/path');
  return {
    warnsLargeForeignSource: true,
    homeDir: () => homeDir(),
    exists: (p) => exists(p),
    stat: (p) => stat(p),
    readTextFile: (p) => readTextFile(p),
    readFile: (p) => readFile(p),
    scanTarget: (p) => scanTargetPathTauri(p),
    replaceUserBytes: {
      observe: observeRegularFileTauri,
      replace: async (p, prepared, expected, guards) => replaceOwnPathWithRecovery({
        documentId: null, path: p, prepared, source: { bytes: expected, sha256: await precomputeSha256(expected) },
        commit: () => {}, ...guards,
      }),
    },
    writeNewUserBytes: async (p, bytes) => {
      const dir = dirnameOf(p).replace(/\\/g, '/');
      if (dir) await mkdir(dir, { recursive: true });
      await writeNewUserBytesTauri(p, bytes);
    },
    writeTextFile: async (p, content) => {
      const dir = dirnameOf(p).replace(/\\/g, '/');
      if (dir) await mkdir(dir, { recursive: true }); // no-op wanneer de map al bestaat
      await writeUserTextFileTauri(p, content); // `overwrite: true` mag een bestaand IFC nooit afkappen
    },
  };
}

/** Injecteerbare afhankelijkheden (tests vervangen `getFs` door een in-memory fake). */
export const fileToolDeps: { getFs: () => Promise<McpFileFs>; mainRouteUnlessForeign: boolean } = {
  getFs: realFs, mainRouteUnlessForeign: false,
};

export function appForeignContentRoute(ctx: McpContext): boolean {
  return ifcForeignContentEnabled(ctx.app.store.getState().ui.featureFlags) && !fileToolDeps.mainRouteUnlessForeign;
}

async function keptForeignContent(input: FormatInput): Promise<OpenedImport | null> {
  try {
    const parsed = await parseOpenedFile(input, undefined, { ifcBytes: true });
    return !isMultiDocumentImport(parsed) && hasForeignContent(parsed.ifcSource) ? parsed : null;
  } catch {
    return null;
  }
}

interface HeadlessIfcRead {
  readonly parsed: OpenedImport;
  readonly unkept: (opened: AppState) => ForeignSourceMark | null;
}

async function headlessIfcRead(path: string, name: string, bytes: Uint8Array): Promise<HeadlessIfcRead> {
  const text = new TextDecoder('utf-8', { ignoreBOM: true }).decode(bytes);
  const check = await textWriteCheck(text);
  if (typeof check !== 'function') {
    const kept = await keptForeignContent({ name, bytes });
    if (kept) return { parsed: kept, unkept: () => null };
  }
  const parsed = await parseOpenedFile({ name, text });
  const mark: ForeignSourceMark = {
    sha256: await precomputeSha256(bytes), byteLength: bytes.length, filePath: path, siteFileId: null, handle: null, sourceMissing: true,
  };
  return {
    parsed,
    unkept: (opened) => (typeof check !== 'function' || check(writeIFC(buildExportIFCInput(opened, 'merge'))) ? mark : null),
  };
}

// --- Padnormalisatie + scope ---------------------------------------------------------------------

/**
 * Normaliseer een ABSOLUUT pad: backslashes → `/`, `.`/lege segmenten weg, `..` opgelost, geen
 * afsluitende slash. Retourneert `null` voor een relatief pad of een `..` dat boven de wortel klimt —
 * beide zijn per definitie niet te scopen en worden geweigerd. Bewust een eigen implementatie: het
 * Node-`path`-pakket bestaat niet in de webview-build.
 */
export function normalizeAbsolutePath(input: string): string | null {
  const unified = input.replace(/\\/g, '/');
  // UNC- en devicepaden mogen niet stil een lokaal POSIX-pad worden (knownbug 213).
  if (unified.startsWith('//')) return null;
  let root = '';
  let rest: string;
  const drive = /^([A-Za-z]:)\//.exec(unified); // Windows: C:/…
  if (drive) {
    root = drive[1];
    rest = unified.slice(drive[1].length);
  } else if (unified.startsWith('/')) {
    rest = unified;
  } else {
    return null; // relatief pad — er is geen werkmap-begrip aan deze kant van de bridge
  }
  const out: string[] = [];
  for (const seg of rest.split('/')) {
    if (seg === '' || seg === '.') continue;
    if (seg === '..') {
      if (out.length === 0) return null; // klimt boven de wortel uit
      out.pop();
      continue;
    }
    out.push(seg);
  }
  return `${root}/${out.join('/')}`;
}

/** Uitkomst van de scope-controle: het genormaliseerde pad, of een uitleg waarom het buiten de scope valt. */
type ScopeCheck = { ok: true; path: string } | { ok: false; reason: string };

/**
 * Controleer of `input` binnen de `$HOME`-fs-scope valt. `~`/`~/…` wordt eerst naar
 * de home-map geëxpandeerd (comfort — het resultaat ligt per definitie binnen de scope). Vergelijking
 * gebeurt op genormaliseerde paden; bij een Windows-driveletter hoofdletterongevoelig.
 */
export function checkScope(home: string, input: string): ScopeCheck {
  const expanded = input === '~' || input.startsWith('~/') || input.startsWith('~\\')
    ? `${home.replace(/[\\/]+$/, '')}/${input.slice(2)}`
    : input;
  if ([expanded, home].some(path => path.replace(/\\/g, '/').startsWith('//'))) {
    return {
      ok: false,
      reason: 'UNC/network and Windows device paths are not supported by the file tools. ' +
        'Use a local absolute path and a local home/working folder instead; no file was read or written.',
    };
  }
  const target = normalizeAbsolutePath(expanded);
  const root = normalizeAbsolutePath(home);
  if (target === null || root === null) {
    return {
      ok: false,
      reason:
        `Path '${input}' is not usable: give an ABSOLUTE path inside '${home}' (a relative path, or a path ` +
        'that climbs above the root via \'..\', is refused).',
    };
  }
  const windows = /^[A-Za-z]:/.test(target) || /^[A-Za-z]:/.test(root);
  const t = windows ? target.toLowerCase() : target;
  const r = windows ? root.toLowerCase() : root;
  const prefix = r.endsWith('/') ? r : `${r}/`;
  if (!t.startsWith(prefix)) {
    return {
      ok: false,
      reason:
        `Path '${input}' is outside the allowed file scope. The app may only read and write inside the home ` +
        `folder '${home}'; choose a path inside it.`,
    };
  }
  return { ok: true, path: target };
}

const IFCX_EXPORT_REFUSAL = 'planner_export_ifc writes IFC (STEP), never IFCX: choose a path ending in .ifc.';

// --- Formaatherkenning ---------------------------------------------------------------------------

/** Leesbaar formaatlabel op basis van de extensie (de XML-variant volgt het root-element via
 *  `detectXmlFlavor` — dezelfde beslissing als de lezerkeuze in `formatRegistry`, nooit vrije tekst).
 *  `MPP14`: de enige binaire indeling die dit pad kent — `.mpp` (MS Project 2010-2021,
 *  alleen-lezen native lezer, zie `src/services/mpp/`). */
function formatOf(path: string, content: string): 'IFC' | 'CSV' | 'P6-XML' | 'MSPDI-XML' | 'MPP14' | 'XER' {
  const ext = extensionOf(path);
  if (ext === 'csv') return 'CSV';
  if (ext === 'mpp') return 'MPP14';
  if (ext === 'xer') return 'XER';
  if (ext === 'xml') return detectXmlFlavor(content) === 'p6' ? 'P6-XML' : 'MSPDI-XML';
  return 'IFC';
}

// --- Annotaties ----------------------------------------------------------------------------------

/**
 * Bestands-tool-annotaties. `openWorldHint: true` is de expliciete uitzondering ("de server raakt
 * niets buiten de app **behalve de expliciete bestands-tools**"): deze twee tools
 * lezen/schrijven op het bestandssysteem van de gebruiker, dus de MCP-client hoort dat te weten.
 */
const EXPORT_ANNOTATIONS: McpToolAnnotations = {
  readOnlyHint: false,
  destructiveHint: false, // weigert overschrijven tenzij de aanroeper er expliciet om vraagt
  idempotentHint: false,
  openWorldHint: true,
};

const IMPORT_ANNOTATIONS: McpToolAnnotations = {
  readOnlyHint: false,
  destructiveHint: true, // destructiveHint op import_schedule
  idempotentHint: false,
  openWorldHint: true,
};

/**
 * Review #336 punt 4 (issue #292): de app verandert een bestandstype nooit stil. Is het actieve document
 * geopend uit een IFC-bestand in een schema dat de app niet schrijft (IFC2X3 e.d., een open schemavraag
 * zonder "houden"), dan zou een export over DAT bestand het stil IFC 4.3 ADD2 maken. Dat weigert de tool,
 * ook met `overwrite: true`; de gebruiker slaat het in de app op en kiest daar. Een aantoonbaar
 * ander bestand mag; een andere schrijfwijze of link is geen bewijs van verschil.
 */
async function refuseSilentSchemaChange(ctx: McpContext, fs: McpFileFs, path: string): Promise<McpToolResult | null> {
  const state = ctx.app.store.getState();
  // De echte fs is hierboven al Tauri-only. De expliciete true houdt de injecteerbare naad
  // headless testbaar; site-/handle-doelen zijn ook dan geen lokale paden.
  const own = saveTargetRef(state, true);
  if (!ifcSchemaBlocksSilentWrite(state.project, state.ifcSource) || own?.kind !== 'path') return null;
  const identity = await compareFilePaths(fs, path, own.path);
  if (identity === 'different') return null;
  if (identity === 'unknown') {
    return toolError(ctx, 'VALIDATION',
      `Could not establish that '${path}' is a different file from the document's own file. ` +
      'File identity metadata is unavailable or could not be read. Export to a new file name, or ask ' +
      'the user to save the document in the app and choose its IFC schema.');
  }
  const fileSchema = ifcSchemaQuestionFor(state.project, state.ifcSource)?.fileSchema ?? '?';
  return toolError(
    ctx,
    'VALIDATION',
    `'${path}' is the document's own file, opened as ${fileSchema}. The app cannot write ${fileSchema}; ` +
    `writing here would silently change the file type to ${DEFAULT_IFC_SCHEMA}. Ask the user to save the ` +
    'document in the app (Save asks which schema to use), or export to another path.',
  );
}

// --- Tooldefinities ------------------------------------------------------------------------------

export const fileTools: McpToolDef[] = [
  {
    name: 'planner_export_ifc',
    description: exportIfcDescription(false),
    describe: ctx => exportIfcDescription(appForeignContentRoute(ctx)),
    kind: 'other',
    batchable: false, // export_ifc/import_schedule zijn uitgesloten van batch
    inputSchema: {
      type: 'object',
      properties: {
        path: { type: 'string', description: 'Absolute, or starting with ~.' },
        overwrite: { type: 'boolean' },
      },
      required: ['path'],
      additionalProperties: false,
    },
    annotations: EXPORT_ANNOTATIONS,
    handler: async (args, ctx): Promise<McpToolResult> => {
      // Volle guard incl. drift: we schrijven de inhoud van het ACTIEVE document weg.
      const blocked = guardNonTransactional(ctx);
      if (blocked) return blocked;
      const asking = ctx.app.store.getState();
      if (!(await settledUnchanged(ctx.app.store.getState, documentContentOf(asking, asking.activeDocumentId)!))) {
        return postAwaitGuards(ctx) ?? guardNonTransactional(ctx) ?? toolError(ctx, 'VALIDATION', DOCUMENT_CHANGED_DURING_EXPORT);
      }
      if (ifcFullWriteBlocked(ctx.app.store.getState())) return toolError(ctx, 'VALIDATION', foreignContentRefusal(ctx));
      const raw = (args ?? {}) as { path?: unknown; overwrite?: unknown };
      if (typeof raw.path !== 'string' || raw.path.trim() === '') {
        return toolError(ctx, 'VALIDATION', 'Parameter \'path\' (text) is required: the absolute target path of the IFC file.');
      }
      if (raw.overwrite !== undefined && typeof raw.overwrite !== 'boolean') {
        return toolError(ctx, 'VALIDATION', 'Parameter \'overwrite\' must be true or false.');
      }
      const overwrite = raw.overwrite === true;
      const asked = ctx.app.store.getState();
      if (namesFollowFormat(asked, asked.ui.featureFlags) && isIfcxName(raw.path.trim())) {
        return toolError(ctx, 'VALIDATION', IFCX_EXPORT_REFUSAL);
      }

      let fs: McpFileFs;
      try {
        fs = await fileToolDeps.getFs();
      } catch (e) {
        return toolError(ctx, 'INTERNAL', errorText(e));
      }

      let path: string;
      let home: string;
      // `existed` wordt ALTIJD bepaald, ook met `overwrite: true` — de respons moet melden wat er
      // werkelijk gebeurde (vervangen of nieuw aangemaakt), niet welke vlag de aanroeper meestuurde.
      let existed: boolean;
      try {
        home = await fs.homeDir();
        const scope = checkScope(home, raw.path);
        if (!scope.ok) return toolError(ctx, 'SCOPE', scope.reason);
        path = scope.path;
        const escaped = await fs.confine?.(path);
        if (escaped) return toolError(ctx, 'SCOPE', escaped);
        existed = await fs.exists(path);
        if (existed && !overwrite) {
          return toolError(
            ctx,
            'VALIDATION',
            `A file already exists at '${path}'. Pass 'overwrite': true to replace it, or choose another ` +
            'path — the AI does not overwrite on its own.',
          );
        }
      } catch (e) {
        return toolError(ctx, e instanceof ScopeEscapeError ? 'SCOPE' : 'INTERNAL', `Could not check the target path: ${errorText(e)}`);
      }

      // Na de fs-awaits opnieuw: de gebruiker kan intussen gepauzeerd, alleen-lezen gezet, een
      // dialoog geopend of van tabblad gewisseld hebben — dan zou hier een ander document of een
      // half-bewerkte staat weggeschreven worden.
      const lateBlocked = postAwaitGuards(ctx) ?? guardNonTransactional(ctx);
      if (lateBlocked) return lateBlocked;
      const checked = ctx.app.store.getState();
      const refused = await refuseSilentSchemaChange(ctx, fs, path);
      // Fixronde 1: niet over het bronbestand van een document met een vreemd deel (ook een ander open document, en ook
      // na crashherstel, via het kenmerk). Pad of bestandsidentiteit, zoals de schemacontrole hierboven. Fixronde 2: met
      // de flag aan ook niet over een bestaand bestand met een gebouwmodel (dezelfde doelcontrole als Opslaan als).
      // Knownbug 1907: ook niet over het bestand van een ander open document, in de app en headless.
      const ref = { kind: 'path', path } as const;
      const pathReaders = () => (fs.scanTarget ? { scanPath: (p: string) => fs.scanTarget!(p) } : {});
      const identityDeps = {
        identityFs: async () => fs, openDocumentsExcept: checked.activeDocumentId, protectExistingTargets: fs.protectExistingTargets,
      };
      const identity = await refusedTargetIdentity(checked, ref, identityDeps);
      const live = ctx.app.store.getState();
      const replacing = !refused && identity === 'check-content' && existed && overwrite && hasForeignContent(checked.ifcSource)
        && live.activeDocumentId === checked.activeDocumentId && live.ifcSource === checked.ifcSource && !ifcFullWriteBlocked(live)
        ? fs.replaceUserBytes : undefined;
      const observed = replacing ? await replacing.observe(path) : undefined;
      if (observed === 'missing') return toolError(ctx, 'VALIDATION', TARGET_CHANGED(path));
      const targetDeps: WriteTargetDeps = {
        ...identityDeps,
        readers: observed === undefined ? pathReaders : capturedTargetReaders(observed, pathReaders),
        ...(observed === undefined ? {} : exportTargetPermission(checked.ifcSource, { path, current: observed })),
      };
      const foreignTarget = identity === 'check-content' ? await refusedTargetContent(ref, targetDeps) : identity;
      // Identiteit opvragen is ook async: pauze, dialoog en documentdrift winnen nog steeds.
      const identityBlocked = postAwaitGuards(ctx) ?? guardNonTransactional(ctx);
      if (identityBlocked) return identityBlocked;
      const state = ctx.app.store.getState();
      if (state.filePath !== checked.filePath || state.fileHandle !== checked.fileHandle
        || state.siteFileId !== checked.siteFileId
        || projectIfcSchema(state.project) !== projectIfcSchema(checked.project)
        || state.project.ifcSchemaUnconfirmed !== checked.project.ifcSchemaUnconfirmed) {
        return toolError(ctx, 'VALIDATION', 'The document save target or IFC schema changed during the file identity check. Retry the export.');
      }
      if (refused) return refused;
      const targetError = writeTargetError(ctx, path, foreignTarget);
      if (targetError) return targetError;
      if (ifcFullWriteBlocked(state)) return toolError(ctx, 'VALIDATION', foreignContentRefusal(ctx));
      // Gedeelde state→writer-invoer (dezelfde bron als opslaan/auto-save), zodat deze route nooit
      // stil velden kan laten vallen. Een export: zonder een open schemavraag die niet bij de kop past.
      const input = buildExportIFCInput(state, 'merge');
      let output: Awaited<ReturnType<typeof prepareIfcOutput>>;
      try { output = await prepareIfcOutput(state, input); }
      catch (error) {
        if (error instanceof IfcWriteBlockedError) return toolError(ctx, 'VALIDATION', foreignContentRefusal(ctx));
        if (error instanceof MergeNeedsPhase2Error) return toolError(ctx, 'VALIDATION',
          `IFC export refused (${error.message}): the building model or data from other programs would not be fully preserved. ` +
          'Undo the last change or export the schedule to another format.');
        throw error;
      }
      const replacement = output.prepared && existed && replacing && observed instanceof Uint8Array
        ? { replacing, prepared: output.prepared, expected: observed } : null;
      if (output.prepared && existed && replacing && !replacement) return toolError(ctx, 'VALIDATION', NOT_SAFELY_REPLACEABLE(path));
      if (output.prepared && !replacement && (existed || !fs.writeNewUserBytes)) return toolError(ctx, 'VALIDATION',
        existed ? 'IFC export with a building model or data from other programs requires a new file name, even with overwrite: true.'
          : 'This file host cannot create an exclusive new byte file. Nothing was written.');
      const ifcSchema = fileToolDeps.mainRouteUnlessForeign && output.prepared ? output.prepared.source.schemaName : projectIfcSchema(input.project);
      const question = ifcSchemaQuestionFor(state.project, state.ifcSource);
      // Knownbug 1026 (review #872 ronde 3 en 4, Terra): een export over het eigen bestand legt de letterlijke kalenders
      // vast, zoals Opslaan; een aantoonbaar ander bestand niet (`exportHitsOwnFile`). Schrijven en vastleggen staan onder
      // dezelfde lock als Opslaan en AutoSave, zodat AutoSave er niet tussendoor de ankertekst schrijft.
      let replaceNotice: string | undefined;
      const changedWhileWaiting = (): McpToolResult | null => {
        const blocked = postAwaitGuards(ctx) ?? guardNonTransactional(ctx);
        if (blocked) return blocked;
        const now = ctx.app.store.getState();
        if (now.activeDocumentId !== state.activeDocumentId || !sameIFCSource(state, now)
          || (output.prepared && now.ifcSource !== state.ifcSource)
          || now.filePath !== state.filePath || now.fileHandle !== state.fileHandle || now.siteFileId !== state.siteFileId) {
          return toolError(ctx, 'VALIDATION', 'The document changed while the export waited for another save. Nothing was written. Retry the export.');
        }
        return ifcFullWriteBlocked(now) ? toolError(ctx, 'VALIDATION', foreignContentRefusal(ctx)) : null;
      };
      const writeError = await runProjectFileWrite(async () => {
        // Review #872 ronde 5 (Terra): wachten op de lock is ook een await. Pauze, alleen-lezen, dialoog en documentdrift
        // winnen; en is het document intussen veranderd (een opslag in de wachtrij), dan zou deze tekst oud zijn.
        const waitBlocked = changedWhileWaiting();
        if (waitBlocked) return waitBlocked;
        try {
          if (replacement) {
            let stopped: McpToolResult | null = null;
            const result = await replacement.replacing.replace(path, replacement.prepared, replacement.expected, {
              stopBeforeWrite: async () => {
                const reason = await refusedWriteTarget(ctx.app.store.getState(), ref, targetDeps);
                stopped = writeTargetError(ctx, path, reason) ?? changedWhileWaiting();
                return stopped !== null;
              },
              refuseBeforePlace: () => (stopped = changedWhileWaiting()) !== null,
              planningChanged: () => {
                const now = ctx.app.store.getState();
                return now.activeDocumentId !== state.activeDocumentId || !sameIFCSource(state, now) || now.ifcSource !== state.ifcSource;
              },
              replaceAllowed: () => ifcForeignContentEnabled(ctx.app.store.getState().ui.featureFlags),
            });
            const failure = replaceError(ctx, path, result, stopped);
            if (failure) return failure;
            if (result.code === 'replaced') replaceNotice = replacedNotice(path, result);
          } else if (output.prepared) await fs.writeNewUserBytes!(path, output.prepared.bytes);
          else await fs.writeTextFile(path, output.content);
        } catch (e) {
          // Knownbug 1131 stap 4: de nieuwe naam bestond intussen, of de plaatsing liet een onbekende stand achter.
          if (e instanceof ByteWriteError && e.reason === 'create-new') return toolError(ctx, 'VALIDATION',
            `'${path}' exists now; it did not exist when the export checked it. Nothing was written there. Check that file, and ${fs.replaceUserBytes
              ? 'export again with overwrite: true if you mean to replace it.' : 'export again to a new file name.'}`);
          if (e instanceof ByteWriteError && e.reason === 'source-changed') return toolError(ctx, 'INTERNAL',
            `The app does not know whether '${path}' was written correctly: something changed in the folder during the write. ` +
            'Nothing was restored or cleaned up. Check the file, or export again to a new file name.');
          const cause = e instanceof ByteWriteError && e.cause !== undefined ? e.cause : e;
          return toolError(ctx, e instanceof ScopeEscapeError ? 'SCOPE' : 'INTERNAL', `Writing to '${path}' failed: ${errorText(cause)}`);
        }
        const settling = ctx.app.store.getState().settleFingerprintAfterExport(state.activeDocumentId, output.prepared ? output.prepared.bytes : output.content);
        if (settling) await settling;
        if (!output.prepared && output.literalCalendarIds.length > 0 && await exportHitsOwnFile(saveTargetRef(state, true), { kind: 'path', path }, fs)) {
          ctx.app.store.getState().recordLiteralCalendarsWritten(state.activeDocumentId, output.literalCalendarIds);
        }
        return null;
      }, () => toolError(ctx, 'VALIDATION', 'The app is closing or installing an update. Nothing was written.'));
      if (writeError) return writeError;
      const foreignDataChanged = writtenForeignChangeCount(output.prepared);
      return {
        ok: true,
        envelope: buildEnvelope(ctx),
        data: {
          path,
          // Aantal TEKENS van het IFC-document (geen bytes: UTF-8 is multi-byte voor niet-ASCII
          // projectnamen/omschrijvingen, dus `length` zou als byte-telling onjuist zijn).
          ...(output.prepared
            ? { byteLength: output.prepared.bytes.byteLength }
            : { characters: output.content.length }),
          tasks: state.tasks.length,
          /** Werkelijke uitkomst: stond er al een bestand op dit pad dat nu vervangen is? */
          overwritten: existed,
          ...(state.ifcxReferences && ifcxEnabled(state.ui.featureFlags) ? {
            notice: 'The model reference and element links stay in the IFCX schedule. The IFC export omits them.',
          } : {}),
          ...(replaceNotice ? { replaceNotice } : {}),
          ...(foreignDataChanged > 0 ? {
            foreignDataChanged,
            foreignDataNotice: `${foreignDataChanged} IFC item(s) outside the schedule referred to something that was deleted from the schedule. `
              + 'They were adjusted or removed in this file.',
          } : {}),
          /** Het schema in de kop van het geschreven bestand (issue #292). */
          ifcSchema,
          // Alleen als het document als een ander schema geopend was dan dit bestand nu heeft.
          ...(question && question.fileSchema !== ifcSchema ? {
            schemaNotice: `The document was opened from a ${question.fileSchema} file. The app cannot write ` +
              `that schema, so this file is ${ifcSchema}. The document itself keeps its open schema question.`,
          } : {}),
        },
      };
    },
  },
  {
    name: 'planner_import_schedule',
    description:
      'Open a schedule file (.ifc, .xml from P6 or MS Project, .csv, .xer, .mpp) inside the home folder in a ' +
      'new active tab (an empty, unchanged active tab is reused); nothing is merged. In the app, with the experimental ' +
      'setting "Open IFC with a building model" on, an IFC path that is already open in a tab (the same path text after it is resolved ' +
      'inside the home folder) switches to that tab instead and returns it with `alreadyOpen: true`; that tab keeps its own content. ' +
      'If the file differs from the version that tab last read or saved, the response also has `changedOnDisk: true` and the app ' +
      'shows the user a strip that says to close the tab and open the file again to see the new version. If the app does not ' +
      'know which version that tab has, the ' +
      'file opens in a new tab. Tell the user what is lost: CSV has no calendar (dates can ' +
      'shift), resources or assignments; P6 XML maps Nonlabor resources to EQUIPMENT; MPP has no baselines or custom fields. ' +
      'Also pass on `notice`. Use `documents` in the response (one file can open several). Ids are per ' +
      'document; rebuild calendars with planner_update_calendar.',
    kind: 'other',
    batchable: false,
    inputSchema: {
      type: 'object',
      properties: {
        path: { type: 'string', description: 'Absolute, or starting with ~.' },
      },
      required: ['path'],
      additionalProperties: false,
    },
    annotations: IMPORT_ANNOTATIONS,
    handler: async (args, ctx): Promise<McpToolResult> => {
      // GEEN drift-check: het resultaat is per definitie een vers/hergebruikt tabblad en het anker
      // verzet mee. Wel de veiligheidsvlaggen + dialoog-guard.
      const blocked = guardBridgeFlags(ctx);
      if (blocked) return blocked;
      const raw = (args ?? {}) as { path?: unknown };
      if (typeof raw.path !== 'string' || raw.path.trim() === '') {
        return toolError(ctx, 'VALIDATION', 'Parameter \'path\' (text) is required: the absolute path of the file to import.');
      }

      let fs: McpFileFs;
      try {
        fs = await fileToolDeps.getFs();
      } catch (e) {
        return toolError(ctx, 'INTERNAL', errorText(e));
      }

      let path: string;
      try {
        const scope = checkScope(await fs.homeDir(), raw.path);
        if (!scope.ok) return toolError(ctx, 'SCOPE', scope.reason);
        path = scope.path;
        const escaped = await fs.confine?.(path);
        if (escaped) return toolError(ctx, 'SCOPE', escaped);
      } catch (e) {
        return toolError(ctx, e instanceof ScopeEscapeError ? 'SCOPE' : 'INTERNAL', `Could not check the source path: ${errorText(e)}`);
      }
      // `content` blijft '' voor een binair formaat — puur voor `formatOf` (verderop) om te sniffen
      // op CSV/P6-XML/MSPDI-XML-inhoud; het OPSLAGDOEL-besluit hangt niet af van `formatOf`'s
      // AI-facing label maar van de registry-vlag `canBeSaveTarget` (in `openAsDocument`, zie
      // verderop) — dus een binair formaat kan via `formatOf`'s IFC-terugval nooit per ongeluk als
      // opslagdoel-waardig gelezen worden.
      let input: FormatInput;
      let readOptions: FormatReadOptions = {};
      const keepsForeignOnly = fileToolDeps.mainRouteUnlessForeign && readFormatForFile(path).id === 'ifc';
      try {
        // Gedeelde isBinary?readFile:readTextFile-tak,
        // óók hier — `fs` (McpFileFs) is structureel compatibel met `readFormatInput`'s `FormatIO`.
        // #804 fase 1a: met de flag `ifcForeignContent` leest IFC als bytes, zoals Bestand → Openen.
        readOptions = { ...readOptionsFor(ctx.app.store.getState().ui.featureFlags), ifcBytes: keepsForeignOnly || appForeignContentRoute(ctx) };
        input = await readFormatInput(path, fs, readOptions);
      } catch (e) {
        const code = e instanceof ScopeEscapeError ? 'SCOPE' : e instanceof FileTextDecodingError ? 'VALIDATION' : 'NOT_FOUND';
        return toolError(ctx, code, `Could not read '${path}': ${errorText(e)}`);
      }
      const content = input.text ?? '';
      const headlessBytes = keepsForeignOnly ? input.bytes : undefined;

      let parsed: OpenedImport;
      let unkept: HeadlessIfcRead['unkept'] | null = null;
      try {
        // Geen `labels`: dienstlaag zonder `t(...)` — de MCP-laag is AI-facing en kent geen UI-taal.
        // `readIFC` valt dan terug op de Engelse default voor een bestand zonder IFCPROJECT (zie
        // ImportLabels).
        if (headlessBytes) ({ parsed, unkept } = await headlessIfcRead(path, input.name, headlessBytes));
        else parsed = await parseOpenedFile(input, undefined, readOptions);
        if (!fileToolDeps.mainRouteUnlessForeign && !isMultiDocumentImport(parsed) && parsed.ifcxRead && parsed.ifcxReferences) {
          await findIfcxModel(parsed.ifcxReferences, { kind: 'path', path }, [],
            async candidate => await fs.confine?.(candidate) ? null : fs.readFile(candidate), fs);
        }
      } catch (e) {
        return toolError(ctx, 'VALIDATION', `'${path}' could not be read as a schedule: ${errorText(e)}`);
      }

      const format = formatOf(path, content);
      // Exact het laadpatroon van Bestand → Openen, want het IS dezelfde store-actie
      // (`openAsDocument` → `applyOpenedImport`): pristine tabblad hergebruiken of nieuwe
      // documenten (ook de meervoudige XER-vorm; bewust geen merge), OPSLAGDOEL alleen bij een
      // formaat dat `canBeSaveTarget` draagt, en GEKOPPELD laden (`linkedOpen`). Opslaan schrijft
      // ALTIJD IFC; zou een geïmporteerd .csv-/.xml-/.mpp-/.xer-pad het opslagdoel worden, dan
      // overschrijft de eerstvolgende Ctrl+S van de user zijn eigen bronbestand met IFC-inhoud
      // onder die naam. Omgekeerd: krijgt een .ifc het bronpad als opslagdoel, dan moet hij ook
      // alles laden wat erin stond — zonder `linkedOpen` zou Ctrl+S de bibliotheekkoppeling +
      // herkomststempels uit het bronbestand wissen (`tests/mcp/cases-import-bibliotheek.ts`).
      // `formatOf` blijft puur het AI-facing label
      // (`format`, voor de respons en de notices).
      // Lezen en parsen kunnen seconden duren: controleer pauze/alleen-lezen/dialoog opnieuw vlak
      // vóór het openen, anders opent de AI alsnog een document nadat de gebruiker hem stopte.
      const ref: FileRef = { kind: 'path', path };
      const oneTab = (appForeignContentRoute(ctx) || readsOwnIfcx(parsed)) && readFormatForFile(path).canBeSaveTarget;
      if (oneTab) await hashedForTabs(() => ctx.app.store.getState(), ref, null, parsed);
      const lateBlocked = postAwaitGuards(ctx);
      if (lateBlocked) return lateBlocked;
      const tab = oneTab
        ? openTabFor(ctx.app.store.getState(), ref, null, readVersionOf(ref, parsed)) : null;
      if (tab !== null) switchToOpenDocument(ctx.app.store.getState(), tab);
      const opened = tab !== null ? null : ctx.app.store.getState().openAsDocument(parsed, { name: path, ref });
      const mark = opened && unkept ? unkept(ctx.app.store.getState()) : null;
      if (mark) ctx.app.store.setState((s) => { s.foreignSourceMark = mark; });
      // Drift-anker naar het RESULTERENDE document — anders zou de eerstvolgende
      // mutatie op het importdocument als drift falen en zet de import zichzelf klem.
      bindExpectedDoc(ctx);

      const after = ctx.app.store.getState();
      const payloadById = new Map(after.getOpenDocumentPayloads().map(document => [
        document.id,
        document.payload,
      ]));
      // B5: het meldingenkanaal van de app bereikt een MCP-client niet. Dezelfde telling en grootste
      // verschuiving als `notifications.minuteModelConverted`, per document in de inventaris.
      const conversionById = new Map((opened?.minuteModelConversions ?? []).map(c => [c.documentId, c]));
      const documents = (opened?.documentIds ?? (tab ? [tab.id] : [])).map(documentId => {
        const payload = payloadById.get(documentId);
        if (!payload) throw new Error(`Opened document '${documentId}' is missing after the import`);
        const conversion = conversionById.get(documentId);
        return {
          documentId,
          projectId: payload.project.id,
          projectName: payload.project.name,
          tasks: payload.tasks.length,
          sequences: payload.sequences.length,
          resources: payload.resources.length,
          filePath: payload.filePath,
          ...(conversion ? { minuteModelConversion: {
            shiftedTasks: conversion.shifted.length,
            maxShiftWorkdays: conversion.maxWorkdays,
          } } : {}),
        };
      });
      const notices: string[] = [];
      if (tab !== null) {
        notices.push(tab.changedOnDisk
          ? 'This file was already open in a tab, so nothing new was opened: the app switched to that tab ' +
            `(document '${tab.id}'). The file is now a different version than that tab has; the tab keeps its own ` +
            'content, including unsaved changes, and the new version was not loaded. The app shows the user a strip above that ' +
            'tab that says to close the tab and open the file again to see the new version. Tell the user.'
          : 'This file was already open in a tab with this same version, so nothing new was opened: the app switched ' +
            `to that tab (document '${tab.id}'). That tab keeps its own content, including unsaved changes.`);
      }
      for (const document of documents) {
        if (!document.minuteModelConversion) continue;
        const { shiftedTasks, maxShiftWorkdays } = document.minuteModelConversion;
        notices.push(
          `${documents.length > 1 ? `Document '${document.documentId}': the` : 'The'} dates in this file ` +
          'were not calculated in minutes (for example an IFC from an older Open Planner Studio), so opening ' +
          `recalculated it: ${shiftedTasks} task${shiftedTasks === 1 ? ' has' : 's have'} a different start ` +
          `or finish; the largest shift is ${maxShiftWorkdays} workdays. Saving or exporting now writes the ` +
          'new dates; planner_undo restores the recorded dates (Dates as recorded). Tell the user.',
        );
      }
      if (opened) {
        if (fs.warnsLargeForeignSource && opensLargeForeignSource(parsed)) {
          notices.push(`This file is larger than ${IFC_FOREIGN_OPEN_WARN_MIB} MB. Saving can fail because memory runs out. ` +
            'Recent changes can then be lost. Tell the user.');
        }
        if (format === 'CSV') {
          notices.push('CSV contains no calendar (the document now runs on the DEFAULT calendar — dates may differ) and no resources/assignments.');
        } else if (format === 'P6-XML') {
          notices.push('P6 XML: Nonlabor resources were imported as EQUIPMENT.');
        } else if (format === 'MPP14') {
          notices.push('MPP import is read-only (best effort; baselines and custom fields are not included). Saving writes IFC; export to MS Project = MSPDI XML.');
        } else if (format === 'XER') {
          notices.push(
            `XER import is read-only; this step imports ${documents.length} non-empty P6 project` +
            `${documents.length === 1 ? '' : 's'} as ${documents.length} document` +
            `${documents.length === 1 ? '' : 's'}. Saving writes IFC.`,
          );
        }
        const unreadableJson = (isMultiDocumentImport(parsed) ? parsed.results : [parsed]).flatMap(r => r.ifcUnreadableJson ?? []).map(entry => entry.label);
        if (unreadableJson.length > 0) {
          const one = unreadableJson.length === 1;
          notices.push(`${unreadableJson.length} stored OPS value${one ? '' : 's'} in this IFC file could not be read: ` +
            `${unreadableJson.join('; ')}. The schedule does not use ${one ? 'it' : 'them'}; saving keeps ${one ? 'it' : 'them'} unchanged ` +
            'in the file until the value is set again. The file probably comes from Open Planner Studio 0.1, which did not yet write ' +
            'text as standard STEP. Tell the user.');
        }
        const readings = (isMultiDocumentImport(parsed) ? parsed.results : [parsed]).flatMap(r => r.ifcTextReadings ?? []);
        if (readings.length > 0) {
          notices.push(`${readings.length} text${readings.length === 1 ? '' : 's'} in this IFC file read${readings.length === 1 ? 's' : ''} differently ` +
            'than in Open Planner Studio 0.1. The file comes from OPS 0.1 and was also written by another program, so ' +
            `${readings.length === 1 ? 'it is' : 'they are'} read as standard STEP: ` +
            readings.map(r => `${r.record}, field ${r.field}: ${r.boundary ? 'standard STEP does not end this text at its closing quote, so it is read with the OPS 0.1 boundary as' : 'read as'} "${r.standard}"; OPS 0.1 read "${r.literal}"`).join('; ') +
            '. Tell the user and ask them to check these texts.');
        }
        const repairs = (isMultiDocumentImport(parsed) ? parsed.results : [parsed]).flatMap(r => r.ifcWorkingExceptionRepairs ?? []);
        const repaired = repairs.flatMap(({ calendar, exceptions }) => exceptions.map(name => `${name} (${calendar})`));
        const emptied = repairs.filter(({ exceptions }) => exceptions.length === 0).map(({ calendar }) => calendar);
        if (repaired.length > 0) {
          notices.push(`${repaired.length} calendar exception${repaired.length === 1 ? '' : 's'} in this IFC file read${repaired.length === 1 ? 's' : ''} as working: ` +
            `${repaired.join('; ')}. Another program, such as IfcOpenShell, renumbered the file, so the references to the working exceptions ` +
            'no longer pointed to those exceptions; an exception that the file gives working hours, its own or the normal ones, therefore counts as working. ' +
            'Saving after a change to the schedule writes the references again. Tell the user.');
        }
        if (emptied.length > 0) {
          notices.push(`In ${emptied.length} calendar${emptied.length === 1 ? '' : 's'} in this IFC file no exception reads as a working day any more: ` +
            `${emptied.join('; ')}. Another program, such as IfcOpenShell, renumbered the file, so the references to the working exceptions ` +
            'no longer pointed to exceptions with working hours, and they do not count. Saving after a change to the schedule drops them. Tell the user.');
        }
        if (format !== 'IFC') {
          notices.push('The document has NO save target yet: saving writes IFC, so the source file is not overwritten — the user chooses a path when saving.');
        }
      }
      return {
        ok: true,
        envelope: buildEnvelope(ctx),
        data: {
          documentId: after.activeDocumentId,
          documentsOpened: opened ? documents.length : 0,
          documents,
          path,
          format: !isMultiDocumentImport(parsed) && (parsed.ifcxRead || parsed.ifcxModel) ? 'IFCX' : format,
          reusedActiveTab: opened?.reusedActiveTab ?? false,
          ...(tab !== null ? { alreadyOpen: true, ...(tab.changedOnDisk ? { changedOnDisk: true } : {}) } : {}),
          /** Opslagdoel van het document: het bronpad bij IFC, anders null (zie hierboven). */
          filePath: after.filePath,
          tasks: after.tasks.length,
          sequences: after.sequences.length,
          resources: after.resources.length,
          // Eerlijk over wat dit formaat NIET meebrengt — de AI hoort dit door te geven.
          notice: notices.length > 0 ? notices.join(' ') : undefined,
        },
      };
    },
  },
];
