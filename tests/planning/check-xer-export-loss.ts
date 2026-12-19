// X9-R2 — de echte exportAs-route levert uitsluitend werkelijk aanwezig, per writer bepaald
// XER-verlies terug. X10 vertaalt/toont dit later; deze headless check bewaakt de return-envelope.
import {
  bindXerImportMetadataToArchive,
  createEmptyXerArchiveDiagnostics,
  createEmptyXerArchiveDocumentView,
  createEmptyXerArchiveReadModel,
  createXerSourceArchive,
} from '@/services/xerSourceArchive';
import type { XerImportMetadata } from '@/services/importTypes';
import { EXPORT_FORMATS } from '@/services/formatRegistry';
import { detectXerExportLoss, xerExportTargetVerdict } from '@/services/xerExportLoss';
import { parseXerTables } from '@/services/xer/xerTables';
import { readP6XML } from '@/services/p6/p6xmlReader';
import { installDOMParser } from './xmldom-shim';
import type {
  XerAssignmentCostsSource,
  XerCurvePoints,
  XerResourceCurveSource,
  XerTaskResourceSource,
} from '@/services/xer/xerResourceTypes';
import { readFileSync } from 'node:fs';
import { builtInProfile } from '@/engine/scheduler/conventions/registry';
import { checkVoltooid } from './checkKit';

declare const process: { exit(code: number): never };
installDOMParser();
const failures: string[] = [];
let checks = 0;
const expect = (label: string, condition: boolean) => {
  checks += 1;
  if (!condition) failures.push(label);
};

const captures: string[] = [];
const global = globalThis as Record<string, any>;
global.window = global.window ?? {};
global.Blob = class {
  constructor(parts: unknown[]) { captures.push(parts.join('')); }
};
global.URL = global.URL ?? {};
global.URL.createObjectURL = () => 'blob:x9-export-loss';
global.URL.revokeObjectURL = () => undefined;
global.document = {
  createElement: () => ({ href: '', download: '', click: () => undefined }),
};

const { useAppStore } = await import('@/state/appStore');
const store = () => useAppStore.getState();

function makeXerFixture(options: {
  sourceBytes?: string;
  unknownTable?: boolean;
  typedDiagnostic?: boolean;
} = {}) {
  const sourceProjectId = 'P-X9-LOSS';
  const view = createEmptyXerArchiveDocumentView(sourceProjectId);
  const readModel = createEmptyXerArchiveReadModel();
  const diagnostics = {
    ...createEmptyXerArchiveDiagnostics(),
    documentViews: { [sourceProjectId]: view },
  };
  if (options.unknownTable) {
    diagnostics.file.tableReport.unknownTables.push({ name: 'UNKNOWN_RETAINED', rows: 1 });
  }
  if (options.typedDiagnostic) {
    diagnostics.file.tableReport.issues.push({
      code: 'XER_ROW_FIELD_COUNT_MISMATCH', line: 7, table: 'TASK', expected: 4, actual: 3,
    });
  }
  const archive = createXerSourceArchive(
    new TextEncoder().encode(options.sourceBytes ?? ''),
    { encoding: 'utf-8', bom: 'none', newline: options.sourceBytes ? 'crlf' : 'none', diagnostics, readModel },
  );
  return {
    archive,
    xer: bindXerImportMetadataToArchive(archive, sourceProjectId),
    sourceProjectId,
  };
}

function makeParsedXerFixture(source: string) {
  const bytes = new TextEncoder().encode(source);
  const parsed = parseXerTables(bytes);
  const fixture = makeXerFixture({ sourceBytes: source });
  const diagnostics = {
    ...fixture.archive.diagnostics,
    file: { ...fixture.archive.diagnostics.file, tableReport: parsed.report },
  };
  const archive = createXerSourceArchive(bytes, {
    encoding: 'utf-8', bom: 'none', newline: 'crlf',
    diagnostics,
    readModel: fixture.archive.readModel,
  });
  return {
    archive,
    xer: bindXerImportMetadataToArchive(archive, fixture.sourceProjectId),
    sourceProjectId: fixture.sourceProjectId,
  };
}

function installXer(fixture: ReturnType<typeof makeXerFixture>, xer: XerImportMetadata = fixture.xer) {
  useAppStore.setState({
    xerSourceArchive: fixture.archive,
    xerImportMetadata: xer,
    xerSourceProjectId: fixture.sourceProjectId,
    scheduleStale: false,
  });
}

function categoriesOf(result: any): string[] {
  if (!result?.ok || !Array.isArray(result.warnings) || result.warnings.length === 0) return [];
  return [...(result.warnings[0]?.categories ?? [])];
}

const CATEGORY_ORDER = [
  'exact-source-bytes', 'unknown-tables-and-fields', 'typed-diagnostics', 'baselines', 'udfs', 'activity-codes', 'notes',
  'raw-curves-and-assignment-quantities', 'external-links', 'schedule-options-and-provenance',
  'p6-relation-lag-degradation', 'constraints', 'manual-scheduling', 'hammock-tasks',
] as const;
/** #775: een P6 XML heropent als P6, zoals een XER. Een project met een ander profiel verliest bij die export dus
 *  zijn rekenregels (de exportmelding zegt het ook). De gevallen hieronder gaan over iets anders; ze verwachten die
 *  categorie er voor P6 XML bij. Een schoon P6-project zonder die categorie staat los getoetst. */
function forFormat(format: string, expected: readonly string[]): string[] {
  if (format !== 'p6' || store().project.schedulingProfile?.baseId === 'p6') return [...expected];
  const all = new Set<string>([...expected, 'schedule-options-and-provenance']);
  return CATEGORY_ORDER.filter(category => all.has(category));
}

function expectCategories(label: string, format: string, result: any, rawExpected: readonly string[]) {
  const expected = forFormat(format, rawExpected);
  const code = store().xerSourceArchive || store().xerImportMetadata
    ? 'XER_ONLY_DATA_NOT_EXPRESSIBLE' : 'EXPORT_DATA_NOT_EXPRESSIBLE';
  expect(label, result?.ok === true
    && Array.isArray(result.warnings)
    && (expected.length === 0
      ? result.warnings.length === 0
      : result.warnings.length === 1
        && result.warnings[0]?.code === code
        && result.warnings[0]?.format === format
        && result.warnings[0]?.availability === 'supported-lossy'
        && JSON.stringify(categoriesOf(result)) === JSON.stringify(expected)));
}

function resetProject(name: string) {
  store().newProject();
  store().setProject({ name, startDate: '2034-01-02' });
  useAppStore.setState({ scheduleStale: false });
}

function clearNotifications() {
  for (const notification of [...store().ui.notifications]) store().dismissNotification(notification.id);
}

function xerLossNotifications() {
  return store().ui.notifications.filter(notification =>
    (notification.messageKey as string) === 'notifications.xerExportLoss');
}

function dataLossNotifications() {
  return store().ui.notifications.filter(notification =>
    (notification.messageKey as string) === 'notifications.exportDataLoss');
}

function failNextSave(error: Error) {
  global.window.showOpenFilePicker = async () => [];
  global.window.showSaveFilePicker = async () => { throw error; };
}

function restoreDownloadSave() {
  delete global.window.showOpenFilePicker;
  delete global.window.showSaveFilePicker;
}

// Negatief 1: een gewoon niet-XER-project mag geen false warning krijgen.
resetProject('Schoon niet-XER');
const cleanCsv = await store().exportAs('csv');
expectCategories('een schoon niet-XER-project geeft geen XER-lossmelding', 'csv', cleanCsv, []);
clearNotifications();
for (const format of ['mspdi', 'p6'] as const) {
  expectCategories(`${format}: een schoon niet-XER-project geeft geen verlieswaarschuwing`,
    format, await store().exportAs(format), []);
}
expect('een schoon niet-XER-project krijgt geen verliesmelding', dataLossNotifications().length === 0);
// #775: met het P6-profiel verliest een schoon project bij een P6 XML-export niets; met het OPS-profiel alleen de
// rekenregels (hierboven via forFormat).
store().setProject({ schedulingProfile: builtInProfile('p6'), schedulingOptions: { totalFloatMode: 'finish' } });
expectCategories('p6: een schoon project met het P6-profiel geeft geen verlieswaarschuwing (#775)',
  'p6', await store().exportAs('p6'), []);
expect('p6: met het P6-profiel ook geen schedule-categorie', categoriesOf(await store().exportAs('p6')).length === 0);
resetProject('Schoon niet-XER');

// #554: verlies hangt af van de gegevens, niet van de herkomst. Een native project (geen XER-archief,
// geen XER-metadata) met een taaknotitie verliest die notitie in elke XML/CSV-export. De envelope draagt
// dan een eigen code; de XER-melding ("XER-broninformatie") hoort niet bij een native project.
// MUTATIEBEWIJS: zet in `detectXerExportLoss` de vroege `return []` voor een project zonder archief en
// metadata terug ⇒ de drie 'notes'-regels slaan rood.
resetProject('Native met notitie');
{
  const noteTask = store().addTask({ name: 'Taak met notitie' });
  store().updateTask(noteTask, { notes: [{ id: 'note-native', text: 'Alleen in OPS', done: false }] });
  for (const format of ['mspdi', 'p6', 'csv'] as const) {
    clearNotifications();
    const result = await store().exportAs(format);
    expect(`${format}: native project met notitie meldt 'notes' in de envelope (#554)`,
      result.ok === true
      && result.warnings.length === 1
      && result.warnings[0]?.code === 'EXPORT_DATA_NOT_EXPRESSIBLE'
      && result.warnings[0]?.format === format
      && JSON.stringify(result.warnings[0]?.categories) === JSON.stringify(forFormat(format, ['notes'])));
    expect(`${format}: native project krijgt niet de XER-broninformatiemelding`,
      xerLossNotifications().length === 0);
    const dataLoss = dataLossNotifications();
    if (format === 'p6') {
      // P6 XML meldt per soort, zoals XER (eigenaar, 2026-10-29).
      const p6Loss = store().ui.notifications.filter(n => n.messageKey === 'notifications.exportP6XmlLoss');
      expect('p6: native project krijgt de eigen verliesmelding met de notitie',
        dataLoss.length === 0 && p6Loss.length === 1
        && p6Loss[0]?.detailLines?.some(line => line.messageKey === 'notifications.exportP6XmlLossItem.notes') === true);
      continue;
    }
    expect(`${format}: native project krijgt één algemene verliesmelding met het formaat (#554)`,
      dataLoss.length === 1
      && dataLoss[0]?.params?.format === (format === 'mspdi' ? 'MSPDI' : format.toUpperCase())
      && dataLoss[0]?.helpArticleId === 'howto-exporteren');
  }
  // Annuleren is geen export: geen melding en geen warnings.
  clearNotifications();
  failNextSave(new DOMException('geannuleerd', 'AbortError'));
  const cancelledNative = await store().exportAs('mspdi');
  restoreDownloadSave();
  expect('native: annuleren geeft geen verliesmelding en geen warnings',
    cancelledNative.ok && cancelledNative.cancelled === true && cancelledNative.warnings.length === 0
    && dataLossNotifications().length === 0);
  expect('IFC blijft voor een native project met notitie lossless',
    categoriesOf(await store().exportAs('ifc')).length === 0);
}

// #554 (review ronde 1 en 2): welke datumconstraints een writer schrijft. CSV heeft geen kolom; MSPDI kent één
// ConstraintType; P6 XML schrijft primair en secundair, maar een verzameltaak wordt een WBS-element zonder
// constraints. MUTATIEBEWIJS: haal de 'constraints'-regel uit `categoriesFor` ⇒ de regels hieronder slaan rood.
const nativeLoss = (result: any): string[] =>
  result?.ok === true && result.warnings[0]?.code === 'EXPORT_DATA_NOT_EXPRESSIBLE'
    ? [...result.warnings[0].categories] : [];
resetProject('Native met alleen een primaire constraint');
{
  const taskId = store().addTask({ name: 'Taak met één grens' });
  store().updateTask(taskId, { constraint: { type: 'SNET', date: '2034-01-02' } });
  expect("csv: primaire constraint meldt 'constraints'",
    JSON.stringify(nativeLoss(await store().exportAs('csv'))) === JSON.stringify(['constraints']));
  for (const format of ['mspdi', 'p6'] as const) {
    expectCategories(`${format}: primaire constraint op een bladtaak is geen verlies`,
      format, await store().exportAs(format), []);
  }
}
resetProject('Native met secundaire constraint');
{
  const taskId = store().addTask({ name: 'Taak met twee grenzen' });
  store().updateTask(taskId, {
    constraint: { type: 'SNET', date: '2034-01-02' },
    constraint2: { type: 'FNLT', date: '2034-01-06' },
  });
  for (const format of ['mspdi', 'csv'] as const) {
    expect(`${format}: secundaire constraint meldt 'constraints' (#554)`,
      JSON.stringify(nativeLoss(await store().exportAs(format))) === JSON.stringify(['constraints']));
  }
  const p6 = await store().exportAs('p6');
  const p6Xml = captures.at(-1) ?? '';
  expectCategories('p6: secundaire constraint op een bladtaak is geen verlies', 'p6', p6, []);
  const back = readP6XML(p6Xml).tasks.find(task => task.name === 'Taak met twee grenzen');
  expect('p6: bladtaak leest beide constraints terug',
    back?.constraint?.type === 'SNET' && back?.constraint2?.type === 'FNLT');
}
resetProject('Native verzameltaak met constraints');
{
  const phaseId = store().addTask({ name: 'Fase' });
  store().addTask({ name: 'Kind', parentId: phaseId });
  store().updateTask(phaseId, {
    constraint: { type: 'SNET', date: '2034-01-02' },
    constraint2: { type: 'FNLT', date: '2034-01-06' },
  });
  const phase = store().tasks.find(task => task.id === phaseId);
  expect('de fixture is echt een verzameltaak met beide constraints',
    (phase?.childIds.length ?? 0) === 1 && phase?.constraint?.type === 'SNET' && phase?.constraint2?.type === 'FNLT');
  const p6 = await store().exportAs('p6');
  const p6Xml = captures.at(-1) ?? '';
  expect("p6: constraints op een verzameltaak melden 'constraints' (review ronde 2)",
    JSON.stringify(nativeLoss(p6)) === JSON.stringify(forFormat('p6', ['constraints'])));
  const back = readP6XML(p6Xml).tasks.find(task => task.name === 'Fase');
  expect('p6: de verzameltaak leest zonder constraints terug (het verlies is echt)',
    back !== undefined && back.constraint === undefined && back.constraint2 === undefined);
  expect("mspdi: verzameltaak verliest alleen de secundaire constraint",
    JSON.stringify(nativeLoss(await store().exportAs('mspdi'))) === JSON.stringify(['constraints']));
}

// #554 (review ronde 1): handmatige planning en hammock schrijft geen van de drie writers.
// MUTATIEBEWIJS: haal de 'manual-scheduling'- of 'hammock-tasks'-regel uit `categoriesFor` ⇒ rood.
resetProject('Native handmatig en hammock');
{
  const manualId = store().addTask({ name: 'Handmatig' });
  store().updateTask(manualId, { manuallyScheduled: true });
  const hammockId = store().addTask({ name: 'Hammock' });
  useAppStore.setState(state => {
    const hammock = state.tasks.find(task => task.id === hammockId);
    if (hammock) hammock.isHammock = true;
  });
  for (const format of ['mspdi', 'p6', 'csv'] as const) {
    const result = await store().exportAs(format);
    expect(`${format}: wat de writer niet terugleest van handmatig en hammock staat in de envelope (#554, #814)`,
      result.ok === true && result.warnings[0]?.code === 'EXPORT_DATA_NOT_EXPRESSIBLE'
      && JSON.stringify(result.warnings[0]?.categories) === JSON.stringify(
        // P6 XML schrijft een hammock als Level of Effort (#775): geen hammock-categorie.
        forFormat(format, format === 'p6' ? ['manual-scheduling']
          : format === 'mspdi' ? ['hammock-tasks'] : ['manual-scheduling', 'hammock-tasks'])));
  }
  // XER schrijft een hammock als `TT_LOE` (#393, review ronde 9): geen hammock-categorie, wel handmatig.
  const xerResult = await store().exportAs('xer');
  const xerCategories: readonly string[] = xerResult.ok ? xerResult.warnings[0]?.categories ?? [] : [];
  expect('xer: hammock gaat mee als TT_LOE, handmatige planning blijft in de envelope (#393)',
    xerResult.ok === true && !xerCategories.includes('hammock-tasks') && xerCategories.includes('manual-scheduling'));
}

// Negatief 2: alleen een lege archive/importmetadata-binding is geen verliescategorie.
resetProject('Lege XER-binding');
const emptyXer = makeXerFixture();
installXer(emptyXer);
for (const format of ['csv', 'mspdi', 'p6'] as const) {
  expectCategories(`${format}: een inhoudelijk lege XER-binding geeft geen false warning`,
    format, await store().exportAs(format), []);
}
const emptyIfc = await store().exportAs('ifc');
expect('IFC blijft ook voor een lege XER-binding lossless', emptyIfc.ok && categoriesOf(emptyIfc).length === 0);

// Capabilityfixture: MSPDI projecteert de actieve baseline-taakwaarden, CriticalSlackLimit en
// Units/Work/WorkContour. De baselinecategorie blijft wél nodig voor het niet-roundtrippende
// OPS-baselineobject; de andere twee writerprojecties mogen geen extra categorie veroorzaken.
resetProject('Capabilityfixture');
const capTask = store().addTask({ name: 'Geprojecteerde taak' });
const capResource = store().addResource({ name: 'Ploeg', type: 'LABOR', description: '', maxUnits: 1 });
store().assignResource(capTask, capResource, 0.5, 'BELL');
const activeBaselineId = store().saveBaseline('Actief');
store().setProject({ schedulingOptions: { criticalDefinition: { mode: 'totalFloat', threshold: 2 } } });
installXer(makeXerFixture());

// Voortgangsbladen zijn werkbladen, geen projectexport (critreview merge 2026-09-22): op ditzelfde
// XER-gebonden document met echte inhoud mag geen enkele verliescategorie ontstaan. Rechtstreeks via
// `detectXerExportLoss` (dezelfde invoer als `fileSlice.exportAs` opbouwt), want de voortgangsexport
// zelf laadt `@/i18n/config` dynamisch en dat heeft headless geen `document`. MUTATIEBEWIJS: haal de
// `isProgressSheetFormat`-guard uit `detectXerExportLoss` ⇒ 'exact-source-bytes' en
// 'p6-relation-lag-degradation' verschijnen en deze twee regels slaan rood.
{
  const s = store();
  const lossInput = {
    sourceArchive: s.xerSourceArchive, importMetadata: s.xerImportMetadata, project: s.project,
    tasks: s.tasks, sequences: s.sequences, assignments: s.assignments, calendar: s.calendar, resourceCalendars: s.calendars,
    activityCodeTypes: s.activityCodeTypes, customFieldDefs: s.customFieldDefs,
    baselines: s.baselines, activeBaselineId: s.activeBaselineId,
  };
  expect('mspdi op ditzelfde document geeft wél een categorie (anker voor het mutatiebewijs)',
    detectXerExportLoss('mspdi', lossInput).length === 1);
  expect('progress-xlsx: een voortgangsblad krijgt nooit een XER-verliesmelding',
    detectXerExportLoss('progress-xlsx', lossInput).length === 0);
}

const capMspdi = await store().exportAs('mspdi');
const capMspdiXml = captures.at(-1) ?? '';
expectCategories('MSPDI meldt baseline-metadataverlies naast de bewezen slot-0-taakprojectie',
  'mspdi', capMspdi, ['baselines']);
expect('MSPDI-writer schreef de actieve baseline werkelijk',
  capMspdiXml.includes('<Baseline>') && capMspdiXml.includes('<Number>0</Number>'));
expect('MSPDI-writer schreef CriticalSlackLimit werkelijk', capMspdiXml.includes('<CriticalSlackLimit>2</CriticalSlackLimit>'));
expect('MSPDI-writer schreef Units/Work/WorkContour werkelijk',
  capMspdiXml.includes('<Units>0.5</Units>')
  && capMspdiXml.includes('<Work>')
  && capMspdiXml.includes('<WorkContour>6</WorkContour>'));

const capCsv = await store().exportAs('csv');
expectCategories('CSV meldt de werkelijk niet geschreven baseline/assignment/schedule-opties',
  'csv', capCsv, ['baselines', 'raw-curves-and-assignment-quantities', 'schedule-options-and-provenance']);
expect('de capabilityfixture houdt exact één geldige actieve baseline',
  store().baselines.length === 1 && store().activeBaselineId === activeBaselineId);

resetProject('Alleen onbekende tabel');
installXer(makeParsedXerFixture([
  'ERMHDR\t23.12',
  '%T\tVENDOR_TABLE',
  '%F\tvalue',
  '%R\tretained',
  '%E',
].join('\r\n')));
expectCategories('onbekende tabel met een retained rij activeert zelfstandig de categorie',
  'csv', await store().exportAs('csv'), ['exact-source-bytes', 'unknown-tables-and-fields']);

resetProject('Onbekende tabel met alleen lege rijen');
installXer(makeParsedXerFixture([
  'ERMHDR\t23.12',
  '%T\tVENDOR_TABLE',
  '%F\tmystery_a\tmystery_b',
  '%R\t\t',
  '%R\t   \t',
  '%E',
].join('\r\n')));
expectCategories('onbekende tabel met uitsluitend lege retained cellen geeft geen unknown-categorie',
  'csv', await store().exportAs('csv'), ['exact-source-bytes']);

resetProject('Onbekende tabel met retained continuation');
installXer(makeParsedXerFixture([
  'ERMHDR\t23.12',
  '%T\tVENDOR_TABLE',
  '%F\tvendor_field',
  '%R',
  '\tcontinued-value',
  '%E',
].join('\r\n')));
for (const format of ['csv', 'mspdi', 'p6'] as const) {
  expectCategories(`${format}: onbekende tabel met inhoudelijke continuation activeert de unknown-categorie`,
    format, await store().exportAs(format), ['exact-source-bytes', 'unknown-tables-and-fields']);
}

resetProject('Onbekende tabel met whitespace-continuation');
installXer(makeParsedXerFixture([
  'ERMHDR\t23.12',
  '%T\tVENDOR_TABLE',
  '%F\tvendor_field',
  '%R',
  '\t   ',
  '%E',
].join('\r\n')));
for (const format of ['csv', 'mspdi', 'p6'] as const) {
  expectCategories(`${format}: onbekende tabel met alleen whitespace-continuation blijft unknown-vrij`,
    format, await store().exportAs(format), ['exact-source-bytes']);
}

resetProject('Onbekende tabel zonder rijen');
installXer(makeParsedXerFixture([
  'ERMHDR\t23.12',
  '%T\tVENDOR_TABLE',
  '%F\tmystery_a\tmystery_b',
  '%E',
].join('\r\n')));
expectCategories('onbekende tabel zonder %R geeft geen unknown-categorie',
  'csv', await store().exportAs('csv'), ['exact-source-bytes']);

resetProject('Alleen onbekend veld');
installXer(makeParsedXerFixture([
  'ERMHDR\t23.12',
  '%T\tPROJECT',
  '%F\tproj_id\tmystery_vendor_field',
  '%R\tP1\tretained-value',
  '%E',
].join('\r\n')));
expectCategories('onbekend gevuld veld in bekende tabel activeert zelfstandig de categorie',
  'csv', await store().exportAs('csv'), ['exact-source-bytes', 'unknown-tables-and-fields']);

// Samengestelde fixture voor de overige onafhankelijke categorieën. De drie relation-/assignment-
// degradaties staan hier BEWUST niet in: ieder daarvan krijgt hieronder een eigen fixture, zodat
// één productietak nooit door een tweede oorzaak voor dezelfde categorie gemaskeerd kan worden.
resetProject('Rijke XER-data');
const firstTask = store().addTask({ name: 'Bronactiviteit' });
const codeTypeId = store().addActivityCodeType('Discipline');
const codeValueId = store().addActivityCodeValue(codeTypeId, { code: 'B', description: 'Bouw' });
store().setTaskActivityCode(firstTask, codeTypeId, codeValueId);
const udfId = store().addCustomField('Bronwaarde', 'text');
store().setTaskCustomField(firstTask, udfId, 'XER');
store().updateTask(firstTask, {
  notes: [{ id: 'note-1', text: 'Alleen in OPS', done: false }],
  externalLinks: [{
    id: 'ext-1', direction: 'predecessor', relType: 'FS', anchorDate: '2034-01-02',
    sourceRef: { projectId: 'P-OTHER', taskId: 'T-OTHER' }, sourceMissing: false,
  }],
});
store().saveBaseline('Eerste');
store().saveBaseline('Tweede actief');
store().setProject({
  progressMode: 'PROGRESS_OVERRIDE',
  schedulingOptions: { lagCalendar: '24hour', makeOpenEndedCritical: true },
  schedulingProfile: builtInProfile('p6'),
});

const richFixture = makeXerFixture({
  sourceBytes: '%T\tTASK\r\n%F\ttask_id\r\n%R\torigineel\r\n%E',
  typedDiagnostic: true,
});
installXer(richFixture);

const sharedRich = [
  'exact-source-bytes',
  'typed-diagnostics',
  'baselines',
  'udfs',
  'activity-codes',
  'notes',
  'external-links',
  'schedule-options-and-provenance',
] as const;

const richResults = [];
for (const format of ['csv', 'mspdi', 'p6', 'ifc'] as const) {
  richResults.push([format, await store().exportAs(format)] as const);
}
for (const [format, result] of richResults) {
  if (format === 'ifc') {
    expect('IFC blijft buiten de lossy-funnel', result.ok && categoriesOf(result).length === 0);
  } else {
    expectCategories(`${format} meldt alleen werkelijk aanwezige retained/live categorieën in de return-envelope`,
      format, result, format === 'p6' ? sharedRich : sharedRich.filter(category => category !== 'udfs'));
  }
}

expect('succes-warnings blijven onderdeel van de bestaande exportAs-return-envelope',
  richResults.filter(([format]) => format !== 'ifc').every(([, result]) =>
    result.ok && 'warnings' in result && Array.isArray(result.warnings) && result.warnings.length === 1));

resetProject('Los getal blijft verlies');
const priced = store().addTask({ name: 'Prijs' });
const priceField = store().addCustomField('Offerte', 'number');
store().setTaskCustomField(priced, priceField, 55);
for (const format of ['csv', 'mspdi'] as const) {
  const outcome = await store().exportAs(format);
  expect(`${format} waarschuwt voor een niet-ondersteund getalveld`, outcome.ok && categoriesOf(outcome).includes('udfs'));
}

function installRelationFixture(name: string, relation: { lagPercent?: number; lagUnit?: 'ELAPSEDTIME' }) {
  resetProject(name);
  const predecessorId = store().addTask({ name: `${name} voorganger` });
  const successorId = store().addTask({ name: `${name} opvolger` });
  store().addSequence({
    predecessorId, successorId, type: 'FINISH_START', lagDays: 1,
    ...relation,
  });
  installXer(makeXerFixture());
}

installRelationFixture('Alleen percentlag', { lagPercent: 25 });
const percentOnly = await store().exportAs('p6');
expectCategories('P6-percentlag zonder elapsed-signaal activeert zelfstandig relation degradation',
  'p6', percentOnly, ['p6-relation-lag-degradation']);

installRelationFixture('Alleen elapsed lag', { lagUnit: 'ELAPSEDTIME' });
const elapsedOnly = await store().exportAs('p6');
expectCategories('P6-elapsed-lag zonder percent-signaal activeert zelfstandig relation degradation',
  'p6', elapsedOnly, ['p6-relation-lag-degradation']);

function installAssignmentFixture(name: string, curve: 'BELL' | 'LATE_PEAK') {
  resetProject(name);
  const taskId = store().addTask({ name: `${name} taak` });
  const resourceId = store().addResource({ name: `${name} ploeg`, type: 'LABOR', description: '', maxUnits: 1 });
  store().assignResource(taskId, resourceId, 0.5, curve);
  const fixture = makeXerFixture();
  installXer(fixture);
  return fixture;
}

// Vóór de contour-engine-etappe (2026-09) had P6_CURVE_TO_NAME geen eigen 'Late Peak'-vermelding en
// degradeerde LATE_PEAK bij export stil naar 'Early Peak' — toen terecht een apart assignmentverlies.
// Sinds die etappe schrijft p6xmlWriter.ts LATE_PEAK schema-natief (`P6_CURVE_TO_NAME.LATE_PEAK ===
// 'Late Peak'`, eigen 21-waardentabel via `<ResourceCurve>`), dus dit is GEEN verlies meer.
installAssignmentFixture('Alleen LATE_PEAK', 'LATE_PEAK');
const latePeakOnly = await store().exportAs('p6');
const latePeakXml = captures.at(-1) ?? '';
expectCategories('P6-LATE_PEAK zonder retained quantities is sinds de contour-engine geen assignmentverlies meer',
  'p6', latePeakOnly, []);
expect('P6-writer schreef voor die LATE_PEAK-fixture echt de eigen Late Peak-tabel, geen Early Peak-degradatie',
  latePeakXml.includes('<Name>Late Peak</Name>') && !latePeakXml.includes('<Name>Early Peak</Name>'));

const retainedFixture = installAssignmentFixture('Alleen retained quantities', 'BELL');
const retainedAssignment = {
  rawRow: { line: 12, cells: { target_qty: '40', remain_qty: '12' } },
  sourceId: 'A-1', internalId: 'A-1', taskSourceId: 'T-1', projectSourceId: retainedFixture.sourceProjectId,
  line: 12, entity: { kind: 'RESOURCE' as const, sourceId: 'R-1', internalId: 'R-1' },
  unitScale: 'DIRECT_FRACTION' as const,
  quantities: { target: 40, remaining: 12 },
  rawCurves: {},
  costs: {},
};
installXer(retainedFixture, {
  ...retainedFixture.xer,
  resources: {
    catalog: retainedFixture.archive.readModel.resourceCatalog,
    assignments: [retainedAssignment],
    issues: [],
  },
});
const retainedOnly = await store().exportAs('p6');
expectCategories('retained quantities met ondersteunde live curve activeren zelfstandig assignmentverlies',
  'p6', retainedOnly, ['raw-curves-and-assignment-quantities']);

function baseRetainedAssignment(fixture: ReturnType<typeof makeXerFixture>): XerTaskResourceSource {
  return {
    rawRow: { line: 12, cells: {} },
    sourceId: 'A-RETAINED', internalId: 'xer-assignment:A-RETAINED',
    taskSourceId: 'T-RETAINED', projectSourceId: fixture.sourceProjectId,
    line: 12,
    entity: { kind: 'RESOURCE', sourceId: 'R-RETAINED', internalId: 'xer-resource:R-RETAINED' },
    unitScale: 'DIRECT_FRACTION', quantities: {}, rawCurves: {}, costs: {},
  };
}

function installRetainedAssignmentFixture(
  name: string,
  mutate: (source: XerTaskResourceSource) => void,
  curves: readonly XerResourceCurveSource[] = [],
) {
  const fixture = installAssignmentFixture(name, 'BELL');
  const source = baseRetainedAssignment(fixture);
  mutate(source);
  installXer(fixture, {
    ...fixture.xer,
    resources: {
      catalog: {
        ...fixture.archive.readModel.resourceCatalog,
        rows: { ...fixture.archive.readModel.resourceCatalog.rows, curves },
      },
      assignments: [source],
      issues: [],
    },
  });
}

const retainedCostFields = [
  'perQuantity', 'target', 'remaining', 'actualRegular', 'actualOvertime', 'thisPeriod',
] as const satisfies readonly (keyof XerAssignmentCostsSource)[];
for (const field of retainedCostFields) {
  installRetainedAssignmentFixture(`Alleen retained cost ${field}`, source => {
    source.costs = { [field]: 0 };
  });
  for (const format of ['mspdi', 'p6'] as const) {
    expectCategories(`${format}: retained TASKRSRC-kostveld ${field} activeert zelfstandig assignmentverlies`,
      format, await store().exportAs(format), ['raw-curves-and-assignment-quantities']);
  }
}

const retainedCurvePoints = [
  '0', '2', '5', '9', '14', '20', '27', '35', '44', '54', '65',
  '75', '83', '89', '93', '96', '98', '99', '100', '100', '100',
] satisfies XerCurvePoints<string>;
const retainedCurveSource: XerResourceCurveSource = {
  rawRow: { line: 11, cells: { curv_id: 'CURVE-RETAINED', pct_usage_10: '65' } },
  sourceId: 'CURVE-RETAINED', internalId: 'xer-curve:CURVE-RETAINED', line: 11,
  name: 'Exacte retained broncurve', rawPoints: retainedCurvePoints,
};
installRetainedAssignmentFixture('Alleen retained broncurve', source => {
  source.curveSourceId = retainedCurveSource.sourceId;
}, [retainedCurveSource]);
for (const format of ['mspdi', 'p6'] as const) {
  expectCategories(`${format}: curveSourceId plus retained 21-punts broncurve activeert zelfstandig assignmentverlies`,
    format, await store().exportAs(format), ['raw-curves-and-assignment-quantities']);
}

const retainedSourceMetadataCases = [
  ['assignedRole', (source: XerTaskResourceSource) => {
    source.assignedRole = { kind: 'ROLE', sourceId: 'ROLE-1', internalId: 'xer-role:ROLE-1' };
  }],
  ['rateType', (source: XerTaskResourceSource) => { source.rateType = 'RT_REGULAR'; }],
  ['costSourceType', (source: XerTaskResourceSource) => { source.costSourceType = 'CST_RESOURCE'; }],
  ['rawResourceType', (source: XerTaskResourceSource) => { source.rawResourceType = 'RT_LABOR'; }],
] as const;
for (const [field, mutate] of retainedSourceMetadataCases) {
  installRetainedAssignmentFixture(`Alleen retained bronmetadata ${field}`, mutate);
  for (const format of ['mspdi', 'p6'] as const) {
    expectCategories(`${format}: retained bronmetadata ${field} activeert zelfstandig assignmentverlies`,
      format, await store().exportAs(format), ['raw-curves-and-assignment-quantities']);
  }
}

installAssignmentFixture('Ondersteunde P6-curve', 'BELL');
const supportedCurve = await store().exportAs('p6');
const supportedCurveXml = captures.at(-1) ?? '';
expectCategories('ondersteunde P6-curve zonder retained bronwaarden geeft geen false positive',
  'p6', supportedCurve, []);
// Deze assertie houdt de negatieve fixture hierboven niet-leeg: "geen verliesmelding" is pas
// betekenisvol als de writer de curve ECHT wegschreef. De vorm volgt sinds de contour-engine-
// etappe (main, 2026-09) het P6-schema: de curvenaam staat in een `<ResourceCurve>`-catalogusobject
// met `<ResourceCurveObjectId>` op de toewijzing, niet meer in `<PlannedCurve>` (dat element is een
// spreidingsstring — zie het docblok bij `P6_CURVE_TO_NAME` in `p6xmlWriter.ts`).
expect('P6-writer schreef voor die negatieve fixture PlannedUnitsPerTime/ResourceCurve werkelijk',
  supportedCurveXml.includes('<PlannedUnitsPerTime>0.5</PlannedUnitsPerTime>')
  && supportedCurveXml.includes('<Name>Bell Shaped</Name>')
  && /<ResourceCurveObjectId>\d+<\/ResourceCurveObjectId>/.test(supportedCurveXml));

// De centrale exportAs-funnel is de eigenaar van de in-app melding. Daardoor krijgen Backstage en
// ribbon exact hetzelfde gedrag zonder twee meldschrijvers. Alleen een bewezen save mag melden;
// cancel en error mogen noch de toast noch waarschuwingen in een succes-envelope laten lekken.
resetProject('Centrale exportmelding');
store().addTask({ name: 'Meldingstaak' });
store().saveBaseline('Meldingsbaseline');
installXer(makeXerFixture());
clearNotifications();
const notifiedSuccess = await store().exportAs('csv');
expect('succesvolle echte store-export geeft één centrale XER-lossmelding met Lees meer',
  notifiedSuccess.ok && !notifiedSuccess.cancelled
  && xerLossNotifications().length === 1
  && xerLossNotifications()[0]?.helpArticleId === 'howto-xer-openen'
  && dataLossNotifications().length === 0);

clearNotifications();
failNextSave(new DOMException('geannuleerd', 'AbortError'));
const cancelled = await store().exportAs('csv');
const poolCancelled = await store().exportProjectWithPool();
restoreDownloadSave();
expect('cancel geeft aantoonbaar warnings=[] en geen in-app lossmelding',
  cancelled.ok && cancelled.cancelled === true && cancelled.warnings.length === 0 && xerLossNotifications().length === 0);
expect('annuleren van het eerste pool-exportbestand is ook expliciet',
  poolCancelled.ok && poolCancelled.cancelled === true && poolCancelled.warnings.length === 0);

clearNotifications();
failNextSave(new Error('schrijffout'));
let saveRejected = false;
try {
  await store().exportAs('csv');
} catch {
  saveRejected = true;
}
restoreDownloadSave();
expect('save-error produceert geen XER-lossmelding', saveRejected && xerLossNotifications().length === 0);

clearNotifications();
await store().exportAs('csv');
const xerExportNoticeId = xerLossNotifications()[0]?.id;
await store().exportAs('csv');
expect('herhaalde export vanuit dezelfde centrale funnel ververst één melding zonder teller',
  xerLossNotifications().length === 1 && xerLossNotifications()[0]?.count === 1
  && !!xerExportNoticeId && xerLossNotifications()[0]?.id === xerExportNoticeId);

const backstageSource = readFileSync('src/components/backstage/Backstage.tsx', 'utf8');
const ribbonSource = readFileSync('src/components/layout/Ribbon/ribbonWidgets.tsx', 'utf8');
expect('Backstage en ribbon roepen beide uitsluitend de centrale exportAs-funnel aan',
  backstageSource.includes('await exportAs(format, ')
  && ribbonSource.includes('void exportAs(f.format)')
  && !backstageSource.includes('notifications.xerExportLoss')
  && !ribbonSource.includes('notifications.xerExportLoss'));

expect('alle werkelijk succesvolle exportpaden schreven uitvoer', captures.length >= 18 && captures.every(Boolean));
// Fable-critreview PR #109 bevinding 12: er is geen `.mpp`-export, dus ook geen `'mpp'`-tak in de
// verliesgids meer. De `@ts-expect-error` pint dat op typeniveau (typecheck faalt zodra 'mpp' terugkomt).
expect('MPP heeft geen misleidende exportadapter',
  !EXPORT_FORMATS.some(item => (item.format as string) === 'mpp'));
// @ts-expect-error — 'mpp' is geen exportformaat
void (() => xerExportTargetVerdict('mpp'));

// ── C7 (rekenprofielen, spec v3.1 §7): het criterium is "overleeft het heropenen via het doelformaat".
// CSV en MSPDI heropenen als OPS; een P6-profiel overleeft dat niet. P6 XML heropent als P6 (#775): daar
// overleeft een OPS-profiel het niet (C7-03).
// Mutatiebewijs: de profielregel in hasScheduleLoss weglaten ⇒ C7-01 rood.
resetProject('Profiel zonder opties');
store().setProject({ schedulingProfile: builtInProfile('p6') });
installXer(makeXerFixture({ sourceBytes: '%T\tTASK\r\n%F\ttask_id\r\n%R\tprofiel\r\n%E' }));
expect('C7-01 P6-profiel naar CSV ⇒ schedule-verlies (heropent als OPS)',
  categoriesOf(await store().exportAs('csv')).includes('schedule-options-and-provenance'));
resetProject('OPS zonder opties');
installXer(makeXerFixture({ sourceBytes: '%T\tTASK\r\n%F\ttask_id\r\n%R\tops\r\n%E' }));
expect('C7-02 OPS-profiel zonder opties naar CSV ⇒ geen schedule-verlies',
  !categoriesOf(await store().exportAs('csv')).includes('schedule-options-and-provenance'));
resetProject('OPS zonder opties naar P6 XML');
expect('C7-03 OPS-profiel naar P6 XML ⇒ schedule-verlies (heropent als P6, #775)',
  JSON.stringify(categoriesOf(await store().exportAs('p6'))) === JSON.stringify(['schedule-options-and-provenance']));

// ── XER-export (#391): één melding van de XER-writer, nooit daarnaast de algemene XER-bronmelding.
// De bronverliezen die geen writer terugschrijft (hier: een onbekende tabel) komen als één regel
// `sourceDetails` in die melding. Mutatiebewijs: de `xerLoss`-tak in `exportAs` weglaten ⇒ X-01
// (de algemene melding verschijnt) en X-02 slaan rood.
resetProject('XER-export met onbekende tabel');
store().addTask({ name: 'Taak voor XER' });
store().setProject({ description: 'Omschrijving' });
installXer(makeParsedXerFixture([
  'ERMHDR\t23.12',
  '%T\tVENDOR_TABLE',
  '%F\tvendor_field',
  '%R\tvalue',
  '%E',
].join('\r\n')));
clearNotifications();
const xerResult = await store().exportAs('xer');
const xerNotices = store().ui.notifications.filter(n => (n.messageKey as string) === 'notifications.exportXerLoss');
expect('X-00 XER-export slaagt', xerResult.ok === true);
expect('X-01 XER-export geeft geen algemene XER-bronmelding', xerLossNotifications().length === 0);
expect('X-02 XER-export geeft één eigen verliesmelding', xerNotices.length === 1);
const xerLines = (xerNotices[0]?.detailLines ?? []).map(line => line.messageKey as string);
expect('X-03 projectgegevens en XER-bronverlies als detailregel',
  xerLines.includes('notifications.exportXerLossItem.projectDetails')
  && xerLines.includes('notifications.exportXerLossItem.sourceDetails'));
expect('X-04 notities blijven buiten de XER-categorieën (de writer schrijft ze)',
  !categoriesOf(xerResult).includes('notes'));

resetProject('Export met meerdere verliezen');
const combinedTask = store().addTask({ name: 'A\u0001' + 'x'.repeat(300) });
const combinedCost = store().addResource({ name: 'Vergunning', type: 'COST', description: '', maxUnits: 1 });
store().updateTask(combinedTask, {
  notes: [{ id: 'combined-note', text: 'Blijft in IFC', done: false }],
});
store().setTaskSplits(combinedTask, [
  { kind: 'work', minutes: 480 }, { kind: 'gap', minutes: 480, source: 'user' }, { kind: 'work', minutes: 480 },
]);
store().setProject({ schedulingOptions: { criticalDefinition: { mode: 'totalFloat', thresholdHours: 4 } } });
for (const format of ['p6', 'mspdi'] as const) {
  clearNotifications();
  const result = await store().exportAs(format);
  const primaryKey = format === 'p6' ? 'notifications.exportP6XmlLoss' : 'notifications.exportDataLoss';
  const primary = store().ui.notifications.find(n => n.messageKey === primaryKey);
  expect(`${format} 483: geslaagde export houdt verliesmelding met Lees meer zichtbaar`,
    result.ok && !!primary?.helpArticleId);
  const lines = primary?.detailLines ?? [];
  for (const key of ['notifications.exportSplitsLost', 'notifications.exportInvalidXmlChars',
    format === 'p6' ? 'notifications.exportP6Truncated' : 'notifications.exportCriticalHoursLost',
    format === 'p6' ? 'notifications.exportXerLossItem.costResources' : 'notifications.exportCostResourcesLost']) {
    expect(`${format} 483: ${key} blijft precies één keer in hetzelfde verslag`,
      lines.filter(line => line.messageKey === key).length === 1);
    expect(`${format} 483: ${key} geen concurrerende toast`,
      !store().ui.notifications.some(n => n.messageKey === key));
  }
  expect(`${format} 483: de envelope bewaart de notitie-waarschuwing`, categoriesOf(result).includes('notes'));
  expect(`${format} 483: de onderbrekingstelling blijft behouden`,
    lines.find(line => line.messageKey === 'notifications.exportSplitsLost')?.params?.count === 1);
  expect(`${format} 483: de kostenresourcetelling blijft behouden`,
    lines.find(line => line.messageKey === (format === 'p6'
      ? 'notifications.exportXerLossItem.costResources' : 'notifications.exportCostResourcesLost'))?.params?.count === 1);
}
store().updateTask(combinedTask, { name: 'Schoon', splitGaps: undefined });
store().removeResource(combinedCost);
store().setProject({ schedulingOptions: {} });
await store().exportAs('mspdi');
const latestLoss = dataLossNotifications()[0];
expect('483: herhaalde export ververst detailregels en bewaart de hoofdgids',
  latestLoss?.count === 1 && !!latestLoss.helpArticleId
  && !latestLoss.detailLines?.some(line => line.messageKey === 'notifications.exportInvalidXmlChars'
    || line.messageKey === 'notifications.exportCriticalHoursLost'
    || line.messageKey === 'notifications.exportCostResourcesLost'));
clearNotifications();
failNextSave(new DOMException('geannuleerd', 'AbortError'));
const combinedCancelled = await store().exportAs('p6');
restoreDownloadSave();
expect('483: annuleren toont geen gedeeltelijk samengesteld verslag',
  combinedCancelled.ok && combinedCancelled.cancelled === true && store().ui.notifications.length === 0);

resetProject('Exportadvies opnieuw gebruiken');
store().addTask({ name: 'Eenvoudige taak' });
const repeatCost = store().addResource({ name: 'Leges', type: 'COST', description: '', maxUnits: 1 });
const secondCost = store().addResource({ name: 'Extra leges', type: 'COST', description: '', maxUnits: 1 });
clearNotifications();
const adviceKey = 'menu:export.profileHint';
const adviceReports = () => store().ui.notifications.filter(n =>
  n.messageKey === adviceKey || n.detailLines?.some(line => line.messageKey === adviceKey));
const firstExport = await store().exportAs('mspdi');
const firstAdvice = adviceReports()[0];
store().removeResource(secondCost);
const secondExport = await store().exportAs('mspdi');
expect('483 review: twee exports behouden één advies en één verslag',
  firstExport.ok && secondExport.ok && adviceReports().length === 1
  && adviceReports()[0]?.id === firstAdvice?.id && adviceReports()[0]?.count === 1
  && firstAdvice?.params?.count === 2 && adviceReports()[0]?.params?.count === 1);
store().removeResource(repeatCost);
await store().exportAs('mspdi');
const shortAdvice = adviceReports()[0];
expect('483 review: na verwijderen van de kostenresource kan het advies de kop worden',
  adviceReports().length === 1 && shortAdvice?.id === firstAdvice?.id
  && shortAdvice?.messageKey === adviceKey && !!shortAdvice?.helpArticleId);
expect('483 review: het vernieuwde verslag zonder details krijgt de gewone leestijd terug',
  firstAdvice?.durationMs === 15000 && shortAdvice?.durationMs === 5000 && shortAdvice?.detailLines?.length === 0);
const restoreCost = store().addResource({ name: 'Leges opnieuw', type: 'COST', description: '', maxUnits: 1 });
await store().exportAs('mspdi');
const restoredAdvice = adviceReports()[0];
expect('483 review: nieuwe kop zonder gids erft niet de link van de oude kop',
  !!restoreCost && adviceReports().length === 1 && restoredAdvice?.id === firstAdvice?.id
  && restoredAdvice?.messageKey === 'notifications.exportCostResourcesLost' && !restoredAdvice?.helpArticleId
  && !!restoredAdvice?.detailLines?.find(line => line.messageKey === adviceKey)?.helpArticleId);

resetProject('Export zonder overgebleven verlies');
const cleanTask = store().addTask({ name: 'Taak' });
store().updateTask(cleanTask, { notes: [{ id: 'temporary', text: 'Notitie', done: false }] });
clearNotifications();
const withNote = await store().exportAs('csv');
const csvLoss = dataLossNotifications()[0];
await store().exportAs('mspdi');
const mspdiLoss = dataLossNotifications().find(n => n.params?.format === 'MSPDI');
const downloadBefore = store().ui.notifications.filter(n => n.messageKey === 'notifications.savedViaDownload');
store().updateTask(cleanTask, { notes: [] });
failNextSave(new DOMException('geannuleerd', 'AbortError'));
const cancelledCsv = await store().exportAs('csv');
restoreDownloadSave();
expect('483 review: annuleren laat het vorige exportverslag staan',
  cancelledCsv.ok && cancelledCsv.cancelled === true && dataLossNotifications().some(n => n.id === csvLoss?.id) && !!csvLoss);
const lossFreeCsv = await store().exportAs('csv');
expect('483 review: verliesloos opnieuw exporteren vervangt het oude CSV-verslag door alleen de downloadbevestiging',
  withNote.ok && categoriesOf(withNote).includes('notes') && !!csvLoss && lossFreeCsv.ok && lossFreeCsv.warnings.length === 0
  && !dataLossNotifications().some(n => n.id === csvLoss?.id)
  && !!mspdiLoss && dataLossNotifications().some(n => n.id === mspdiLoss.id)
  && downloadBefore.length === 1 && store().ui.notifications.filter(n => n.messageKey === 'notifications.savedViaDownload').length === 1);

// Kostenresource (#815, review punt 1): MSPDI, XER en P6 XML slaan COST over, met een verliesmelding.
// Een export die de eigen app bij openen verkeerd leest (type 2 ⇒ LABOR, geen <Cost>) mag niet.
resetProject('Kostenresource export');
{
  const costTask = store().addTask({ name: 'Vergunning' });
  const costRes = store().addResource({ name: 'Leges gemeente', type: 'COST', description: '', maxUnits: 1 });
  const workRes = store().addResource({ name: 'Timmerman', type: 'LABOR', description: '', maxUnits: 1 });
  store().assignResource(costTask, costRes, 1, undefined, 1250.5);
  store().assignResource(costTask, workRes, 1);
  store().runCPM();
  for (const format of ['xer', 'p6', 'mspdi'] as const) {
    clearNotifications();
    captures.length = 0;
    const result = await store().exportAs(format);
    const raw = captures.at(-1) ?? '';
    // XER gaat als bytes (Windows-1252) de Blob in; `join` maakt daar een getallenlijst van.
    const out = /^\d+(,\d+)*$/.test(raw) ? String.fromCharCode(...raw.split(',').map(Number)) : raw;
    expect(`K-${format}-00 export slaagt`, result.ok === true);
    expect(`K-${format}-01 de kostenresource staat niet in het bestand`, !out.includes('Leges gemeente'));
    expect(`K-${format}-02 de werkresource staat er wel in`, out.includes('Timmerman'));
    expect(`K-${format}-03 geen bedrag in het bestand`, !out.includes('1250.5') && !out.includes('1250,5'));
    const notes = store().ui.notifications;
    const lines = notes.flatMap(n => [n, ...(n.detailLines ?? [])])
      .map(line => ({ key: line.messageKey as string, count: line.params?.count }));
    if (format === 'mspdi') {
      const notice = lines.find(line => line.key === 'notifications.exportCostResourcesLost');
      expect('K-mspdi-04 verliesmelding met het aantal kostenresources', notice?.count === 1);
    } else {
      const item = lines.find(line => line.key === 'notifications.exportXerLossItem.costResources');
      expect(`K-${format}-04 detailregel costResources met aantal 1`, item?.count === 1);
      expect(`K-${format}-05 geen MSPDI-melding bij ${format}`,
        !lines.some(line => line.key === 'notifications.exportCostResourcesLost'));
    }
  }
  // Zonder kostenresource: geen melding (geen vals verlies).
  store().removeResource(costRes);
  for (const format of ['xer', 'p6', 'mspdi'] as const) {
    clearNotifications();
    await store().exportAs(format);
    const notes = store().ui.notifications;
    const anyCost = notes.flatMap(n => [n, ...(n.detailLines ?? [])]).some(line =>
      (line.messageKey as string) === 'notifications.exportCostResourcesLost'
      || (line.messageKey as string) === 'notifications.exportXerLossItem.costResources');
    expect(`K-${format}-06 zonder kostenresource geen kostenverlies`, !anyCost);
  }
}

if (failures.length === 0) {
  console.log(`OK  xer-export-loss: alle checks groen (${checks})`);
  checkVoltooid();
  process.exit(0);
}
console.log(`XX  xer-export-loss: ${failures.length} afwijking(en) van ${checks}`);
for (const failure of failures) console.log(`   - ${failure}`);
process.exit(1);
