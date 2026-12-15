import type { BuiltInProfileId, Project } from '@/types/project';
import type { WorkCalendar } from '@/types/calendar';
import type { Task } from '@/types/task';
import type { Sequence } from '@/types/sequence';
import type { Resource, ResourceAssignment } from '@/types/resource';
import type { ActivityCodeType, CustomFieldDef } from '@/types/structure';
import type { CustomTaskType } from '@/types/taskType';
import type { Baseline, ComparedBaselineIds } from '@/types/baseline';
import type { CompanyPool } from '@/types/library';
import type { RecordedFieldKey } from '@/services/ifc/ifcTaskSlots';
import type { RecordedSourceFormat, RecordedTime } from '@/engine/scheduler/recordedDates';
import type { XerResourceCatalog } from './xer/xerResources';
import type { XerResourceIssue, XerTaskResourceSource } from './xer/xerResourceTypes';
import type { XerMetadataCatalog } from './xer/xerMetadataTypes';
import type { XerSourceArchive } from './xerSourceArchive';
import type { ForeignSourceRecord } from './ifc/foreign/foreignSourceMark';
import type { IfcSource } from './ifc/foreign/ifcSource';

export type IfcSourceSettlement =
  | { readonly kind: 'ready'; readonly source: IfcSource | null }
  | { readonly kind: 'refused'; readonly error: unknown }
  | { readonly kind: 'reread'; readonly result: ImportResult; readonly error: unknown };

export interface PendingIfcSource {
  readonly bytes: Uint8Array;
  settle(): Promise<IfcSourceSettlement>;
  release(): void;
}

type XerSourceEncoding = 'utf-8' | 'utf-16le' | 'utf-16be' | 'windows-1252' | 'windows-1251' | 'windows-1253' | 'windows-1256';

export interface CarriedOpsJson {
  readonly owners: readonly string[];
  readonly pset: string;
  readonly name: string;
  readonly args: readonly string[];
  readonly followedBy: readonly string[];
  readonly companionKeys?: readonly string[];
  readonly regenerated?: readonly (string | null)[];
  readonly superseded?: true;
}

export interface UnreadableOpsJson {
  readonly label: string;
  readonly ids: readonly string[];
  readonly values: readonly CarriedOpsJson[];
}

export interface IfcTextReading {
  readonly record: string;
  readonly field: number;
  readonly standard: string;
  readonly literal: string;
  readonly boundary?: true;
}

export interface IfcWorkingExceptionRepair {
  readonly calendarId: string;
  readonly calendar: string;
  readonly exceptions: readonly string[];
}

export interface XerTableReportMetadata {
  encoding: XerSourceEncoding;
  endMarkerSeen: boolean;
  issues: Array<{
    code: string;
    line: number;
    table?: string;
    expected?: number;
    actual?: number;
    field?: string;
    currencyCode?: string;
    ignoredRecords?: number;
    ignoredLines?: number;
  }>;
  unknownTables: Array<{ name: string; rows: number }>;
  /** Optioneel: ontbreekt in oudere ingebedde bronarchieven. */
  unknownFields?: Array<{ table: string; name: string; rows: number }>;
}

interface XerCalendarIssueMetadata {
  code: string;
  calendarId: string;
  line: number;
  reason: string;
  resolution: 'RECOVERED' | 'REJECTED' | 'UNLINKED';
}

export interface XerEnumFallback {
  family: 'activityType' | 'durationType' | 'completePctType' | 'status' | 'priority' | 'constraint' | 'relation';
  token: string;
  fallback: string;
  table: 'PROJECT' | 'TASK' | 'TASKPRED';
  field: string;
  line: number;
}

export interface XerScheduleOptionFallback {
  field: string;
  token: string;
  fallback: string;
  line: number;
}

export interface XerScheduleOptionsSourceRow {
  table: 'PROJECT' | 'SCHEDOPTIONS';
  line: number;
  cells: Record<string, string>;
}

export interface XerScheduleOptionsDiagnostic {
  code: 'XER_DUPLICATE_SCHEDOPTIONS_PROJ_ID';
  projectId: string;
  /** Indexen in `XerScheduleOptionsSourceArchive.rows`; zo blijven de raw rijen één bronkopie. */
  rowIndexes: number[];
  lines: number[];
}

/**
 * Bestandsbreed XER-bronarchief (bronbewijs per document). PROJECT- en
 * SCHEDOPTIONS-rijen worden precies eenmaal gekopieerd. Projectmetadata verwijst met indexen naar
 * deze ene bron; verweesde SCHEDOPTIONS-rijen blijven daardoor zichtbaar zonder aan een verkeerd
 * project te worden toegeschreven.
 */
export interface XerScheduleOptionsSourceArchive {
  rows: XerScheduleOptionsSourceRow[];
  unmatchedScheduleOptionsRowIndexes: number[];
  diagnostics: XerScheduleOptionsDiagnostic[];
}

/** Neutraal documentcontract voor het XER-bronbewijs. Dit staat bewust buiten de lazy XER-chunk:
 * algemene document-/recoverycode mag het type kennen zonder de reader statisch te laden. */
export interface XerScheduleOptionsMetadata {
  source: 'schedoptions' | 'xer-defaults';
  retainedSource: {
    sched_use_project_end_date_for_float?: boolean;
  };
  fallbacks: XerScheduleOptionFallback[];
  diagnostics: XerScheduleOptionsDiagnostic[];
  sourceArchive: XerScheduleOptionsSourceArchive;
  /** Projectgebonden view-indexen in het bestandsbrede archief; bevat bij duplicaten alle rijen. */
  sourceRowIndexes: number[];
  /** Compatibele projectview; de rijobjecten zijn referenties naar `sourceArchive.rows`. */
  sourceRows: XerScheduleOptionsSourceRow[];
}

export interface XerExternalRelation {
  id: string;
  localProjectId: string;
  localTaskId: string;
  externalProjectId: string;
  externalTaskId: string;
  direction: 'predecessor' | 'successor';
  type: 'FS' | 'SS' | 'FF' | 'SF';
  lagMinutes: number;
}

export type XerBaselineFallbackReason =
  | 'self-reference'
  | 'cycle'
  | 'all-projects-baselines';

/** Eén gededupliceerde relatie tussen twee werkelijk geopende XER-projectdocumenten. */
export interface XerDocumentExternalLink {
  id: string;
  predecessor: { projectId: string; taskId: string };
  successor: { projectId: string; taskId: string };
  type: 'FS' | 'SS' | 'FF' | 'SF';
  lagMinutes: number;
}

/** Uniform XER-openingsverslag; aanwezig bij zowel één als meerdere PROJECT-rijen. */
export interface XerImportReport {
  projectsSeen: number;
  documentsOpened: number;
  emptyProjectsSkipped: number;
  baselineProjectsExcluded: number;
  baselinesMaterialized: number;
  danglingBaselineReferences: number;
  externalLinksPreserved: number;
  baselineExclusionReverted: boolean;
  baselineFallbackReasons: XerBaselineFallbackReason[];
}

/** TASKRSRC-bronbewijs. De catalogus is één bestandsbreed, immutable object; per document blijft
 * alleen de gefilterde TASKRSRC-view over. */
export interface XerResourceMetadata {
  catalog: XerResourceCatalog;
  assignments: XerTaskResourceSource[];
  issues: XerResourceIssue[];
}

/** Bronbewijs: één readonly catalogus per geopend XER-bestand; projectvelden zijn losse views. */
interface XerMetadataMetadata {
  catalog: XerMetadataCatalog;
}

/** Documentgebonden XER-brondata. Externe relaties zijn nadrukkelijk geen solverrelaties. */
export interface XerImportMetadata {
  /** PROJECT.proj_id dat dit document binnen het gedeelde XER-bronarchief vertegenwoordigt. */
  sourceProjectId?: string;
  defaultCurrencyCode: string;
  tableReport: XerTableReportMetadata;
  calendarIssues: XerCalendarIssueMetadata[];
  enumFallbacks: XerEnumFallback[];
  /** Afleidingsbron, terugvallen en retained/TODO-waarden van precies dit project. */
  scheduleOptions: XerScheduleOptionsMetadata;
  externalRelations: XerExternalRelation[];
  /** Canonieke cross-documentlinks waarbij dit document een eindpunt is; nooit solverinvoer. */
  externalLinks: XerDocumentExternalLink[];
  /** Bestandsbreed verslag, bewust ook documentgebonden zodat het na openen nog te consumeren is. */
  report: XerImportReport;
  /** Retained-data; baseline- en unscoped TASKRSRC-rijen blijven uitsluitend catalogusdata. */
  resources?: XerResourceMetadata;
  /** Retained-data (bronbewijs, geen solverinvoer). */
  metadata?: XerMetadataMetadata;
}

/**
 * Eén gedeelde payload-vorm voor een ingelezen project; alle readers retourneren dit type, zodat de
 * store geen `as`-casts nodig heeft:
 *
 *  - De **kernvelden** levert elk formaat altijd.
 *  - De **optionele velden** levert niet elk formaat: CSV/P6 kennen bv. geen baselines, alleen
 *    IFC kent activity-codes/custom-fields. Ontbrekend ⇒ afwezig (`undefined`), de aanroeper
 *    valt terug op `?? []` / `?? null`.
 *
 * `writeIFC` hergebruikt dit type (zie `WriteIFCInput` in `ifcWriter.ts`) omdat de writer exact
 * dezelfde payload nodig heeft — zo blijft de IFC-round-trip symmetrisch getypeerd.
 */
/**
 * Vertaalde teksten die een aanroeper aan een reader meegeeft. De readers zijn dienstlaag: ze
 * hebben geen `t(...)`, en `@/i18n/config` importeren is daar geen optie — die module raakt bij
 * module-init `document.documentElement`, wat de headless test-/scriptbundels (`tests/planning`,
 * `tests/mcp`, `scripts/verify-examples`) meteen sloopt met `document is not defined`.
 *
 * Zelfde patroon als `PrintOptions.labels` in `services/print/printPreview.ts`: de UI-laag lost de
 * tekst op en geeft 'm door. Elk veld is optioneel; ontbreekt het, dan valt de reader terug op een
 * Engelse default (net als `'Imported Calendar'` in de MSPDI-reader).
 */
export interface ImportLabels {
  ifcxPlanSuffix?: string;
  /**
   * Projectnaam voor een bestand dat GEEN `IFCPROJECT` bevat — het noodgeval-pad voor een kapot of
   * vreemd bestand. Deze naam wordt bewust in de DATA gestempeld (anders zou de weergave terugvallen
   * op "naamloos", wat misleidend is zodra er wél taken uit het bestand komen); de taal van het
   * moment bakt daarmee in de naam, en de gebruiker hernoemt.
   */
  importedProject?: string;
  /**
   * Naam voor de ingebouwde "niet-toegewezen"-resource (MPP-uniqueID 0 — MS Project schrijft die
   * altijd mee, ook in zijn eigen MSPDI-export als "Niet toegekend"). Zelfde DATA-stempel-redenering
   * als `importedProject`. Engelse default `'Unassigned'`; de vertaalde tekst komt uit
   * `i18n/importLabels.ts`.
   */
  unassignedResource?: string;
  /** Uitleg bij tijdelijk geweigerde IFC-bouwmodellen (knownbug 110). */
  ifcBuildingModelUnsupported?: string;
  ifcAmbiguousTextBoundaries?: string;
}

/** Zie `ImportResult.recordedTimesOrigin`. */
export type RecordedTimesOrigin = 'xer' | 'xer-archive' | 'p6xml' | 'mspdi' | 'mpp' | 'csv' | 'ifc' | 'ifc-own';
/** Zie `ImportResult.recordedSourceFormat` en `RecordedDatesState.sourceFormat`. */
export type { RecordedSourceFormat };

export interface ImportResult {
  ifcPlanningRepairs?: readonly import('@/services/ifc/planningRepairs').IfcPlanningRepair[];
  /** Markering van de opgeslagen rekenuitvoer; stuurt alleen de schemaovergang. */
  timeModel?: string;
  /** Tijdelijke leeshint D7, geen kalender- of taakdata in de store. */
  milestonesAtDayEnd?: ReadonlySet<string>;
  // Kernvelden — door elk formaat geleverd.
  project: Project;
  calendar: WorkCalendar;
  tasks: Task[];
  sequences: Sequence[];
  resources: Resource[];
  assignments: ResourceAssignment[];
  // Optionele velden — niet elk formaat levert deze.
  resourceCalendars?: WorkCalendar[];
  activityCodeTypes?: ActivityCodeType[];
  customFieldDefs?: CustomFieldDef[];
  customTaskTypes?: CustomTaskType[];
  baselines?: Baseline[];
  activeBaselineId?: string | null;
  /** Vergelijkingsbaselines naast de actieve (alleen eigen IFC, `OPS_Baselines`). Afwezig ⇒ geen. */
  comparedBaselineIds?: ComparedBaselineIds;
  /** OPTIONEEL — een pool-bestand draagt zijn autoritatieve pool-JSON in het
   *  OPS_Library-pset; een gewoon projectbestand niet. Afwezig ⇒ geen pool-bestand. */
  libraryPool?: CompanyPool;
  /**
   * OPTIONEEL — telling van taken met een aantoonbaar onderbroken, genivelleerde of resource-gedreven
   * (timephased/contouring) planning in het bronbestand. Alleen `readMPP`
   * (`services/mpp/mppReader.ts`) vult dit — de andere lezers laten het weg.
   * Uitsluitend een IMPORT-TIJD-telling voor de eenmalige meldingen bij openen (`fileSlice.ts`,
   * patroon `summaryRelationsDropped`); GEEN persistent taakveld en dus geen documentcontract-
   * impact — een taak die zo gemarkeerd was, verliest die markering bij de eerstvolgende
   * opslaan/heropenen-cyclus, en dat is bewust zo.
   *
   * Drie tellingen, één per categorie uit de meldingstekst: `leveled` (`Task.levelingDelayMinutes`
   * gezet), `split` (`Task.splitGaps` niet-leeg), `timephased` (`Task.timephasedFinishFloor` of
   * `Task.timephasedDurationWalks` gezet). `total` is de VERENIGING van alle drie (een taak met
   * meerdere signalen telt maar één keer) — dat is het getal dat de melding toont. Implementatie:
   * `countScheduleNotes` in `mppReader.ts`.
   */
  sourceScheduleNotes?: { total: number; leveled: number; split: number; timephased: number };

  /** OPTIONEEL — per taak-id welke IfcTaskTime-slots het bestand daadwerkelijk vulde: de zeven
   *  REKENSLOTS (`RECORDED_SLOT_KEYS`) én de twee INVOERSLOTS ScheduleStart/ScheduleFinish
   *  (`RECORDED_INPUT_SLOT_KEYS`) — de laatste twee zijn nodig als terugval-anker wanneer de
   *  rekenslots leeg zijn. Alleen `readIFC` levert dit; CSV/MSPDI/P6/extensie-import
   *  kennen geen IfcTaskTime-slots en laten het weg. Nodig omdat `parseDateFromIFC` een `$`-slot als
   *  "vandaag" inleest — na het parsen is een leeg slot niet meer van een echte datum te
   *  onderscheiden. Een taak-id ZONDER IfcTaskTime krijgt een lege array (niet: ontbrekende sleutel)
   *  — "geen enkel slot gevuld" is een uitspraak, "onbekend" niet. */
  recordedFields?: Record<string, RecordedFieldKey[]>;
  /** Uitsluitend weergave/meetlat, NOOIT solverinvoer. Per taak-id de rekenuitvoer die de BRON zelf
   *  opsloeg: voor XER de zes kolommen `early_start_date`/`early_end_date`/`late_start_date`/
   *  `late_end_date`/`total_float_hr_cnt`/`free_float_hr_cnt` (`xerRecordedTimes.ts`), omgerekend
   *  naar dezelfde `RecordedTime`-vorm als de IFC-route (`src/engine/scheduler/recordedDates.ts`)
   *  gebruikt — dat type wordt hier HERGEBRUIKT, niet gedupliceerd. Gevuld door `readXER` en door
   *  `readIFC` wanneer die het uit een meegereisd XER-bronarchief reconstrueert; nooit gelezen door
   *  `solveProject`, nooit geschreven naar `Task.time` door een lezer. `captureRecordedDates`
   *  gebruikt dit kanaal — indien aanwezig — MET VOORRANG boven `recordedFields` hierboven; de
   *  twee kanalen worden nooit gemengd. */
  recordedTimes?: Record<string, RecordedTime>;
  /** Herkomst van de VASTLEGGING (`recordedTimes`, of voor IFC `recordedFields`) — stuurt het
   *  standaard-aan-beleid voor "datums zoals opgeslagen" (voor elke bron zoals bij XER, plus het
   *  heropen-beleid hieronder).
   *  - VERSE IMPORT — `'xer'`, `'p6xml'`, `'mspdi'`, `'mpp'`, `'csv'` en `'ifc'` (een IFC dat
   *    NIET door deze app is geschreven): standaard AAN zodra er restverschillen zijn.
   *  - HEROPENING — `'xer-archive'` (eigen IFC mét XER-bronarchief) en `'ifc-own'` (eigen IFC
   *    zonder archief): "zoals je het achterliet" (eigenaar, 2026-10-17) — automatisch AAN als het
   *    document sinds de import niet is bewerkt (`importPristine`, hieronder) of IN de modus is
   *    opgeslagen (`recordedSourceFormat`); anders VERGEET de app de opgeslagen datums — een buiten
   *    de modus opgeslagen planning toont bij heropenen niet stilzwijgend de oude brondatums.
   *  - `undefined`: geen herkomst (bv. een extensie-importer).
   *  BEPERKT: alleen een bron met echte
   *  rekenuitvoer krijgt de modus of de melding — zie de ene poort
   *  `recordedDatesSource` (`src/state/documentActivation.ts`). 'csv', `undefined`, een 'ifc' met
   *  alleen ScheduleStart/-Finish en een 'ifc-own' zonder `recordedSourceFormat` vallen erbuiten.
   *  `applyRecordedDatesOnLoad` (`src/state/documentActivation.ts`) is de enige plek die op dit
   *  onderscheid let; `recordedDatesNoticeText.ts` kiest er alleen de WOORDKEUZE op. */
  recordedTimesOrigin?: RecordedTimesOrigin;
  /** "Ongewijzigd sinds import" (heropen-beleid). Alleen
   *  gevuld door `readIFC` uit het `OPS_ImportProvenance`-pset van een EIGEN IFC; `true` betekent
   *  dat het document tussen de oorspronkelijke import en dit opslaan geen enkele bewerking heeft
   *  gehad (opslaan zelf telt niet als bewerking). Afwezig ⇒ `false` voor een heropening (nooit
   *  een gok), en irrelevant voor een verse import (die is per definitie ongewijzigd — zie
   *  `payloadFromImport`). Elke mutator wist de vlag via `markDocumentEdited`. */
  importPristine?: boolean;
  /** `ifcObjectSeed(soort, id)` → GlobalId zoals het in het ingelezen IFC stond. Alleen gevuld door
   *  `readIFC`, voor taken, resources, kalenders, relaties en het project: de writer geeft ze dat
   *  GlobalId terug, zodat externe koppelingen niet breken. Objecten zonder vermelding (nieuw, of uit
   *  een ander formaat) krijgen `ifcGuid128`.
   *  Audit 2026-09-26. */
  ifcGlobalIds?: Readonly<Record<string, string>>;
  /** Per baselinerij zonder levende taak (de rij houdt haar oude id, een "weesrij"): de GlobalId die `readIFC` ervoor
   *  aannam, gesleuteld op die id. Precies de waarde waarmee `extractBaselines` de rij probeerde te koppelen. Alleen de
   *  merge-route leest dit (PR 12e van #804, was knownbug 1702): zo houdt een weesrij bij een merge-opslag de GlobalId
   *  van de bron, zonder tweede afleiding. Bewust geen documentveld: `payloadFromImport` neemt het niet over, en het gaat
   *  dus niet naar het document, undo, herstel of de gewone writer. */
  baselineOrphanGuids?: Readonly<Record<string, string>>;
  baselineRawOrphanTaskGuids?: Readonly<Record<string, unknown>>;
  /** De kalenders die in het geopende IFC `LiteralTimes = .T.` hadden (`OPS_Calendar`, alleen `readIFC`). Knownbug 1026;
   *  het waarom en de afwijking van T17 staan bij `DocumentPayload.ifcLiteralCalendarIds`. */
  ifcLiteralCalendarIds?: string[];
  /** De OORSPRONKELIJKE bron van de vastlegging in een
   *  EIGEN IFC — alleen gevuld door `readIFC` uit `OPS_ImportProvenance.SourceFormat`. Een eigen IFC
   *  zonder deze uitspraak vergelijkt onze eigen oude solve met de nieuwe en krijgt geen modus. */
  recordedSourceFormat?: RecordedSourceFormat;
  /** Rekenprofielen: welk ingebouwd profiel deze LEZER voorstelt. Gezet door de
   *  formaatlezers (XER ⇒ 'p6', `.mpp` ⇒ 'msproject', MSPDI/P6-XML/CSV ⇒ 'ops'); afwezig bij IFC
   *  (het bestand draagt zijn eigen profiel) en bij extensie-importers. `applyOpenedImport` meldt
   *  alleen bij een voorstel ≠ 'ops' (C6). Het profiel zelf staat al op `project.schedulingProfile`. */
  suggestedProfileId?: BuiltInProfileId;
  /** Alleen XER: bronmetadata en solverloze cross-projectrelaties voor het geladen document. */
  xer?: XerImportMetadata;
  /** Herkomst van `xer`: `'xer-archive'` wanneer `readIFC` de metadata uit het meegereisde
   *  bronarchief van een HEROPENDE IFC reconstrueert; afwezig bij een verse `readXER`. De
   *  XER-openingsmelding (`xerImportNotice`) vuurt alleen bij een verse XER-import — heropenen uit
   *  eigen IFC meldt niets. Afwezig wanneer `readIFC` een
   *  onbruikbaar archief weggelaten heeft (`xerArchiveIssue`): dan is er geen `xer` en dus ook
   *  geen archiefherkomst. */
  xerOrigin?: 'xer-archive';
  /** Alleen XER: exact, gedeeld en immutable bronarchief; nooit solverinvoer. */
  xerSourceArchive?: XerSourceArchive;
  /** Alleen de IFC-bytes-route (#804 fase 1a, flag `ifcForeignContent`): de bron met indeling (§4.8). Afwezig op de
   *  route zonder flag, bij een ander formaat en als de bytes-route terugvalt op de huidige route (afwijking 7). */
  ifcSource?: IfcSource;
  pendingIfcSource?: PendingIfcSource;
  /** IFC2X3 zonder model via de bytes-route: §4.11 staat alleen planning toe, met verliesmelding bij openen. */
  ifcLegacySchemaLoss?: true;
  ifcUnreadableJson?: readonly UnreadableOpsJson[];
  ifcTextReadings?: readonly IfcTextReading[];
  ifcWorkingExceptionRepairs?: readonly IfcWorkingExceptionRepair[];
  /** Alleen `readIFC` op een herstel-IFC of MCP-backup (#804 fase 1a, fixronde 1 en 3): de pset
   *  `OPS_RecoveryForeignSource`, de vingerafdruk van een bron met een vreemd deel (in een backup met het doel). Alleen
   *  crashherstel en de MCP-backup schrijven hem; een gewone opslag of export niet. Nooit schrijfinvoer. */
  recoveryForeignSource?: ForeignSourceRecord;
  /** Selector uit OPS_XerDocument; bronproject binnen een self-contained IFC. */
  xerSourceProjectId?: string;
  /**
   * Alleen `readIFC`: het IFC droeg XER-archiefsporen (`OPS_XerSourceArchive` en/of
   * `OPS_XerDocument`), maar het archief was onbruikbaar en is daarom WEGGELATEN — zie
   * {@link XerArchiveIssue}. Aanwezig ⇔ er waren sporen én `xerSourceArchive`/`xerSourceProjectId`/
   * `xer`/`recordedTimes` ontbreken. Nooit IFC-invoer en nooit geschreven (niet in `IFC_SAVE_KEYS`).
   */
  xerArchiveIssue?: XerArchiveIssue;
  /** Alleen een verse `readXER`: het aantal activiteiten zonder `target_start_date` dat de lezer een
   *  vervangende start gaf (gedeelde regel `resolveMissingScheduleDates`, review PR #109 N1). Voedt
   *  één regel in de XER-openingsmelding. Transient: nooit opgeslagen, niet in het archief. */
  xerMissingPlannedStarts?: number;
  /** Alleen een verse P6 XML-import: bestandsbreed verslag voor de openingsmelding (transient). */
  p6xmlReport?: P6XmlImportReport;
  /** Alleen een verse MSPDI- of `.mpp`-import: wat niet is overgenomen, voor de openingsmelding
   *  (transient). Afwezig als er niets verloren ging. */
  msProjectReport?: MsProjectImportReport;
}

/**
 * Waarom een aanwezig XER-bronarchief bij het openen van een IFC onbruikbaar was ("openen met
 * melding"). Het archief is een sidecar, geen fundament: het project zelf
 * (taken, relaties, kalenders, resources, reken-opties) komt volledig uit het IFC en opent gewoon;
 * alleen het archief — en alles wat daaruit leest — valt weg. Dit signaal is verplicht: een archief
 * dat stil verdwijnt zou de gebruiker laten denken dat het bestand nooit een XER-bron had.
 *
 *  - `schema-version`   — onbekende `SchemaVersion`, `Format` of `StorageFormat` (nieuwere of vreemde schrijver).
 *  - `hash-mismatch`    — de SHA-256 past niet bij de bytes (of de selector wijst naar een ander archief).
 *  - `truncated`        — het archief is afgeknot: chunks ontbreken deels of hebben de verkeerde lengte.
 *  - `bytes-missing`    — archiefsporen aanwezig, maar de bronbytes zelf zijn weg (typisch: herschreven
 *                         door andere IFC-software die de grote properties of de archief-pset liet vallen).
 *  - `metadata-invalid` — de bytes kloppen, maar de afgeleide metadata/het leesmodel is onbruikbaar.
 *  - `structure`        — de pset-structuur klopt niet (dubbel, herordend, verkeerd gekoppeld, velden weg).
 */
export type XerArchiveIssueCode =
  | 'schema-version'
  | 'hash-mismatch'
  | 'truncated'
  | 'bytes-missing'
  | 'metadata-invalid'
  | 'structure';

export const XER_ARCHIVE_ISSUE_CODES: readonly XerArchiveIssueCode[] = [
  'schema-version', 'hash-mismatch', 'truncated', 'bytes-missing', 'metadata-invalid', 'structure',
];

export interface XerArchiveIssue {
  readonly code: XerArchiveIssueCode;
  /** Technische, BEWUST onvertaalde reden uit de validator. */
  readonly detail: string;
}

/**
 * Eén bronbestand kan uitzonderlijk meerdere zelfstandige projectdocumenten opleveren. De
 * individuele payloads blijven het bestaande `ImportResult`-contract volgen; alleen de openroute
 * krijgt hier de extra informatie welke tab na het openen actief hoort te zijn. Zo blijven alle
 * enkelvoudige readers en hun bestaande laadpaden structureel ongewijzigd.
 */
/** Waarom een P6 XML-bestand geen leesbare activiteit had (openingsmelding). */
export type P6XmlEmptyReason = 'no-object-ids' | 'xer-columns' | 'no-activities';

/** Bestandsbreed verslag van een verse P6 XML-import (transient, net als `xerMissingPlannedStarts`;
 *  niet in DOCUMENT_FIELDS). Voedt de ene openingsmelding (`p6xmlImportNotice` in fileSlice). */
export interface P6XmlImportReport {
  /** `<Project>`-elementen in het bestand (baselines niet meegeteld). */
  projectsSeen: number;
  documentsOpened: number;
  emptyProjectsSkipped: number;
  /** `<BaselineProject>`-elementen die als baseline aan hun project zijn gekoppeld. */
  baselinesMaterialized: number;
  /** Relaties tussen projecten: niet als relatie overgenomen (zoals bij XER). */
  crossProjectRelations: number;
  /** Losse baselineverwijzingen (zoals XER): een `<BaselineProject>` zonder geopend eigenaarproject,
   *  of een `CurrentBaselineProjectObjectId` zonder `<BaselineProject>`. */
  danglingBaselineReferences: number;
  /** Platte activiteiten zonder `ProjectObjectId` in een bestand met meerdere projecten: bij geen
   *  project ingelezen. */
  unassignedActivities: number;
}

/**
 * Bestandsbreed verslag van wat een verse MS Project-import (MSPDI `.xml` of `.mpp`) NIET overnam
 * (transient, net als `P6XmlImportReport`; niet in DOCUMENT_FIELDS). Voedt de ene openingsmelding
 * (`msProjectImportNotice`). Elke telling komt uit de lezer zelf: alleen wat de lezer aantoonbaar
 * laat liggen, telt mee. 0 ⇒ geen regel; alles 0 ⇒ geen melding. Welke tellingen een formaat
 * kan vullen, staat per veld; het andere formaat laat ze op 0.
 */
export interface MsProjectImportReport {
  format: 'mspdi' | 'mpp';
  /** Baselines die helemaal niet zijn overgenomen (aantal verschillende baselines met gegevens op een
   *  taak, resource of toewijzing: datums, duur, werk of kosten). MSPDI: 1–10; `.mpp`: 0–10 (de lezer
   *  leest geen baseline). */
  baselines: number;
  /** Alleen MSPDI: taken, resources en toewijzingen met werk of kosten in Baseline 0. De lezer neemt van
   *  Baseline 0 alleen de taakdatums, de duur en de mijlpaalstatus over. (`.mpp` leest geen enkele
   *  baseline; daar telt alles onder `baselines`.) */
  baselineWorkCost: number;
  /** Alleen MSPDI: toewijzingen waarvan een Baseline 0-datum afwijkt van die van hun taak. De lezer
   *  bewaart alleen de taakbaseline, dus de afwijking gaat verloren. Gelijke datums tellen niet.
   *  (`.mpp`: daar komt geen enkele baseline over; alles telt onder `baselines`.) */
  assignmentBaselineDates: number;
  /** Eigen velden (extended attributes, ook opzoekwaarden, en overzichtscodes) met minstens één waarde:
   *  aantal verschillende velden over taken, resources en toewijzingen. De OPS-eigen transportvelden
   *  tellen niet mee. `.mpp`: vlaggen (ja/nee-velden) zijn bitvelden en worden niet geteld. */
  customFields: number;
  /** Notities die niet zijn overgenomen. MSPDI: bij resources en toewijzingen (taaknotities komen mee
   *  als omschrijving); `.mpp`: ook bij taken. */
  notes: number;
  /** Taken, resources en toewijzingen met een hyperlink. */
  hyperlinks: number;
  /** Taken met vaste kosten ≠ 0. */
  fixedCosts: number;
  budgetCosts?: number;
  /** Resources met een tarief dat niet is overgenomen. MSPDI: overwerktarief, kosten per gebruik,
   *  tarieftabel B–E of een tariefwijziging in tabel A (het standaardtarief komt mee); `.mpp`: elk
   *  tarief ≠ 0 (de lezer leest geen tarieven). */
  resourceRates: number;
  /** Ingevoegde projecten (subprojecten): de koppeling met het andere bestand is niet overgenomen. */
  subprojects: number;
  /** Externe taken (uit een ander project): ingelezen als gewone taak. */
  externalTasks: number;
  /** Alleen MSPDI: handmatig geplande taken, ingelezen als automatisch gepland. */
  manualTasks: number;
  manualScheduleTexts: number;
  /** Alleen MSPDI: taken met een nivelleringsvertraging, die niet is overgenomen. */
  levelingDelays: number;
  /** Alleen MSPDI: inactieve taken, ingelezen als actieve taak. */
  inactiveTasks: number;
}

/** Een leeg verslag: alles 0. */
export function emptyMsProjectImportReport(format: MsProjectImportReport['format']): MsProjectImportReport {
  return {
    format, baselines: 0, baselineWorkCost: 0, assignmentBaselineDates: 0, customFields: 0, notes: 0, hyperlinks: 0, fixedCosts: 0, resourceRates: 0,
    subprojects: 0, externalTasks: 0, manualTasks: 0, manualScheduleTexts: 0, levelingDelays: 0, inactiveTasks: 0,
  };
}

/** Ging er iets verloren? Eén telling > 0 is genoeg. */
export function hasMsProjectImportLoss(report: MsProjectImportReport): boolean {
  return Object.entries(report).some(([key, value]) => key !== 'format' && typeof value === 'number' && value > 0);
}

export interface MultiDocumentImport {
  kind: 'multi-document';
  results: ImportResult[];
  activeDocumentIndex: number;
}

/** Het resultaat van een reader op de centrale open-pijplijn. */
export type ReadImportResult = ImportResult & {
  readonly ifcxRead?: { readonly sha256: string; readonly byteLength: number };
  readonly ownIfcxPlanBytes?: Uint8Array;
  readonly ifcxReferences?: import('./ifc/ifcx/modelReferences').IfcxModelReferences;
  readonly ifcxModel?: import('./ifc/ifcxModelSession').ModelElements;
  readonly ifcxImport?: Pick<import('./ifc/ifcx/foreignPlanning').ForeignIfcxPlanning, 'leftBehind' | 'convertedToManual' | 'origin' | 'planningContent'>;
};

export type OpenedImport = ReadImportResult | MultiDocumentImport;

export function isMultiDocumentImport(value: OpenedImport): value is MultiDocumentImport {
  return 'kind' in value && value.kind === 'multi-document';
}

/** De primaire payload voor read-only consumenten die per ontwerp slechts één project kennen. */
export function activeImportResult(value: OpenedImport): ImportResult {
  if (!isMultiDocumentImport(value)) return value;
  const active = value.results[value.activeDocumentIndex];
  if (!active) throw new Error('Meervoudige import bevat geen actief document');
  return active;
}
