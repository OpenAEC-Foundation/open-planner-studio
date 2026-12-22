// MSPDI (MS Project XML) openen via de echte open-pijplijn: `parseOpenedFile` (formatRegistry) →
// `applyOpenedImport` (store). Bewaakt het importverslag (issue #391, `mspdiImportLoss.ts` +
// `msProjectImportNotice`):
// - een bestand met in elke categorie iets dat `readMSPDI` niet overneemt ⇒ één melding met per
//   categorie een regel en de juiste telling;
// - die melding blijft staan tot het kruisje (`sticky`), want er is data weggelaten;
// - wat de lezer wel overneemt (taakaantekening, baseline 0, standaardtarief) telt niet: een schoon
//   bestand ⇒ geen verslag en geen melding;
// - een bestand dat de app zelf schreef (met haar eigen transportvelden) ⇒ ook geen melding.
// Corpusloos (CI). Fixtures: inline, zelf geschreven; de elementnamen volgen de MSPDI-voorbeelden
// van MPXJ (`junit/data/mspdi*.xml`).
import { readFileSync } from 'node:fs';
import { parseOpenedFile } from '@/services/formatRegistry';
import { useAppStore } from '@/state/appStore';
import { msProjectImportNotice } from '@/state/msProjectImportNotice';
import { readMSPDI } from '@/services/msproject/mspdiReader';
import { writeIFC } from '@/services/ifc/ifcWriter';
import { buildWriteIFCInput } from '@/services/documentData';
import { writeMSPDI } from '@/services/msproject/mspdiWriter';
import { activeImportResult, isMultiDocumentImport, type OpenedImport } from '@/services/importTypes';
import { installDOMParser } from './xmldom-shim';
import { checkVoltooid } from './checkKit';
import { resourceCostTotals } from '@/utils/resourceCostTotals';
import { computeTaskCosts } from '@/engine/reports';
import { resolveConventions } from '@/engine/scheduler/conventions/registry';

declare const process: { exitCode?: number };
installDOMParser();
const S = () => useAppStore.getState();

const fails: string[] = [];
let checks = 0;
function eq(label: string, got: unknown, want: unknown): void {
  checks++;
  if (JSON.stringify(got) !== JSON.stringify(want)) {
    fails.push(`${label}: verwacht ${JSON.stringify(want)}, kreeg ${JSON.stringify(got)}`);
  }
}

const wrap = (inner: string) => `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Project xmlns="http://schemas.microsoft.com/project">
  <Name>Verslag</Name><StartDate>2026-03-02T08:00:00</StartDate><MinutesPerDay>480</MinutesPerDay>
  ${inner}
</Project>`;

const task = (uid: number, name: string, extra = '') => `<Task><UID>${uid}</UID><ID>${uid}</ID><Name>${name}</Name>
  <OutlineLevel>1</OutlineLevel><Start>2026-03-02T08:00:00</Start><Finish>2026-03-03T17:00:00</Finish>
  <Duration>PT16H0M0S</Duration>${extra}</Task>`;
const baseline = (n: number) => `<Baseline><Number>${n}</Number><Start>2026-03-02T08:00:00</Start>
  <Finish>2026-03-03T17:00:00</Finish><Duration>PT16H0M0S</Duration></Baseline>`;

/** Elke categorie één keer of meer; de verwachte tellingen staan bij (2b). */
const LOSSY = wrap(`<Tasks>
  <Task><UID>0</UID><ID>0</ID><Name>Verslag</Name><OutlineLevel>0</OutlineLevel><Notes>Samenvatting telt niet</Notes></Task>
  ${task(1, 'Fundering', `<Notes>Taakaantekening komt mee</Notes>${baseline(0)}${baseline(1)}${baseline(2)}
    <Hyperlink>Tekening</Hyperlink><HyperlinkAddress>https://example.org/fundering.pdf</HyperlinkAddress>
    <FixedCost>25000</FixedCost><Manual>1</Manual><LevelingDelay>4800</LevelingDelay>
    <ExtendedAttribute><FieldID>188743731</FieldID><Value>Kavel 3</Value></ExtendedAttribute>
    <ExtendedAttribute><FieldID>188743734</FieldID><Value>Noord</Value></ExtendedAttribute>`)}
  ${task(2, 'Deelproject installaties', '<IsSubproject>1</IsSubproject><SubprojectName>C:\\\\plan\\\\installaties.mpp</SubprojectName>')}
  ${task(3, 'Oplevering (extern)', '<ExternalTask>1</ExternalTask>')}
  ${task(4, 'Reserve', '<Active>0</Active><Baseline><Number>1</Number><Start>2026-03-02T08:00:00</Start></Baseline>')}
</Tasks>
<Resources>
  <Resource><UID>0</UID><ID>0</ID><Name>Niet toegekend</Name><Type>1</Type></Resource>
  <Resource><UID>1</UID><ID>1</ID><Name>Timmerman</Name><Type>1</Type><StandardRate>50</StandardRate>
    <OvertimeRate>75</OvertimeRate><Notes>Alleen ochtenden</Notes>
    <ExtendedAttribute><FieldID>205520904</FieldID><Value>Ploeg A</Value></ExtendedAttribute></Resource>
  <Resource><UID>2</UID><ID>2</ID><Name>Kraan</Name><Type>1</Type><StandardRate>120</StandardRate>
    <Rates><Rate><RatesFrom>1984-01-01T00:00:00</RatesFrom><RatesTo>2049-12-31T23:59:00</RatesTo><RateTable>0</RateTable><StandardRate>120</StandardRate></Rate>
      <Rate><RatesFrom>1984-01-01T00:00:00</RatesFrom><RatesTo>2049-12-31T23:59:00</RatesTo><RateTable>1</RateTable><StandardRate>150</StandardRate></Rate></Rates></Resource>
</Resources>
<Assignments>
  <Assignment><UID>1</UID><TaskUID>1</TaskUID><ResourceUID>1</ResourceUID><Units>1</Units><Notes>Met ploeg A</Notes>
    <HyperlinkAddress>https://example.org/ploeg</HyperlinkAddress></Assignment>
</Assignments>`);

/** Wat de lezer wél overneemt: taakaantekening, baseline 0, standaardtarief, een kalender; plus
 *  lege of nul-waarden in de verliescategorieën. */
const CLEAN = wrap(`<Tasks>
  ${task(1, 'Fundering', `<Notes>Taakaantekening komt mee</Notes>${baseline(0)}<FixedCost>0</FixedCost><Manual>0</Manual>
    <LevelingDelay>0</LevelingDelay><Active>1</Active><IsSubproject>0</IsSubproject><ExternalTask>0</ExternalTask><Hyperlink></Hyperlink>
    <Baseline><Number>1</Number></Baseline>`)}
  ${task(2, 'Metselwerk', '<PredecessorLink><PredecessorUID>1</PredecessorUID><Type>1</Type></PredecessorLink>')}
</Tasks>
<Resources>
  <Resource><UID>1</UID><ID>1</ID><Name>Timmerman</Name><Type>1</Type><StandardRate>50</StandardRate><OvertimeRate>0</OvertimeRate><CostPerUse>0</CostPerUse>
    <Rates><Rate><RatesFrom>1984-01-01T00:00:00</RatesFrom><RatesTo>2049-12-31T23:59:00</RatesTo><RateTable>0</RateTable><StandardRate>50</StandardRate></Rate>
      <Rate><RatesFrom>1984-01-01T00:00:00</RatesFrom><RatesTo>2049-12-31T23:59:00</RatesTo><RateTable>1</RateTable><StandardRate>0</StandardRate></Rate></Rates></Resource>
</Resources>
<Assignments><Assignment><UID>1</UID><TaskUID>1</TaskUID><ResourceUID>1</ResourceUID><Units>1</Units></Assignment></Assignments>`);

async function open(name: string, text: string): Promise<OpenedImport> {
  const parsed = await parseOpenedFile({ name, text });
  S().newProject();
  useAppStore.setState(st => { st.ui.notifications = []; });
  S().applyOpenedImport(parsed, { filePath: null, recompute: true, fit: false, linkedOpen: true });
  return parsed;
}
const resultsOf = (parsed: OpenedImport) => isMultiDocumentImport(parsed) ? parsed.results : [parsed];

async function main(): Promise<void> {
  // (1) Elke categorie: de telling uit de lezer.
  let parsed = await open('verslag.xml', LOSSY);
  const result = activeImportResult(parsed);
  eq('1a vier taken ingelezen (ook subproject, externe en inactieve taak)', result.tasks.map(t => t.name),
    ['Fundering', 'Deelproject installaties', 'Oplevering (extern)', 'Reserve']);
  eq('1b verslag', result.msProjectReport, {
    format: 'mspdi', baselines: 2, baselineWorkCost: 0, assignmentBaselineDates: 0, customFields: 1, notes: 2, hyperlinks: 2, fixedCosts: 1, resourceRates: 2,
    subprojects: 1, externalTasks: 1, manualTasks: 1, manualScheduleTexts: 0, levelingDelays: 1, inactiveTasks: 1,
  });
  // Wat de lezer wél overneemt, telt niet: de taakaantekening, baseline 0 en het standaardtarief.
  eq('Tekstvelden zonder alias blijven beschikbaar', S().customFieldDefs.map(def => [def.name, S().tasks[0].customFields?.[def.id]]),
    [['Text1', 'Kavel 3'], ['Text2', 'Noord']]);
  eq('1c taakaantekening overgenomen', result.tasks[0]?.description, 'Taakaantekening komt mee');
  eq('1d baseline 0 overgenomen', result.baselines?.length, 1);
  eq('1e standaardtarief overgenomen', result.resources.map(r => r.costPerHour), [undefined, 50, 120]);
  eq('1f handmatige taak is automatisch gepland ingelezen', result.tasks[0]?.manuallyScheduled, undefined);

  // (2) Eén melding, met per categorie een regel; geen rekenprofielregel (MSPDI opent als OPS).
  const notices = S().ui.notifications.filter(n => n.messageKey === 'notifications.msProjectImportLoss');
  eq('2a één verslag', notices.length, 1);
  const notice = notices[0];
  eq('2b regels', notice?.detailLines?.filter(l => l.messageKey !== 'notifications.importDatesAsRecorded')
    .map(l => [l.messageKey, l.params?.count]), [
    ['notifications.msProjectLostSubprojects', 1],
    ['notifications.msProjectLostExternalTasks', 1],
    ['notifications.msProjectLostInactiveTasks', 1],
    ['notifications.msProjectLostManualTasks', 1],
    ['notifications.msProjectLostLevelingDelays', 1],
    ['notifications.msProjectLostExtraBaselines', 2],
    ['notifications.msProjectLostCustomFields', 1],
    ['notifications.msProjectLostNotes', 2],
    ['notifications.msProjectLostHyperlinks', 2],
    ['notifications.msProjectLostFixedCosts', 1],
    ['notifications.msProjectLostResourceRates', 2],
  ]);
  eq('2c info, blijft staan, gids', [notice?.severity, notice?.sticky, notice?.helpArticleId], ['info', true, 'howto-mpp-openen']);

  // (3) Schoon bestand: geen verslag, geen melding.
  parsed = await open('schoon.xml', CLEAN);
  eq('3a geen verslag', activeImportResult(parsed).msProjectReport, undefined);
  eq('3b geen melding', msProjectImportNotice(resultsOf(parsed)), undefined);
  eq('3c geen verslag in de store', S().ui.notifications.some(n => n.messageKey === 'notifications.msProjectImportLoss'), false);

  // (4) Een bestand dat de app zelf schreef: haar transportvelden (duureenheid, soort mijlpaal,
  //     eigen taaktype) zijn geen verloren eigen velden.
  const own = readMSPDI(CLEAN);
  const customTaskTypes = [{ id: 'ctt-1', name: 'Keuring', color: '#0D9488' }];
  own.tasks[0]!.customTaskTypeId = 'ctt-1';
  own.tasks[0]!.taskType = 'USERDEFINED';
  own.tasks[1]!.isMilestone = true;
  own.tasks[1]!.milestoneKind = 'FINISH';
  const written = writeMSPDI(own.project, own.calendar, own.tasks, own.sequences, own.resources, own.assignments,
    own.resourceCalendars ?? [], own.baselines ?? [], own.activeBaselineId ?? null, customTaskTypes);
  eq('4a de app schrijft haar eigen velden', ['188744016', '188744015', '188743731'].map(id => written.includes(`<FieldID>${id}</FieldID>`)), [true, true, true]);
  const reread = readMSPDI(written);
  eq('4b eigen taaktype teruggelezen', reread.tasks[0]?.customTaskTypeId, 'ctt-1');
  eq('4c geen verslag bij een eigen bestand', reread.msProjectReport, undefined);

  const declared = readMSPDI(written.replace('<ExtendedAttributes>', '<ExtendedAttributes>'
    + '<ExtendedAttribute><FieldID>188743731</FieldID><FieldName>Text1</FieldName></ExtendedAttribute>'));
  eq('Een gewone Text1-declaratie laat de eigen werksoort intact',
    [declared.tasks[0]?.customTaskTypeId, declared.customFieldDefs?.length ?? 0], ['ctt-1', 0]);

  const aliased = readMSPDI(written.replace('<ExtendedAttributes>', '<ExtendedAttributes>'
    + '<ExtendedAttribute><FieldID>188743731</FieldID><FieldName>Text1</FieldName><Alias>Memo</Alias></ExtendedAttribute>')
    .replace('</Tasks>', task(57, 'Andere taak', '<ExtendedAttribute><FieldID>188743731</FieldID><Value>001</Value></ExtendedAttribute>') + '</Tasks>'));
  const memo = aliased.customFieldDefs?.find(def => def.name === 'Memo');
  eq('Text1 met alias bevat per taak een werksoort of gewone tekst',
    [aliased.tasks[0].customTaskTypeId, aliased.tasks[0].customFields, memo && aliased.tasks.at(-1)?.customFields?.[memo.id]],
    ['ctt-1', undefined, '001']);

  const texts = readMSPDI(wrap(`<ExtendedAttributes>
    <ExtendedAttribute><FieldID>188743731</FieldID><FieldName>Text1</FieldName><Alias>Projectnummer</Alias></ExtendedAttribute>
    <ExtendedAttribute><FieldID>188743737</FieldID><FieldName>Text3</FieldName><Alias>Wie &amp; wat</Alias></ExtendedAttribute>
    <ExtendedAttribute><FieldID>188744016</FieldID><FieldName>Text30</FieldName><Alias>Uitvoerder</Alias></ExtendedAttribute>
    <ExtendedAttribute><FieldID>188743740</FieldID><FieldName>Text4</FieldName><Alias>projectnummer</Alias></ExtendedAttribute>
  </ExtendedAttributes><Tasks>${task(1, 'Montage', `<ExtendedAttribute><FieldID>188743731</FieldID><Value>0012</Value></ExtendedAttribute>
    <ExtendedAttribute><FieldID>188743737</FieldID><Value>  Ploeg &amp; kraan  </Value></ExtendedAttribute>
    <ExtendedAttribute><FieldID>188744016</FieldID><Value>days</Value></ExtendedAttribute>
    <ExtendedAttribute><FieldID>188743740</FieldID><Value>001&amp;&#13;\n002</Value></ExtendedAttribute>`)}</Tasks>`));
  const fields = (doc: ReturnType<typeof readMSPDI>) => (doc.customFieldDefs ?? []).map(def => [def.name, doc.tasks[0]?.customFields?.[def.id]]);
  const expected = [['Projectnummer', '0012'], ['Wie & wat', '  Ploeg & kraan  '], ['Uitvoerder', 'days'], ['projectnummer', '001&\r\n002']];
  eq('Tekst uit Text1, Text3 en Text30 gebruikt de namen uit het bestand', fields(texts), expected);
  eq('Een gewone tekst in Text30 verandert de eenheid niet', texts.tasks[0].time.durationUnit, readMSPDI(wrap(`<Tasks>${task(1, 'Montage')}</Tasks>`)).tasks[0].time.durationUnit);
  eq('Een ingelezen tekstveld telt niet als verlies', texts.msProjectReport, undefined);
  texts.tasks[0].customTaskTypeId = 'ctt-1';
  texts.tasks[0].taskType = 'USERDEFINED';
  const restored = readMSPDI(writeMSPDI(texts.project, texts.calendar, texts.tasks, [], [], [], [], [], null, customTaskTypes, texts.customFieldDefs).replace(/\r\n?/g, '\n'));
  eq('Werksoort en tekstvelden kunnen samen terug naar MS Project', fields(restored), expected);
  eq('Ook de werksoort blijft behouden', restored.tasks[0]?.customTaskTypeId, 'ctt-1');
  eq('Ook na heropenen geen onterechte melding over eigen velden', restored.msProjectReport, undefined);

  // (6) Regressies uit de review van #392.
  const only = (inner: string) => readMSPDI(wrap(`<Tasks>${task(1, 'Fundering', inner)}</Tasks>`)).msProjectReport;
  // 6a/6b Overzichtscode en opzoekwaarde: MSPDI bewaart ze zonder `<Value>`; de lezer leest ze niet.
  eq('6a alleen een ingevulde overzichtscode', only(`<OutlineCode><FieldID>188744096</FieldID><ValueID>1</ValueID>
    <ValueGUID>47FA4ABF-2BDE-4397-8F4A-D44F2E2B1ACD</ValueGUID></OutlineCode>`)?.customFields, 1);
  eq('6b alleen een opzoekwaarde (ValueID, geen Value)', only(`<ExtendedAttribute><FieldID>188743734</FieldID><ValueID>3</ValueID></ExtendedAttribute>`)?.customFields, 1);
  // 6c Baseline 0 komt mee met datums en duur, niet met werk en kosten.
  const workCost = only(`<Baseline><Number>0</Number><Start>2026-03-02T08:00:00</Start><Finish>2026-03-03T17:00:00</Finish>
    <Duration>PT16H0M0S</Duration><Work>PT80H0M0S</Work><Cost>25000</Cost></Baseline>`);
  eq('6c baseline 0 met werk en kosten', [workCost?.baselines, workCost?.baselineWorkCost], [0, 1]);
  eq('6c2 baseline 0 met nul-werk en nul-kosten: niets verloren', only(`<Baseline><Number>0</Number><Start>2026-03-02T08:00:00</Start>
    <Work>PT0H0M0S</Work><Cost>0</Cost></Baseline>`), undefined);
  // 6d Baselines op toewijzingen en resources.
  const onAssignment = readMSPDI(wrap(`<Tasks>${task(1, 'Fundering')}</Tasks>
    <Resources><Resource><UID>1</UID><ID>1</ID><Name>Timmerman</Name><Type>1</Type>
      <Baseline><Number>0</Number><Work>PT16H0M0S</Work></Baseline></Resource></Resources>
    <Assignments><Assignment><UID>1</UID><TaskUID>1</TaskUID><ResourceUID>1</ResourceUID><Units>1</Units>
      <Baseline><Number>1</Number><Start>2026-03-02T08:00:00</Start><Work>PT16H0M0S</Work></Baseline></Assignment></Assignments>`)).msProjectReport;
  eq('6d baseline 1 op een toewijzing, baseline 0-werk op een resource', [onAssignment?.baselines, onAssignment?.baselineWorkCost], [1, 1]);
  // 6f/6g Baseline 0-datums van een toewijzing (review ronde 2): de app bewaart alleen de taakbaseline.
  //       Gelijk aan de taak ⇒ niets verloren; afwijkend ⇒ een eigen regel.
  const assignmentBaseline = (start: string, finish: string,
    { taskNumber = '0', assignmentNumber = '0', taskUid = '1' }:
      { taskNumber?: string; assignmentNumber?: string; taskUid?: string } = {}) =>
    readMSPDI(wrap(`<Tasks>${task(1, 'Fundering', `<Baseline><Number>${taskNumber}</Number>
      <Start>2026-03-02T08:00:00</Start><Finish>2026-03-03T17:00:00</Finish><Duration>PT16H0M0S</Duration></Baseline>`)}</Tasks>
    <Resources><Resource><UID>1</UID><ID>1</ID><Name>Kraan</Name><Type>1</Type></Resource></Resources>
    <Assignments><Assignment><UID>1</UID><TaskUID>${taskUid}</TaskUID><ResourceUID>1</ResourceUID><Units>1</Units>
      <Baseline><Number>${assignmentNumber}</Number><Start>${start}</Start><Finish>${finish}</Finish></Baseline></Assignment></Assignments>`));
  const same = assignmentBaseline('2026-03-02T08:00:00', '2026-03-03T17:00:00');
  eq('6f toewijzingsbaseline gelijk aan de taak: geen verslag', [same.assignments.length, same.msProjectReport], [1, undefined]);
  const differs = assignmentBaseline('2026-03-02T08:00:00', '2026-03-05T17:00:00');
  eq('6g toewijzingsbaseline wijkt af: eigen telling', [differs.msProjectReport?.assignmentBaselineDates, differs.msProjectReport?.baselines,
    differs.msProjectReport?.baselineWorkCost], [1, 0, 0]);
  eq('6g2 eigen regel in de melding', msProjectImportNotice([differs])?.detailLines?.map(l => [l.messageKey, l.params?.count]),
    [['notifications.msProjectLostAssignmentBaselineDates', 1]]);

  // 6h/6i Tijdzones (review ronde 3): de lezer bewaart de WANDKLOKDATUM (`parseMSPDate`: de eerste
  //       tien tekens), dus de vergelijking ook — niet het absolute tijdstip, en los van de
  //       systeemtijdzone (de check draait mee in de tijdzonematrix van run.sh).
  const zoned = (taskStart: string, assignmentStart: string) => readMSPDI(wrap(`<Tasks>${task(1, 'Fundering', `<Baseline><Number>0</Number>
      <Start>${taskStart}</Start><Finish>2026-03-05T17:00:00</Finish></Baseline>`)}</Tasks>
    <Resources><Resource><UID>1</UID><ID>1</ID><Name>Kraan</Name><Type>1</Type></Resource></Resources>
    <Assignments><Assignment><UID>1</UID><TaskUID>1</TaskUID><ResourceUID>1</ResourceUID><Units>1</Units>
      <Baseline><Number>0</Number><Start>${assignmentStart}</Start><Finish>2026-03-05T17:00:00</Finish></Baseline></Assignment></Assignments>`)).msProjectReport;
  eq('6h zelfde tijdstip, andere wandklokdatum: verloren datum gemeld',
    zoned('2026-03-02T23:00:00Z', '2026-03-03T00:00:00+01:00')?.assignmentBaselineDates, 1);
  eq('6i zelfde wandklokdatum, andere zone-aanduiding: niets verloren',
    zoned('2026-03-02T08:00:00', '2026-03-02T08:00:00Z'), undefined);

  // 6j–6l Tijdstip (review ronde 4 en 5). Een urentaak (tijden buiten het dag-anker ⇒ uurkalender, zoals
  //       de lezer beslist met `hourModeCalIds`) leest haar baseline met tijd in, net als haar eigen
  //       datums (orkestratorbesluit fixronde 5: de oorzaak oplossen in plaats van het verlies melden).
  const hourTask = (uid: number, start: string, finish: string, extra = '') => `<Task><UID>${uid}</UID><ID>${uid}</ID><Name>Taak ${uid}</Name>
    <OutlineLevel>1</OutlineLevel><Start>2026-03-02T09:00:00</Start><Finish>2026-03-02T12:00:00</Finish><Duration>PT3H0M0S</Duration>
    <Baseline><Number>0</Number><Start>${start}</Start><Finish>${finish}</Finish><Duration>PT3H0M0S</Duration></Baseline>${extra}</Task>`;
  const withAssignment = (tasksXml: string, start: string, finish: string) => readMSPDI(wrap(`<Tasks>${tasksXml}</Tasks>
    <Resources><Resource><UID>1</UID><ID>1</ID><Name>Kraan</Name><Type>1</Type></Resource></Resources>
    <Assignments><Assignment><UID>1</UID><TaskUID>1</TaskUID><ResourceUID>1</ResourceUID><Units>1</Units>
      <Baseline><Number>0</Number><Start>${start}</Start><Finish>${finish}</Finish></Baseline></Assignment></Assignments>`));
  const baselineDates = (r: { baselines?: { tasks: { start: string; finish: string }[] }[] }) =>
    r.baselines?.[0]?.tasks.map(t => [t.start, t.finish]);
  // 6j Zelfde dag, ander tijdstip: de toewijzing wijkt af van de taak (toewijzingsbaselines bewaart de app niet).
  const sameDay = withAssignment(hourTask(1, '2026-03-02T09:00:00', '2026-03-02T12:00:00'), '2026-03-02T10:00:00', '2026-03-02T11:00:00');
  eq('6j urentaak 09–12, toewijzing 10–11 op dezelfde dag: afwijking gemeld', sameDay.msProjectReport?.assignmentBaselineDates, 1);
  eq('6j2 toewijzing gelijk aan de taak, ook in tijd: geen verslag',
    withAssignment(hourTask(1, '2026-03-02T09:00:00', '2026-03-02T12:00:00'), '2026-03-02T09:00:00', '2026-03-02T12:00:00').msProjectReport, undefined);
  // 6k Twee urentaken met verschillende baselinetijden op dezelfde dag: elk haar eigen tijden, geen verslag.
  const hourBaselines = readMSPDI(wrap(`<Tasks>${hourTask(1, '2026-03-02T09:00:00', '2026-03-02T12:00:00')}
    ${hourTask(2, '2026-03-02T11:00:00', '2026-03-02T14:00:00')}</Tasks>`));
  eq('6k urentaken ingelezen in uurmodus', hourBaselines.tasks.map(t => t.time.durationUnit), ['hours', 'hours']);
  eq('6k2 baselines met hun tijden', baselineDates(hourBaselines),
    [['2026-03-02T09:00', '2026-03-02T12:00'], ['2026-03-02T11:00', '2026-03-02T14:00']]);
  eq('6k3 geen verslag', hourBaselines.msProjectReport, undefined);
  // 6l T15 maakt de taak urenmaat. Sinds F5b (I8) houdt de baseline in een bestand zonder OPS-markering zijn
  //    echte tijd, ook op de scalaire kalender (vóór F5b: alleen de datum).
  const dayTask = (start: string, finish: string) => readMSPDI(wrap(`<Tasks><Task><UID>1</UID><ID>1</ID><Name>Dag</Name>
    <OutlineLevel>1</OutlineLevel><Start>2026-03-02T08:00:00</Start><Finish>2026-03-03T08:00:00</Finish><Duration>PT16H0M0S</Duration>
    <Baseline><Number>0</Number><Start>${start}</Start><Finish>${finish}</Finish><Duration>PT16H0M0S</Duration></Baseline></Task></Tasks>`));
  const day0817 = dayTask('2026-03-02T08:00:00', '2026-03-03T17:00:00');
  eq('6l urentaak op scalaire kalender met baseline 08:00–17:00: met tijd, geen verslag',
    [day0817.tasks[0]?.time.durationUnit, baselineDates(day0817), day0817.msProjectReport], ['hours', [['2026-03-02T08:00', '2026-03-03T17:00']], undefined]);
  eq('6l2 dagtaak met baseline 09:00–12:00: met tijd, geen verslag',
    (r => [baselineDates(r), r.msProjectReport])(dayTask('2026-03-02T09:00:00', '2026-03-02T12:00:00')), [[['2026-03-02T09:00', '2026-03-02T12:00']], undefined]);
  // 6l3 Het scenario van review ronde 5: urentaak nu 09:00–12:00, baseline 08:00–17:00 op dezelfde dag.
  //     Ingelezen met tijd; na herexport staat er weer 08:00–17:00 (niet 08:00–08:00).
  const review5 = readMSPDI(wrap(`<Tasks>${hourTask(1, '2026-03-02T08:00:00', '2026-03-02T17:00:00')}</Tasks>`));
  eq('6l3 baseline 08:00–17:00 met tijd ingelezen, geen verslag',
    [review5.tasks[0]?.time.durationUnit, baselineDates(review5), review5.msProjectReport], ['hours', [['2026-03-02T08:00', '2026-03-02T17:00']], undefined]);
  const review5Xml = writeMSPDI(review5.project, review5.calendar, review5.tasks, review5.sequences, review5.resources, review5.assignments,
    review5.resourceCalendars ?? [], review5.baselines ?? [], review5.activeBaselineId ?? null);
  const exported = /<Baseline>\s*<Number>0<\/Number>\s*<Start>([^<]*)<\/Start>\s*<Finish>([^<]*)<\/Finish>/.exec(review5Xml);
  eq('6l4 herexport: baseline 08:00–17:00', exported?.slice(1), ['2026-03-02T08:00:00', '2026-03-02T17:00:00']);
  eq('6l5 herexport leest identiek terug', baselineDates(readMSPDI(review5Xml)), baselineDates(review5));
  // 6m/6n VERVOLG 12: onleesbare datumtekst telt als ontbrekend, niet als afwijking.
  eq('6m toewijzing met NA: geen afwijking', assignmentBaseline('NA', 'NA').msProjectReport, undefined);
  eq('6n toewijzing met een niet-bestaande datum: geen afwijking',
    assignmentBaseline('2026-02-30T10:00:00', '2026-03-03T17:00:00').msProjectReport, undefined);

  // 6e De baselinezin beweert niets over Baseline 0.
  for (const loc of ['nl', 'en']) {
    const json = JSON.parse(readFileSync(new URL(`../../src/i18n/locales/${loc}/common.json`, import.meta.url), 'utf8')) as { notifications: Record<string, string> };
    eq(`6e ${loc}: baselinezin noemt Baseline 0 niet`, ['msProjectLostExtraBaselines_one', 'msProjectLostExtraBaselines_other']
      .map(key => json.notifications[key]?.includes('Baseline 0')), [false, false]);
  }

  const rate = (fields: string, table = '<RateTable>0</RateTable>') =>
    `<Rate>${table}<StandardRate>50</StandardRate>${fields}</Rate>`;
  const rateCases: { label: string; rates: string; resourceFields?: string; lost: number }[] = [
    { label: 'alleen overwerktarief', rates: rate('<OvertimeRate>75</OvertimeRate>'), lost: 1 },
    { label: 'alleen gebruikskosten', rates: rate('<CostPerUse>20</CostPerUse>'), lost: 1 },
    { label: 'beide velden', rates: rate('<OvertimeRate>75</OvertimeRate><CostPerUse>20</CostPerUse>'), lost: 1 },
    { label: 'zonder RateTable is tabel A', rates: rate('<OvertimeRate>75</OvertimeRate>', ''), lost: 1 },
    { label: 'nulwaarden', rates: rate('<OvertimeRate>0.00</OvertimeRate><CostPerUse>0.00</CostPerUse>'), lost: 0 },
    { label: 'alleen standaardtarief', rates: rate(''), lost: 0 },
    { label: 'direct en genest telt samen één keer', rates: rate('<CostPerUse>20</CostPerUse>'),
      resourceFields: '<OvertimeRate>75</OvertimeRate>', lost: 1 },
    { label: 'meerdere records in tabel A', rates: rate('') + rate(''), lost: 1 },
    { label: 'andere tarieftabel', rates: rate('<CostPerUse>20</CostPerUse>', '<RateTable>1</RateTable>'), lost: 1 },
  ];
  for (const { label, rates, resourceFields = '', lost } of rateCases) {
    const r = readMSPDI(wrap(`<Tasks>${task(1, 'Fundering')}</Tasks>
      <Resources><Resource><UID>1</UID><ID>1</ID><Name>Kraan</Name><Type>1</Type><StandardRate>50</StandardRate>
        ${resourceFields}<Rates>${rates}</Rates></Resource></Resources>`));
    eq(`7 ${label}: tarief en telling`, [r.resources[0]?.costPerHour, r.msProjectReport?.resourceRates ?? 0], [50, lost]);
    eq(`7 ${label}: alleen de bestaande tariefmelding`,
      msProjectImportNotice([r])?.detailLines?.map(l => [l.messageKey, l.params?.count]),
      lost ? [['notifications.msProjectLostResourceRates', lost]] : undefined);
  }

  const numericCases = [
    { label: 'baselinenummer van de taak', taskNumber: '00' },
    { label: 'baselinenummer van de toewijzing', assignmentNumber: '00' },
    { label: 'taakverwijzing', taskUid: '01' },
    { label: 'alle drie met witruimte', taskNumber: ' 00 ', assignmentNumber: ' 00 ', taskUid: ' 01 ' },
    { label: 'expliciet positief teken', taskNumber: '+0', assignmentNumber: '+0', taskUid: '+1' },
  ];
  for (const values of numericCases) {
    const equal = assignmentBaseline('2026-03-02T08:00:00', '2026-03-03T17:00:00', values);
    eq(`8 ${values.label}: koppeling en taakbaseline behouden`,
      [equal.assignments.length, equal.assignments[0]?.taskId === equal.tasks[0]?.id,
        equal.baselines?.[0]?.tasks[0]?.taskId === equal.tasks[0]?.id], [1, true, true]);
    eq(`8 ${values.label}: gelijke baseline geeft geen verslag`, equal.msProjectReport, undefined);
    const different = assignmentBaseline('2026-03-02T08:00:00', '2026-03-05T17:00:00', values);
    eq(`8 ${values.label}: afwijking blijft gemeld`,
      msProjectImportNotice([different])?.detailLines?.map(l => [l.messageKey, l.params?.count]),
      [['notifications.msProjectLostAssignmentBaselineDates', 1]]);
  }
  for (const assignmentNumber of ['', 'NA']) {
    eq(`8 onleesbaar baselinenummer ${JSON.stringify(assignmentNumber)} wordt geen Baseline 0`,
      assignmentBaseline('2026-03-02T08:00:00', '2026-03-05T17:00:00', { assignmentNumber }).msProjectReport, undefined);
  }

  for (const rule of ['FIXED_WORK', 'FIXED_RATE'] as const) {
    for (const [label, type, flag, expected, rawAmount, amount] of [
      ['werk', 1, '0', 'LABOR', '1250.50', undefined],
      ['materiaal', 0, 'false', 'MATERIAL', '1250.50', undefined],
      ['kosten', 0, '1', 'COST', '1250.50', 1250.5],
      ['kosten met werkcode', 1, 'true', 'COST', '0', 0],
      ['kosten zonder huidig bedrag', 0, 'true', 'COST', '', undefined],
      ['kosten met ongeldige hexadecimale tekst', 0, '1', 'COST', '0x10', undefined],
      ['kosten met ongeldige exponent', 0, '1', 'COST', '1e2', undefined],
    ] as const) {
      const currentCost = rawAmount ? `<Cost>${rawAmount}</Cost>` : '';
      const xml = wrap(`<Tasks>${task(1, 'Bekisting')}</Tasks>
        <Resources><Resource><UID>1</UID><ID>1</ID><Name>Bron</Name><Type>${type}</Type>
          <IsCostResource>${flag}</IsCostResource></Resource></Resources>
        <Assignments><Assignment><UID>1</UID><TaskUID>1</TaskUID><ResourceUID>1</ResourceUID>
          <Units>0.5</Units><Work>PT8H0M0S</Work>${currentCost}
          <Baseline><Number>0</Number><Cost>800</Cost></Baseline>
        </Assignment></Assignments>`);
      await open('kostenresource.xml', xml);
      const t = S().tasks.find(row => row.name === 'Bekisting')!;
      const a = S().assignments.find(row => row.taskId === t.id)!;
      const resource = S().resources.find(r => r.id === a.resourceId);
      eq(`441 ${rule}/${label}: type en actueel bedrag na openen`, [resource?.type, a.costAmount], [expected, amount]);
      S().setTaskWorkRule(t.id, rule);
      S().runCPM();
      const scheduled = () => {
        const row = S().tasks.find(x => x.id === t.id)!;
        return [row.time.durationMinutes, row.time.earlyFinish];
      };
      const before = scheduled();
      S().setAssignmentWork(a.id, 300);
      S().runCPM();
      const current = () => S().assignments.find(x => x.id === a.id)!;
      if (expected === 'COST') {
        eq(`441 ${rule}/${label}: werkbewerking verandert planning of werk niet`,
          [scheduled(), current().remainingWorkMinutes, current().unitsPerDay], [before, undefined, 1]);
        S().setAssignmentCost(a.id, 800);
        eq(`441 ${rule}/${label}: bedrag wel wijzigbaar`, current().costAmount, 800);
        S().undo();
        eq(`441 ${rule}/${label}: undo herstelt het ingelezen bedrag`, current().costAmount, amount);
        if (rule === 'FIXED_WORK' && label === 'kosten') {
          const reopened = activeImportResult(await open('kostenimport.ifc', writeIFC(buildWriteIFCInput(S(), 'planOnly'))));
          const savedCost = reopened.resources.find(r => r.name === 'Bron');
          const savedAssignment = reopened.assignments.find(row => row.resourceId === savedCost?.id);
          eq('441 IFC opslaan en openen behoudt kostentype en bedrag', [savedCost?.type, savedAssignment?.costAmount], ['COST', 1250.5]);
        }
      } else {
        eq(`441 ${rule}/${label}: gewone werkbewerking blijft beschikbaar`, current().remainingWorkMinutes, 300);
        eq(`441 ${rule}/${label}: alleen werk stuurt de duur`,
          (scheduled()[0] as number) === before[0], expected === 'MATERIAL');
      }
    }
  }

  const invalidDuplicate = wrap(`<Tasks>${task(1, 'Bekisting')}</Tasks>
    <Resources>
      <Resource><UID>1</UID><ID>1</ID><Name>Voorgaande bron</Name><Type>0</Type><IsCostResource>1</IsCostResource></Resource>
      <Resource><UID>1</UID><ID>2</ID><Name>Timmerman</Name><Type>1</Type></Resource>
    </Resources>
    <Assignments><Assignment><UID>1</UID><TaskUID>1</TaskUID><ResourceUID>1</ResourceUID>
      <Units>0.5</Units><Work>PT8H0M0S</Work><Cost>1250.50</Cost>
    </Assignment></Assignments>`);
  await open('dubbele-resource.xml', invalidDuplicate);
  const assigned = S().assignments[0]!;
  const linkedResource = S().resources.find(r => r.id === assigned.resourceId);
  eq('441 dubbele UID: koppeling en interpretatie verwijzen naar dezelfde werkresource',
    [linkedResource?.name, linkedResource?.type, assigned.unitsPerDay, assigned.costAmount],
    ['Timmerman', 'LABOR', 0.5, undefined]);

  const budget = wrap(`<Tasks>
    <Task><UID>0</UID><ID>0</ID><Name>Projectbudget</Name><OutlineLevel>0</OutlineLevel></Task>
    ${task(1, 'Bekisting')}
  </Tasks><Resources>
    <Resource><UID>2</UID><ID>2</ID><Name>Budgetkosten</Name><Type>0</Type><IsCostResource>1</IsCostResource><Budget>1</Budget></Resource>
  </Resources><Assignments>
    <Assignment><UID>3</UID><TaskUID>0</TaskUID><ResourceUID>2</ResourceUID><Cost>0</Cost><BudgetCost>0</BudgetCost></Assignment>
    <Assignment><UID>4</UID><TaskUID>0</TaskUID><ResourceUID>2</ResourceUID><Cost>0</Cost><BudgetCost>9600</BudgetCost></Assignment>
  </Assignments>`);
  const budgetResult = activeImportResult(await open('budget.xml', budget));
  eq('441 projectbudget: niet vermengen met gewone bedragen of taken',
    [budgetResult.tasks.length, budgetResult.assignments.length], [1, 0]);
  eq('441 projectbudget: alleen het niet-nulbedrag komt in het openingsverslag',
    msProjectImportNotice([budgetResult])?.detailLines?.map(line => [line.messageKey, line.params?.count]),
    [['notifications.msProjectLostBudgetCosts', 1]]);
  eq('441 projectbudget: op het scherm dezelfde melding',
    S().ui.notifications.find(n => n.messageKey === 'notifications.msProjectImportLoss')?.detailLines
      ?.filter(line => line.messageKey !== 'notifications.importDatesAsRecorded')
      .map(line => [line.messageKey, line.params?.count]),
    [['notifications.msProjectLostBudgetCosts', 1]]);

  const phaseCost = wrap(`<Tasks>${task(1, 'Ruwbouw', '<Summary>1</Summary>')}
    ${task(2, 'Bekisting').replace('<OutlineLevel>1<', '<OutlineLevel>2<')}</Tasks>
    <Resources><Resource><UID>1</UID><ID>1</ID><Name>Leges</Name><Type>1</Type><IsCostResource>1</IsCostResource></Resource></Resources>
    <Assignments>
      <Assignment><UID>1</UID><TaskUID>1</TaskUID><ResourceUID>1</ResourceUID><Cost>1250.50</Cost></Assignment>
      <Assignment><UID>2</UID><TaskUID>2</TaskUID><ResourceUID>1</ResourceUID><Cost>100</Cost></Assignment>
    </Assignments>`);
  const phaseResult = activeImportResult(await open('fasekosten.xml', phaseCost));
  eq('kosten op een samenvattingstaak: het openingsverslag zegt dat ze niet meetellen',
    msProjectImportNotice([phaseResult])?.detailLines?.map(line => [line.messageKey, line.params?.count]),
    [['notifications.msProjectUncountedSummaryAssignments', 1]]);
  eq('kosten op een samenvattingstaak: het resourcetotaal volgt de rapporten',
    [Object.values(resourceCostTotals(S().resources, S().assignments, undefined, S().tasks)),
      computeTaskCosts(S(), resolveConventions(undefined)).total], [[100], 100]);

  // (5) De sleutels bestaan in nl en en (geen lege toast).
  for (const loc of ['nl', 'en']) {
    const json = JSON.parse(readFileSync(new URL(`../../src/i18n/locales/${loc}/common.json`, import.meta.url), 'utf8')) as { notifications: Record<string, string> };
    for (const key of ['msProjectImportLoss', 'msProjectLostBaselineWorkCost_one', 'msProjectLostBaselineWorkCost_other', 'msProjectLostAssignmentBaselineDates_one', 'msProjectLostAssignmentBaselineDates_other', 'msProjectLostExtraBaselines_one', 'msProjectLostExtraBaselines_other',
      'msProjectLostManualTasks_one', 'msProjectLostManualTasks_other', 'msProjectLostInactiveTasks_one', 'msProjectLostInactiveTasks_other']) {
      eq(`5 ${loc}: ${key}`, typeof json.notifications[key], 'string');
    }
  }
  checkVoltooid();
}

await main().then(() => {
  if (fails.length > 0) {
    for (const f of fails) console.log(`XX  mspdi-open-notice: ${f}`);
    process.exitCode = 1;
  } else {
    console.log(`OK  mspdi-open-notice: ${checks} controles groen`);
  }
}, (e: unknown) => {
  console.log(`XX  mspdi-open-notice: uitzondering ${(e as Error).stack}`);
  process.exitCode = 1;
});
