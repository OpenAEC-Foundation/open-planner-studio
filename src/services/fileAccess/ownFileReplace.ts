/**
 * #804, knownbug 1131 stap 5 (deel a): het eigen bestand van een document met een gebouwmodel op de desktop vervangen,
 * zonder dat ooit een versie verloren gaat die de app niet zelf gecontroleerd heeft (ontwerp §4.10, "Bestand buiten
 * de app vervangen", stappen 1 tot en met 5; stap 0 en 6 zijn het herstelrecord (`replaceRecords.ts`), het
 * herstelmanifest en de broncommit, `state/ownFileReplace.ts`).
 *
 * 1. De hele uitvoer in één `createNew`-aanroep naar `save-<id>.ops-save.tmp` in dezelfde map (geen directe aanmaak
 *    als terugval: dit is geen nieuwe naam).
 * 2. Het doel opnieuw vergelijken met de bron in het geheugen (`sourceTargetContent`, in stukken van 1 MiB). Daarna
 *    de laatste controle van de aanroeper (`refuseBeforePlace`, knownbug 1896): hoort de opslag nog bij de inhoud van
 *    het document? Zo niet, dan stopt de vervanging hier, met het doel ongemoeid.
 * 3. Het doel met `place_file_exclusive` naar `save-<id>.ops-vorige-<id>` in dezelfde map (kort en los van de doelnaam,
 *    zoals het tijdelijke bestand).
 * 4. Het tijdelijke bestand met `place_file_exclusive` naar het doel.
 * 5. `.ops-vorige` opnieuw vergelijken met de bron. Gelijk: verwijderen. Anders schreef een ander programma via een al
 *    open handle in het oude bestand: exclusief naar `<naam> (versie van ander programma <datum tijd>).ifc`.
 *
 * Geen stap vervangt een bestaand bestand; er is geen directe terugval (§4.10: buiten de scope, bij een gelinkt doel of
 * als een stap faalt, schrijft de app niet en biedt hij Opslaan als aan). Garantie: elke versie die op het doelpad
 * stond, staat daarna nog als bestand (op het doel, als `.ops-vorige` of onder de naam "versie van ander programma"),
 * of de vervanging stopt. Grens: een programma dat via een al open handle schrijft tussen de controle van stap 5 en het
 * verwijderen (daartussen sluit de app alleen nog de leeshandle), en de grens van het commando zelf (knownbugs
 * 1795 en 1799).
 */
import { createOwnTemp, isForbiddenPathError, OwnFileWriteError, tauriUserFileFs, userFileDir, userFileTempPath } from './atomicWrite';
import { errorText } from '@/utils/errors';
import { missingTarget } from './fileIdentity';
import type { RefuseBeforePlace } from './index';
import { sourceTargetContentOfPathTauri } from './tauriBackend';
import { placeFileExclusive, placeFileExclusiveWith, type PlaceFileOutcome } from './placeFileExclusive';
import type { SourceTargetContent } from './sourceTargetContent';
import type { ReplaceRecord } from './replaceRecords';

/** De bestandsbewerkingen van de vervanging; injecteerbaar voor de proeven (`tests/planning/nodeFileIpc.ts`). */
export interface OwnFileReplaceFs {
  lstat(path: string): Promise<{ isSymlink: boolean; nlink: number | null; mode: number | null }>;
  /** Zie `UserFileFs.createNew`: alleen een `OwnFileWriteError` geeft eigendom van een onvolledig bestand. */
  createNew(path: string, data: Uint8Array, mode?: number): Promise<void>;
  createNewParts?(path: string, parts: readonly [Uint8Array, Uint8Array], mode?: number): Promise<void>;
  remove(path: string): Promise<void>;
  place(from: string, to: string): Promise<PlaceFileOutcome>;
  /** Staat op `path` precies `expected`? (`sourceTargetContent`) */
  content(path: string, expected: Uint8Array): Promise<SourceTargetContent>;
}

/** De vorige versie van het doel tijdens een vervanging: `save-<id>.ops-vorige-<id>`, naast het doel en naast het
 *  tijdelijke bestand `save-<id>.ops-save.tmp`. Kort en los van de doelnaam (fixronde 3 van #1071): achter een geldige
 *  naam van 240 bytes paste `<naam>.ops-vorige-<id>` niet meer. Binnen de regel van `place_file.rs` (`is_helper_name`:
 *  een niet-lege naam, dan `.ops-vorige-<id>`). */
export function previousVersionPath(path: string, id: string): string {
  return `${userFileDir(path)}save-${id}.ops-vorige-${id}`;
}

/** De vorige versie van `record` op schijf: in een record van vóór fixronde 3 van #1071 (`legacyPreviousName`, record
 *  versie 1) heette ze nog `<naam>.ops-vorige-<id>`. Alleen het herstel leest die vorm; geen vervanging maakt haar nog. */
export function recordPreviousPath(record: Pick<ReplaceRecord, 'path' | 'id' | 'legacyPreviousName'>): string {
  return record.legacyPreviousName ? `${record.path}.ops-vorige-${record.id}` : previousVersionPath(record.path, record.id);
}

/** De twee kopieën van §4.10, "Namen van de kopieën": de versie van een ander programma en de eigen planning die na
 *  een crash niet op het doel kwam. */
export type ReplaceCopyKind = 'other-program' | 'unsaved-schedule';
/** Het deel tussen haakjes, in de taal van de app (`i18n/replaceCopyName.ts`). */
export type ReplaceCopyLabel = (kind: ReplaceCopyKind) => string;

/** De langste bestandsnaam die elk ondersteund bestandssysteem aanneemt: 255 bytes in UTF-8 (ext4, APFS), en daarmee
 *  ook binnen 255 UTF-16-tekens (NTFS). */
const MAX_NAME_BYTES = 255;

/** `<map>/<naam> (<label>).<ext>`, in dezelfde map als het doel. Past dat niet in `MAX_NAME_BYTES`, dan wordt `<naam>`
 *  ingekort (op een hele code point), zodat ook naast een doel met een lange naam een kopie kan ontstaan. */
export function replaceCopyPath(path: string, label: string): string {
  const dir = userFileDir(path), base = path.slice(dir.length), dot = base.lastIndexOf('.');
  const stem = dot > 0 ? base.slice(0, dot) : base, ext = dot > 0 ? base.slice(dot) : '';
  const bytes = (text: string) => new TextEncoder().encode(text).length;
  const points = Array.from(stem);
  while (points.length > 0 && bytes(`${points.join('')} (${label})${ext}`) > MAX_NAME_BYTES) points.pop();
  return `${dir}${points.join('')} (${label})${ext}`;
}

const placedOk = (outcome: PlaceFileOutcome) => outcome.code === 'placed' || outcome.code === 'dir-not-synced';

/** Alleen target-exists garandeert dat beide namen onaangeroerd zijn. Andere uitkomsten
 * (vooral source-changed of io op een netwerkvolume) nooit opnieuw proberen. */
export async function placeUniqueReplaceCopy(
  fs: { place(from: string, to: string): Promise<PlaceFileOutcome> },
  from: string,
  path: string,
  label: string,
): Promise<string | null> {
  // Begrens ook bij een map vol bestaande namen; hulpbestand blijft bij falen staan.
  for (let n = 1; n <= 100; n++) {
    const copy = replaceCopyPath(path, n === 1 ? label : `${label} ${n}`);
    const outcome = await fs.place(from, copy);
    if (placedOk(outcome)) return copy;
    if (outcome.code !== 'target-exists') return null;
  }
  return null;
}

const describePlace = (outcome: PlaceFileOutcome) =>
  `place_file_exclusive: ${outcome.code}${outcome.code === 'refused' ? ` (${outcome.reason})` : ''}`
  + ('message' in outcome ? `: ${outcome.message}` : '');

/** Elke uitkomst van de vervanging. Alleen `replaced` zet de nieuwe versie op het doel. */
export type OwnFileReplaceOutcome =
  /** Het doel heeft de nieuwe versie. `otherVersion`: waar de versie van een ander programma nu staat (stap 5);
   *  `leftOver`: een `.ops-vorige` die niet weg of opzij kon (onleesbaar, of verwijderen of verplaatsen mislukte). */
  | { code: 'replaced'; otherVersion: string | null; leftOver: string | null }
  /** Stap 2: op het doel staat niet meer de bron. Niets veranderd, het eigen tijdelijke bestand is weg. */
  | { code: 'target-changed'; content: Exclude<SourceTargetContent, 'same'> }
  /** Vervangen kan hier niet veilig (gelinkt doel, buiten de scope, het bestandssysteem kent de exclusieve stap niet,
   *  of het commando weigert): het doel staat er zoals het stond. Alleen Opslaan als. `nothingWritten` (knownbug 1902):
   *  stap 1 mocht het tijdelijke bestand niet aanmaken (`forbidden path`, buiten de scope); er staat geen hulpbestand
   *  van deze operatie, dus het herstelrecord mag meteen weg. */
  | { code: 'save-as-only'; why: string; nothingWritten?: true }
  /** De laatste controle van de aanroeper (`refuseBeforePlace`) weigerde na stap 2: niets verplaatst, het eigen
   *  tijdelijke bestand is weg (of blijft achter als verwijderen mislukte). De controle meldde zelf waarom. */
  | { code: 'stopped' }
  /** Niet vervangen; het doel staat er zoals het stond (stap 1, stap 3, of stap 4 na het terugzetten). */
  | { code: 'failed'; detail: string }
  /** `source-changed` in stap 3 of 4: de stand op schijf is onbekend. Niets teruggezet, niets opgeruimd. */
  | { code: 'unknown' }
  /** Stap 4: er stond weer een bestand op het doel. Alle drie de bestanden blijven staan. */
  | { code: 'target-taken'; target: string; temp: string; previous: string }
  /** Stap 4 faalde om een andere reden en ook het terugzetten van de vorige versie lukte niet: die staat in `previous`. */
  | { code: 'previous-stranded'; previous: string; detail: string }
  | { code: 'planning-changed' }
  | { code: 'replace-withdrawn' };

interface OwnFileReplaceInput {
  /** Het doel: het eigen bestand van het document. */
  path: string;
  /** Het id van de hulpnamen, gelijk aan dat van het herstelrecord. */
  id: string;
  /** De voorbereide uitvoer (`PreparedIfcWrite.bytes`); de aanroeper wijzigt die niet tot de vervanging klaar is. */
  bytes: Uint8Array;
  parts?: readonly [Uint8Array, Uint8Array];
  /** Wat er op het doel hoort te staan: de bron in het geheugen (`ifcSource.bytes`), of bij Opslaan als over een
   *  bestaande naam wat de bestandskiezer op dat doel vond (`pickSaveTarget`). */
  source: Uint8Array;
  /** De modus van het oude bestand voor het nieuwe (Unix); de umask kan haar beperken. */
  mode?: number;
  label: ReplaceCopyLabel;
  /** Knownbug 1896: vlak vóór stap 3, het opzijzetten van het doel. `true` = stoppen (uitkomst `stopped`). */
  refuseBeforePlace: RefuseBeforePlace;
  planningChanged?: () => boolean;
  replaceAllowed?: () => boolean;
}

/** Is het doel een link (symbolisch, of een harde link met meer namen)? Dan vervangt de app niet (§4.10). Een doel dat
 *  niet te bekijken is, komt in stap 2 als weg of onleesbaar terug. Dit is alleen een snelle weigering: plugin-fs 2.7.1
 *  geeft op Windows `nlink: null`. De garantie komt van `place_file_exclusive`, dat in stap 3 een bron met meer dan één
 *  naam weigert (`refused`/`hard-linked`, #996) en dan geeft de vervanging `save-as-only`. */
export async function linkedOwnFile(fs: Pick<OwnFileReplaceFs, 'lstat'>, path: string): Promise<{ linked: boolean; mode?: number }> {
  try {
    const info = await fs.lstat(path);
    return { linked: info.isSymlink || (info.nlink ?? 1) > 1, ...(info.mode != null ? { mode: info.mode & 0o777 } : {}) };
  } catch {
    return { linked: false };
  }
}

/** Stap 1 tot en met 5 van §4.10. Gooit alleen bij een onverwachte fout van een bestandsbewerking; dan ruimt de
 *  functie niets op. */
export async function replaceOwnFileBytes(fs: OwnFileReplaceFs, input: OwnFileReplaceInput): Promise<OwnFileReplaceOutcome> {
  const { path, id, source } = input;
  const temp = userFileTempPath(path, id), previous = previousVersionPath(path, id);
  const removeOwnTemp = async () => {
    try { await fs.remove(temp); } catch { /* blijft achter; het herstelrecord blijft dan ook, herstel handelt het af */ }
  };

  // Stap 1. Geen terugval naar een directe aanmaak: dit is geen nieuwe naam.
  const created = input.parts && fs.createNewParts
    ? await createOwnTemp({ createNew: fs.createNewParts, remove: fs.remove }, temp, input.parts, input.mode)
    : await createOwnTemp(fs, temp, input.bytes, input.mode);
  if (created.failed === 'forbidden') return { code: 'save-as-only', why: 'forbidden path', nothingWritten: true };
  if (created.failed) return { code: 'failed', detail: errorText(created.cause) };

  // Stap 2.
  const content = await fs.content(path, source);
  if (content !== 'same') {
    await removeOwnTemp();
    return { code: 'target-changed', content };
  }
  if (input.refuseBeforePlace()) {
    await removeOwnTemp();
    return { code: 'stopped' };
  }

  // Stap 3. Alleen `source-changed` laat het tijdelijke bestand staan: de stand op schijf is onbekend.
  const aside = await fs.place(path, previous);
  if (!placedOk(aside)) {
    if (aside.code === 'source-changed') return { code: 'unknown' };
    await removeOwnTemp();
    if (aside.code === 'unsupported' || aside.code === 'refused') return { code: 'save-as-only', why: describePlace(aside) };
    return { code: 'failed', detail: describePlace(aside) };
  }

  const putBack = async (outcome: OwnFileReplaceOutcome, cause?: PlaceFileOutcome): Promise<OwnFileReplaceOutcome> => {
    const back = await fs.place(previous, path);
    if (back.code === 'source-changed') return { code: 'unknown' };
    await removeOwnTemp();
    if (!placedOk(back)) return { code: 'previous-stranded', previous, detail: [...(cause ? [cause] : []), back].map(describePlace).join('; ') };
    return outcome;
  };
  if (input.planningChanged?.()) return putBack({ code: 'planning-changed' });
  if (input.replaceAllowed?.() === false) return putBack({ code: 'replace-withdrawn' });

  // Stap 4.
  const placed = await fs.place(temp, path);
  if (!placedOk(placed)) {
    if (placed.code === 'source-changed') return { code: 'unknown' };
    if (placed.code === 'target-exists') return { code: 'target-taken', target: path, temp, previous };
    // Een andere reden: de vorige versie exclusief terug op het doel.
    return putBack({ code: 'failed', detail: describePlace(placed) }, placed);
  }

  // Stap 5. Een aangetroffen symlink niet volgen of verwijderen. Dit is geen atomaire
  // check: een wissel ná lstat blijft mogelijk (knownbug 1832).
  try {
    if ((await fs.lstat(previous)).isSymlink) return { code: 'replaced', otherVersion: null, leftOver: previous };
  } catch (error) {
    if (missingTarget(error)) return { code: 'replaced', otherVersion: null, leftOver: null };
    return { code: 'replaced', otherVersion: null, leftOver: previous };
  }
  const before = await fs.content(previous, source);
  if (before === 'missing') return { code: 'replaced', otherVersion: null, leftOver: null };
  if (before === 'same') {
    try {
      await fs.remove(previous);
      return { code: 'replaced', otherVersion: null, leftOver: null };
    } catch {
      return { code: 'replaced', otherVersion: null, leftOver: previous };
    }
  }
  if (before === 'changed') {
    const copy = await placeUniqueReplaceCopy(fs, previous, path, input.label('other-program'));
    if (copy) return { code: 'replaced', otherVersion: copy, leftOver: null };
  }
  return { code: 'replaced', otherVersion: null, leftOver: previous };
}

// ── Restbestanden na een crash (§4.10) ──────────────────────────────────────────────────────────────────────────

/** Staan beide hulpnamen van de vervanging met dit id aantoonbaar niet meer op schijf? Alleen dan mag het herstelrecord
 *  weg. De naam zelf telt (`lstat`, geen link volgen): een link naar een verdwenen bestand staat er nog. Elke andere
 *  fout dan "bestaat niet" telt als aanwezig. */
export async function replaceHelpersGone(fs: Pick<OwnFileReplaceFs, 'lstat'>, path: string, id: string): Promise<boolean> {
  for (const helper of [userFileTempPath(path, id), previousVersionPath(path, id)]) {
    try {
      await fs.lstat(helper);
      return false;
    } catch (error) {
      if (!missingTarget(error)) return false;
    }
  }
  return true;
}

export interface ReplaceRemnantsFs {
  /** De inhoud van een gewoon bestand; `null` als er niets staat. Een link of een leesfout gooit. */
  read(path: string): Promise<Uint8Array | null>;
  remove(path: string): Promise<void>;
  place(from: string, to: string): Promise<PlaceFileOutcome>;
}

/** Wat het afhandelen deed; alleen dat wat de planner moet weten. */
export type RemnantEvent =
  /** Het tijdelijke bestand met de volledige nieuwe planning, die niet op het doel kwam, nu onder deze naam. */
  | { kind: 'unsaved-schedule'; target: string; copy: string }
  /** Een bestand onder een hulpnaam dat niet aantoonbaar van deze operatie is, of nog niet weg of opzij kon: het
   *  blijft staan, en het herstelrecord ook. */
  | { kind: 'left-over'; target: string; path: string };

/** `forbidden`: plugin-fs weigert het pad nu (buiten de scope). */
type Seen = string | 'missing' | 'unreadable' | 'forbidden';

/**
 * De restbestanden van één onderbroken vervanging afhandelen. Alleen `save-<id>.ops-save.tmp` en de vorige versie
 * (`save-<id>.ops-vorige-<id>`, in een record van een oudere versie `<naam>.ops-vorige-<id>`: `recordPreviousPath`)
 * met het id uit het record; een bestand met een ander id raakt dit niet aan. De naam bewijst
 * niets: eigendom volgt uit de inhoud (sha256) en de stand van het doel.
 * - `.ops-vorige` met `vorigeSha256` en het doel weg: de versie die stap 3 opzijzette, terwijl stap 4 niet op het doel
 *   kwam. Exclusief terug op het doel.
 * - `.ops-vorige` met `vorigeSha256` en een doel dat bestaat, met welke inhoud ook: blijft staan, met een melding. Ook
 *   de nieuwe uitvoer op het doel bewijst niet dat stap 4 slaagde (een ander kan dezelfde bytes daar gezet hebben, of
 *   de plaatsing gaf een fout terwijl de hernoeming gebeurde, knownbug 1795). Alleen stap 5 van een lopende operatie,
 *   na een bevestigde plaatsing, wist de gecontroleerde vorige versie.
 * - Het tijdelijke bestand met `pendingSha256` en het doel ook: een dubbel van wat op het doel staat. Weg.
 * - Het tijdelijke bestand met `pendingSha256` en het doel niet: de eigen nieuwe planning, die niet op het doel kwam
 *   (de herstelsnapshot kan tot 10 s achterlopen). Exclusief naar "niet opgeslagen planning"; niets gewist.
 * - Al het andere (een andere inhoud, onleesbaar, of een stap die faalde) blijft staan en wordt gemeld (`left-over`).
 * - Weigert plugin-fs het doel of een hulpnaam (`forbidden`), dan doet deze ronde niets: geen stap, geen melding, en
 *   het record blijft voor een latere start met toegang (uitgesteld herstel, review van #1027). Een weigering bewijst
 *   niet dat er niets staat: plugin-fs toetst het pad waar het nu werkelijk naartoe wijst (een verplaatste map achter
 *   een link valt erbuiten), een map die Afhankelijke projecten vrijgaf kan na een herstart ontbreken, en
 *   `persisted-scope` start bij een onleesbaar scopebestand zonder de bewaarde rechten. De melding "bleef staan" komt
 *   alleen voor een bestand dat de app zag staan. Een vervanging die aantoonbaar niets schreef, wist haar record al
 *   zelf (`nothingWritten`, `replaceOwnPathWithRecovery`).
 * `resolved`: er staat geen hulpbestand van de operatie meer; het record mag weg.
 */
export async function settleReplaceRemnants(
  fs: ReplaceRemnantsFs, record: ReplaceRecord, label: ReplaceCopyLabel, sha256: (bytes: Uint8Array) => Promise<string>,
): Promise<{ events: RemnantEvent[]; resolved: boolean }> {
  const { path, id, vorigeSha256, pendingSha256 } = record;
  const temp = userFileTempPath(path, id), previous = recordPreviousPath(record);
  const events: RemnantEvent[] = [];
  const see = async (file: string): Promise<Seen> => {
    try {
      const data = await fs.read(file);
      return data === null ? 'missing' : await sha256(data);
    } catch (error) {
      return isForbiddenPathError(error) ? 'forbidden' : 'unreadable';
    }
  };
  const leave = (file: string) => { events.push({ kind: 'left-over', target: path, path: file }); };
  const removeOrLeave = async (file: string) => {
    try { await fs.remove(file); } catch { leave(file); }
  };

  // Eerst alles zien, dan pas handelen: een weigering op een van de drie namen stelt de hele afhandeling uit.
  let target = await see(path);
  const before = await see(previous);
  const written = await see(temp);
  if ([target, before, written].includes('forbidden')) return { events: [], resolved: false };
  if (before === vorigeSha256 && target === 'missing') {
    if (placedOk(await fs.place(previous, path))) target = before;
    else leave(previous);
  } else if (before !== 'missing') leave(previous);

  if (written === pendingSha256 && target === pendingSha256) {
    await removeOrLeave(temp);
  } else if (written === pendingSha256) {
    const copy = await placeUniqueReplaceCopy(fs, temp, path, label('unsaved-schedule'));
    if (copy) events.push({ kind: 'unsaved-schedule', target: path, copy });
    else leave(temp);
  } else if (written !== 'missing') leave(temp);
  return { events, resolved: !events.some(event => event.kind === 'left-over') };
}

// ── Tauri ───────────────────────────────────────────────────────────────────────────────────────────────────────

/** De vervanging op plugin-fs en `place_file_exclusive`; bytes als rauwe body (zie `atomicWrite.ts`). */
export async function tauriOwnFileReplaceFs(): Promise<OwnFileReplaceFs> {
  const fs = await import('@tauri-apps/plugin-fs');
  const { invoke } = await import('@tauri-apps/api/core');
  const { lstat, createNew, remove } = tauriUserFileFs<Uint8Array>(fs, (p, b, o) => fs.writeFile(p, b, o));
  const createNewParts: NonNullable<OwnFileReplaceFs['createNewParts']> = async (path, [prefix, tail], mode) => {
    await createNew(path, prefix, mode);
    const staged = await fs.lstat(path);
    if (!staged.isFile || staged.isSymlink || (staged.nlink ?? 1) !== 1 || staged.size !== prefix.length) {
      throw new Error('Het tijdelijke bestand is tijdens het klaarzetten gewijzigd.');
    }
    const stillStage = async (size?: number) => {
      const current = await fs.lstat(path).catch(() => undefined);
      return !!current && current.isFile && !current.isSymlink && (current.nlink ?? 1) === 1
        && (size === undefined || current.size === size) && staged.dev === current.dev && staged.ino === current.ino;
    };
    try { await fs.writeFile(path, tail, { create: false, append: true }); }
    catch (error) {
      if (staged.ino !== null && await stillStage()) throw new OwnFileWriteError(error);
      throw error;
    }
    if (!await stillStage(prefix.length + tail.length)) throw new Error('Het tijdelijke bestand is tijdens het schrijven gewijzigd.');
  };
  return { lstat, createNew, createNewParts, remove,
    place: (from, to) => placeFileExclusiveWith(invoke, from, to), content: sourceTargetContentOfPathTauri };
}

/** Het opruimen op plugin-fs: een ontbrekend bestand is `null`, een link wordt niet gelezen. */
export async function tauriReplaceRemnantsFs(): Promise<ReplaceRemnantsFs> {
  const fs = await import('@tauri-apps/plugin-fs');
  return {
    read: async p => {
      let info;
      try { info = await fs.lstat(p); } catch (error) { if (missingTarget(error)) return null; throw error; }
      if (!info.isFile) throw new Error(`Geen gewoon bestand: ${p}`);
      return fs.readFile(p);
    },
    remove: p => fs.remove(p),
    place: placeFileExclusive,
  };
}
