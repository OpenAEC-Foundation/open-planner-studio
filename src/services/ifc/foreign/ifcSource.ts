/**
 * `ifcSource`: waar de IFC-bron woont (#804, ontwerp "Gebouwmodel behouden" §4.8). Een bladmodule met alleen het type
 * en twee kleine vragen, zodat store, documentcontract en meldingen het kunnen lezen zonder de scanner te laden.
 *
 * De bytes-route vult de openingsbron (`ifcBytesRoute.ts`, achter de flag `ifcForeignContent`). `prepareIfcWrite` levert
 * in fase 1c de bron van de gecontroleerde uitvoer; de store legt die pas na geslaagde opslag vast (PR 8b/11). Nog niet in
 * fase 1a (fase 2): `sourceSlots`, `jsonExtras`, `unusedKeys`, `idExceptions`, herkomstmerken, `elementLinks`,
 * `detached` en de wijzigingstijd op het doel. Bronherstel in 1c gebruikt een optioneel documentveld binnen manifest 5.
 *
 * De bronbytes blijven buiten undo (documentcontract, `snapshot: 'none'`), buiten de herstelsnapshot
 * (`recoverySnapshotInput` gebruikt writer-invoer die `ifcSource` weglaat) en buiten de MCP-backup (die schrijft
 * `writeIFC(buildWriteIFCInput(…))`, zonder dit veld). `check-ifc-foreign-open.ts` eist dat. Dat geldt ook voor
 * `opened` (vervolg-PR van #867): een verwijzing naar het domein van het document zoals het na openen was.
 */
import type { WriteIFCInput } from '../ifcWriter';
import type { IfcAppendBytes } from './ifcAppendBytes';
import type { Classification } from './classify';
import type { ForeignChange, ForeignReferences } from './changeList';
import type { Detached } from './detachedTypes';
import type { TaskElementLinks } from './elementLinkTypes';
import type { SourceSlots } from './sourceSlotsTypes';
import type { StepIndex } from './stepScanner';
import type { UnusedKeysOfTask } from './unusedKeysOfTask';

export type { UnusedKeysOfTask } from './unusedKeysOfTask';

/** Eén gecontroleerde schrijfvoorbereiding, nog zonder bestandsschrijf of documentwijziging.
 * Pas na geslaagde opslag legt de aanroeper `source` en de letterlijke kalender-ids vast.
 */
export interface PreparedIfcWrite {
  /** De volledige uitvoer: dezelfde buffer als `source.bytes`; de aanroeper wijzigt hem nooit. */
  readonly bytes: Uint8Array;
  readonly sha256: string;
  readonly source: IfcSource;
  readonly literalCalendarIds: readonly string[];
  /** Ruimte voor PR 6: een bewaarde uitvoerindex. Deze PR bewaart/hergebruikt hem nog niet. */
  readonly outputIndex?: StepIndex;
  readonly foreignChanges?: readonly ForeignChange[];
  readonly recoveryPlan?: RecoveryPlanRanges;
  readonly appended?: IfcAppendBytes;
  readonly finishAfterPlacement?: () => Promise<PreparedIfcWrite>;
  readonly adoptedTaskGlobalIds?: Readonly<Record<string, string>>;
}

export interface RecoveryPlanRanges {
  readonly ownedEnd: number;
  readonly owner: number;
  readonly project: number;
  readonly nextId: number;
  readonly markerGuid: string;
  readonly relationGuid: string;
  readonly snapshot?: {
    readonly headerEnd: number;
    readonly ownedStart: number;
    readonly retained: readonly (readonly [start: number, end: number])[];
  };
}

export interface IfcSource {
  /** De bronbytes zoals gelezen. Nooit wijzigen: sha256, stukgrenzen en klassen horen erbij. */
  readonly bytes: Uint8Array;
  /** SHA-256 van `bytes`, als hex. */
  readonly sha256: string;
  /** De schemanaam uit de kop, zoals hij er staat (ook `IFC4X3_ADD1` of `IFC4X3_TC1`, §4.11). */
  readonly schemaName: string;
  /** Eerste byte van elk stuk (§4.1), met de lengte van de bron als laatste waarde: `count + 1` waarden. */
  readonly chunkStarts: Uint32Array;
  /** Het `#id` van elk stuk; -1 voor kop, `DATA;` en staart. */
  readonly chunkIds: Int32Array;
  /** Klasse per stuk (`classify.ts`): 0 = geen entiteit, 1 = P, 2 = C, 3 = A, 4 = V. */
  readonly classes: Uint8Array;
  /** Kaart domein-id → bron-`#id` (§4.3), gesleuteld op `ifcObjectSeed(soort, id)`: `task`, `res`, `seq`, `cal`
   *  (`cal:cal-default` is de projectkalender), en `proj`, `wp` en `ws` met het project-id. */
  readonly stepIds: Readonly<Record<string, number>>;
  readonly planningRepairRecords?: readonly number[];
  /** Properties in een eigen pset (of property-templates in een eigen template) die de lezer niet leest (stukken). */
  readonly foreignMembers: readonly number[];
  readonly elementLinks: TaskElementLinks;
  readonly unusedKeys?: readonly UnusedKeysOfTask[];
  readonly sourceSlots?: SourceSlots;
  readonly foreignReferences?: ForeignReferences;
  readonly detached?: Detached;
  readonly renameProof?: { readonly version: 1; readonly sha256: string; readonly checked: 'full' | 'rename' | 'task-time' | 'task-structure' | 'relations' | 'resources' | 'calendars' | 'project-settings' | 'planning' };
  /** Is er een vreemd deel: een entiteit die niet P is (§3)? */
  readonly foreign: boolean;
  /** Aantal entiteiten dat niet P is (C, A en V), voor de melding van §4.15. */
  readonly foreignObjectCount: number;
  /** Heeft de bron een gebouwmodel (een entiteit met een modeltype)? Gezet door de scan die de bron accepteerde: bij
   *  openen (`ifcBytesRoute.ts`) en na een gecontroleerde merge (`mergeWriter.ts`). Verplicht, dus nooit onbeslist; bij
   *  twijfel zet de scan `true` (`hasBuildingModelEntity` in `foreignScan.ts`). */
  readonly buildingModel: boolean;
  /** Regeleinde van de bron. */
  readonly lineEnding: '\r\n' | '\n';
  readonly singleValidStep?: true;
  /**
   * Het domein zoals de app het na het openen liet zien, in de vorm van de writer (`buildWriteIFCInput`): na de lezer,
   * de omzetting naar het minutenmodel en de herberekening bij openen (#886). De store zet het bij het openen
   * van een bron met een vreemd deel (`applyLoadedProject`). De merge leest er af wat de planner wijzigde: een veld dat
   * gelijk is aan `opened`, wijzigde hij niet, ook als de omzetting het anders maakte dan de lezing van de bron
   * (`sourceForm.ts`). Ontbreekt het (de bytes-route zonder store), dan is de lezing van de bron wat de app liet zien.
   * Bij openen zijn dit dezelfde onveranderlijke objecten als in het document. Een voorbereide opslag draagt een diep
   * bevroren kopie van haar schrijfinvoer, zodat later doorwerken nooit de momentopname achter de bron verandert.
   */
  readonly opened?: WriteIFCInput;
}

/** Heeft dit document een vreemd deel? Zonder bron (nieuw document, ander formaat, flag uit): nee. */
export function hasForeignContent(source: IfcSource | null | undefined): boolean {
  return source?.foreign === true;
}

/** De bron moet de bron zijn waaruit `ifcSource` kwam: dezelfde stukken met dezelfde ids en klassen. */
export function assertSameSource(index: StepIndex, cls: Classification, source: IfcSource): void {
  let same = index.count === source.classes.length && cls.classes.every((c, i) => c === source.classes[i]);
  // Een gewone lus, zonder lijst van alle stuknummers (#804).
  for (let i = 0; same && i < index.count; i++) {
    const id = index.id(i);
    same = (id === '' ? -1 : Number(id)) === source.chunkIds[i];
  }
  if (!same) throw new Error('mergeWriter: de bronbytes passen niet bij ifcSource');
}

export function ifcSourceByteLength(source: IfcSource): number {
  return source.chunkStarts[source.chunkStarts.length - 1];
}

/** Heeft dit document een gebouwmodel (#804, knownbug 1768 en 1740)? Vreemde inhoud is niet genoeg: een planning met
 *  alleen een eigenschappenset van een ander programma heeft er geen. De enige plek voor die vraag. */
export function hasBuildingModel(source: IfcSource | null | undefined): boolean {
  return hasForeignContent(source) && source!.buildingModel;
}
