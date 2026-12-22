import { buildTaskRelationIndex, taskRelations } from '@/engine/taskGrid/relationIndex';
import {
  buildRelationCellItems,
  buildTaskRelationAnalysisItems,
  normalizeRelationTokenSources,
  parseRelationCellText,
  relationCellClipboardText,
  relationCellText,
  relationDrivingText,
  relationFreeFloatText,
  relationTaskOptions,
  relationWarningsText,
} from '@/engine/taskGrid/relationCell';
import { planRelationSet, type ParsedInternalRelationToken } from '@/engine/taskGrid/relationPlan';
import type { Sequence } from '@/types/sequence';
import type { ExternalLink, Task } from '@/types/task';
import type { TaskColumnContext } from '@/types/taskGrid';
import { checkVoltooid } from './checkKit';

const diffs: string[] = [];
let checks = 0;
function eq(label: string, got: unknown, want: unknown): void {
  checks++;
  if (JSON.stringify(got) !== JSON.stringify(want)) {
    diffs.push(`${label}: verwacht ${JSON.stringify(want)}, kreeg ${JSON.stringify(got)}`);
  }
}
function ok(label: string, value: boolean): void { eq(label, value, true); }

function task(id: string, wbsCode: string, name: string, externalLinks?: ExternalLink[]): Task {
  return {
    id, wbsCode, name, parentId: null, childIds: [], externalLinks, isMilestone: false,
    time: { scheduleDuration: 5 },
  } as unknown as Task;
}

const externalLink: ExternalLink = {
  id: 'ext-west', direction: 'predecessor', relType: 'FS', lagDays: 2,
  anchorDate: '2026-08-24', sourceMissing: true,
  sourceRef: {
    projectId: 'west', projectName: 'Project, West', taskId: 'west-foundation',
    taskName: 'Fundering, fase 1', filePath: '/projecten/west.ops',
  },
};
const A = task('A', '1.5', 'Afwerking');
const B = task('B', '1.2', 'Ontgraven');
const C = task('C', '1.4', 'Beton storten');
const D = task('D', '2.1', 'Opleveren', [externalLink]);
const tasks = [A, B, C, D];
const sequences: Sequence[] = [
  { id: 'seq-fs', predecessorId: 'B', successorId: 'D', type: 'FINISH_START', lagDays: 2 },
  { id: 'seq-ss', predecessorId: 'C', successorId: 'D', type: 'START_START', lagDays: 0, lagPercent: 50 },
  { id: 'seq-ff', predecessorId: 'A', successorId: 'D', type: 'FINISH_FINISH', lagDays: -10, lagUnit: 'ELAPSEDTIME' },
];
const relationIndex = buildTaskRelationIndex(tasks, sequences, {
  drivingSequenceIds: ['seq-fs'],
  sequenceFreeFloat: { 'seq-fs': 0, 'seq-ss': 4 },
  truncatedLeadSequenceIds: ['seq-ss'],
  outOfSequenceSequenceIds: ['seq-ff'],
  droppedSequenceIds: ['seq-ss'],
});
const context: TaskColumnContext = {
  projectId: 'project-local',
  tasksById: new Map(tasks.map(item => [item.id, item])),
  relationIndex,
  assignmentsByTaskId: new Map(), resourcesById: new Map(), baselinesById: new Map(),
  scheduleStale: true,
  labelForText: key => key === 'relations.drivingUnknown' ? 'Onbekend' : key,
};

const items = buildRelationCellItems({
  ownerTaskId: D.id,
  direction: 'predecessor',
  entries: taskRelations(relationIndex, D.id, 'predecessor'),
  context,
});

eq('interne en externe labels komen uit hetzelfde readmodel', items.map(item => item.label), [
  '1.2 FS+2d',
  '1.4 SS+50%',
  '1.5 FF-10ed',
  '"Project, West" / "Fundering, fase 1" FS+2d',
]);
eq('celtekst is de zichtbare volledige set', relationCellText(items),
  '1.2 FS+2d; 1.4 SS+50%; 1.5 FF-10ed; "Project, West" / "Fundering, fase 1" FS+2d');
ok('clipboard bewaart voor extern de verliesloze payload', relationCellClipboardText(items).includes('⟦OPS-EXT/1:'));
eq('driving en float komen uit de indexanalyse', items.slice(0, 3).map(item => [item.driving, item.freeFloat]), [
  [true, 0], [false, 4], [false, undefined],
]);
eq('interne waarschuwingen blijven per relatie', items.slice(0, 3).map(item => item.warnings), [
  [], ['dropped', 'truncated-lead'], ['lead-exceeds-duration', 'out-of-sequence'],
]);
ok('lead groter dan voorgangerduur blijft als waarschuwing zichtbaar',
  items[2]?.warnings.includes('lead-exceeds-duration') === true);
eq('ontbrekende externe bron blijft zichtbaar als waarschuwing', items[3]?.warnings, ['source-missing']);
ok('alle items tonen dat de berekening stale is', items.every(item => item.stale));
// Herkomst (keuze 4): het celitem draagt de herkomst van het anker, ook al gaat `parsedToken` door het
// klembordformaat zonder die velden. De tooltip leest haar daar.
{
  const withProvenance: ExternalLink = { ...externalLink, sourceVersion: '12', anchorReadAt: '2026-11-02T14:10:00.000Z',
    sourceRef: { ...externalLink.sourceRef, siteFileId: 'site-1' } };
  const E = task('E', '2.2', 'Inrichten', [withProvenance]);
  const index = buildTaskRelationIndex([E], [], {
    drivingSequenceIds: [], sequenceFreeFloat: {}, truncatedLeadSequenceIds: [], outOfSequenceSequenceIds: [],
  });
  const [item] = buildRelationCellItems({
    ownerTaskId: E.id, direction: 'predecessor', entries: taskRelations(index, E.id, 'predecessor'),
    context: { ...context, tasksById: new Map([[E.id, E]]), relationIndex: index },
  });
  eq('herkomst: het celitem draagt versie, leestijd en site-id',
    [item?.provenance?.sourceVersion, item?.provenance?.anchorReadAt, item?.provenance?.sourceRef.siteFileId],
    ['12', '2026-11-02T14:10:00.000Z', 'site-1']);
  eq('herkomst: het token uit het klembordformaat (v1) draagt haar niet',
    item?.parsedToken.kind === 'external' && 'sourceVersion' in item.parsedToken.external, false);
}

const analysisItems = buildTaskRelationAnalysisItems(D, context);
const warningLabel = (key: string): string => ({
  'relations.warnDropped': 'niet meegerekend',
  'relations.warnTruncatedLead': 'lead afgekapt',
  'relations.warnLeadExceedsDuration': 'lead groter dan voorgangerduur',
  'relations.warnOutOfSequence': 'buiten volgorde',
  'relations.warnSourceMissing': 'bron ontbreekt',
}[key] ?? key);
eq('drivingkolom toont richting en WBS', relationDrivingText(analysisItems, context), '← 1.2');
eq('relationele vrije-spelingkolom toont alle berekende waarden',
  relationFreeFloatText(analysisItems), '← 1.2: 0d; ← 1.4: 4d');
eq('waarschuwingenkolom labelt elke betrokken relatie', relationWarningsText(analysisItems, warningLabel),
  '← 1.4: niet meegerekend, lead afgekapt; ← 1.5: lead groter dan voorgangerduur, buiten volgorde; ← Fundering, fase 1: bron ontbreekt');
eq('RTL keert alleen de betekenisdragende relatiepijlen om', [
  relationDrivingText(analysisItems, { ...context, textDirection: 'rtl' }),
  relationFreeFloatText(analysisItems, 'rtl'),
  relationWarningsText(analysisItems, warningLabel, 'rtl'),
], [
  '→ 1.2',
  '→ 1.2: 0d; → 1.4: 4d',
  '→ 1.4: niet meegerekend, lead afgekapt; → 1.5: lead groter dan voorgangerduur, buiten volgorde; → Fundering, fase 1: bron ontbreekt',
]);
eq('interactief opgebouwde interne tokens behouden relatie- en taakidentiteit', items[0]?.parsedToken, {
  kind: 'internal', wbsCode: '1.2', taskId: 'B', relType: 'FS', lagText: '+2d', shownLagText: '+2d', relationId: 'seq-fs',
  source: { index: 0, start: 0, end: 9, text: '1.2 FS+2d' },
});

// Dezelfde bestaande relaties blijven leesbaar, navigeerbaar en verliesloos kopieerbaar als
// driving onbekend is. Oude ids mogen dan geen bliksem of bepalende WBS suggereren.
for (const [label, analysis, known, expectedDriving, expectedText] of [
  ['nog niet berekend', null, false, undefined, 'Onbekend'],
  ['opgeslagen datums met oude ids', {
    drivingUnknown: true, drivingSequenceIds: ['seq-fs'],
    sequenceFreeFloat: {}, truncatedLeadSequenceIds: [], outOfSequenceSequenceIds: [],
  }, false, undefined, 'Onbekend'],
  ['mislukte berekening met oude ids', {
    error: 'kring', drivingSequenceIds: ['seq-fs'],
    sequenceFreeFloat: {}, truncatedLeadSequenceIds: [], outOfSequenceSequenceIds: [],
  }, false, undefined, 'Onbekend'],
  ['berekend zonder bepalende relaties', {
    drivingSequenceIds: [], sequenceFreeFloat: {}, truncatedLeadSequenceIds: [], outOfSequenceSequenceIds: [],
  }, true, false, '—'],
] as const) {
  const index = buildTaskRelationIndex(tasks, sequences, analysis);
  const ctx = { ...context, relationIndex: index };
  const projected = buildTaskRelationAnalysisItems(D, ctx);
  eq(`${label}: analysekolom onderscheidt onbekend van berekend leeg`, relationDrivingText(projected, ctx), expectedText);
  eq(`${label}: ook een taak zonder relaties houdt de analysestatus`,
    relationDrivingText([], ctx), known ? '—' : 'Onbekend');
  ok(`${label}: interne chips onderscheiden onbekend van niet bepalend`,
    projected.filter(item => item.kind === 'internal').every(item => item.driving === expectedDriving));
  eq(`${label}: externe chip krijgt geen interne drivingclassificatie`, projected[3]?.driving, false);
  eq(`${label}: labels, ids en parsed tokens veranderen niet`, projected.map(item => [
    item.label, item.relationId, item.otherTaskId, item.parsedToken,
  ]), items.map(item => [item.label, item.relationId, item.otherTaskId, item.parsedToken]));
  eq(`${label}: interne en externe klembordinhoud blijft gelijk`,
    relationCellClipboardText(projected), relationCellClipboardText(items));
  const parsed = parseRelationCellText({
    text: relationCellClipboardText(projected), ownerTaskId: D.id, direction: 'predecessor',
  });
  ok(`${label}: gekopieerde relaties blijven als volledige set te plakken`, parsed.ok && parsed.value.length === 4);
  if (parsed.ok) {
    const plan = planRelationSet({
      tasks, sequences, ownerTaskId: D.id, direction: 'predecessor', tokens: parsed.value,
    });
    ok(`${label}: plakken van dezelfde set wordt als geldige relatiebewerking gepland`, plan.ok);
    if (plan.ok) {
      eq(`${label}: plakken bewaart alle bestaande interne en externe relatie-identiteiten`, [
        plan.value.sequenceAdditions, plan.value.sequenceRemovals,
        plan.value.externalAdditions, plan.value.externalRemovals,
      ], [[], [], [], []]);
    }
  }
  eq(`${label}: waarschuwing externe bron blijft zichtbaar`, projected[3]?.warnings, ['source-missing']);
}

const parsedCombined = parseRelationCellText({
  text: relationCellClipboardText(items), ownerTaskId: D.id, direction: 'predecessor',
});
ok('gemengde interne en externe clipboardcel parseert', parsedCombined.ok);
if (parsedCombined.ok) {
  eq('komma in externe project- en taaknaam splitst geen tokens', parsedCombined.value.length, 4);
  eq('vrije tekst verliest bewust onzichtbare ids', parsedCombined.value.map(token => token.relationId),
    [undefined, undefined, undefined, undefined]);
  eq('tokenposities wijzen in de oorspronkelijke celtekst', parsedCombined.value.map(token => [
    token.source.index, token.source.text,
  ]), [
    [0, '1.2 FS+2d'], [1, '1.4 SS+50%'], [2, '1.5 FF-10ed'],
    [3, items[3]?.clipboardText],
  ]);
}

const unknownExternal = parseRelationCellText({
  text: 'Project West / Fundering FS+2d', ownerTaskId: D.id, direction: 'predecessor',
});
eq('extern ogende vrije tekst stuurt naar het dialoogvenster', unknownExternal.ok ? [] : unknownExternal.errors.map(error => error.code),
  ['externalRelationRequiresDialog']);

const badSecond = parseRelationCellText({
  text: '1.2 FS; geen-relatie', ownerTaskId: D.id, direction: 'predecessor',
});
if (!badSecond.ok) {
  eq('fout bevat tokenindex', badSecond.errors[0]?.tokenIndex, 1);
  eq('fout bevat exacte tekenpositie', [badSecond.errors[0]?.start, badSecond.errors[0]?.end], [8, 20]);
}

eq('autocomplete zoekt op WBS en naam en sluit de eigenaar uit',
  relationTaskOptions(tasks, D.id, 'beton').map(option => option.label), ['1.4 Beton storten']);
eq('lege autocomplete toont alle andere taken in documentvolgorde',
  relationTaskOptions(tasks, D.id, '').map(option => option.taskId), ['A', 'B', 'C']);

const searchTasks = [
  task('owner', '0', 'Étage'),
  task('duplicate', ' 9 ', ' Étage '),
  task('duplicate', '2', 'Tweede ÉTAGE'),
  task('owner', '99', 'Tweede eigenaar'),
  ...Array.from({ length: 12 }, (_, i) => task(`match-${i}`, `3.${i}`, `Werk ${i}`)),
  task('last', '末', 'Laatste İSTANBUL'),
];
for (const query of ['', '  ', 'werk', ' ÉTAGE ', '9', 'İSTANBUL', '末', 'onvindbaar']) {
  const all = relationTaskOptions(searchTasks, 'owner', query);
  for (const limit of [1, 2, 8, 50, Infinity]) {
    eq(`begrensde volledige resultaatobjecten zijn de prefix: ${query}/${limit}`,
      relationTaskOptions(searchTasks, 'owner', query, limit), all.slice(0, limit));
  }
}
eq('dubbele andere ids blijven in documentvolgorde; alle eigenaarvoorkomens vallen weg',
  relationTaskOptions(searchTasks, 'owner', ' ÉTAGE ', 8), [
    { taskId: 'duplicate', wbsCode: ' 9 ', name: ' Étage ', label: '9   Étage' },
    { taskId: 'duplicate', wbsCode: '2', name: 'Tweede ÉTAGE', label: '2 Tweede ÉTAGE' },
  ]);
eq('standaard blijft onbeperkt voor de tabelcel-editor',
  relationTaskOptions(searchTasks, 'owner', '').length, 15);
for (const limit of [0, -1, -Infinity, NaN, 0.9]) {
  const neverRead: Iterable<Task> = { *[Symbol.iterator]() { throw new Error('lege limiet las de invoer'); } };
  eq(`lege limiet ${limit} bezoekt geen taken`, relationTaskOptions(neverRead, 'owner', '', limit), []);
}
eq('positieve breuk wordt naar beneden afgerond',
  relationTaskOptions(searchTasks, 'owner', '', 1.9), relationTaskOptions(searchTasks, 'owner', '', 1));

// De echte helper consumeert een bewaakte iterable: een extra next() na de achtste treffer faalt.
const manyTasks = [task('owner', '0', 'Eigenaar'),
  ...Array.from({ length: 9999 }, (_, i) => task(`t-${i}`, String(i + 1), `Werk ${i}`))];
let visits = 0;
let closed = false;
const guarded: Iterable<Task> = {
  *[Symbol.iterator]() {
    try {
      for (const item of manyTasks) {
        visits++;
        if (visits > 9) throw new Error('zoeklimiet bezocht meer dan eigenaar plus acht treffers');
        yield item;
      }
    } finally { closed = true; }
  },
};
eq('vroege stop behoudt alle resultaatvelden', relationTaskOptions(guarded, 'owner', '', 8),
  relationTaskOptions(manyTasks, 'owner', '').slice(0, 8));
eq('slechts negen bezoeken bij eigenaar vooraan en acht treffers', visits, 9);
ok('vroege stop sluit de iterator', closed);
for (const query of ['Werk 9998', 'onvindbaar']) {
  visits = 0;
  const counted: Iterable<Task> = {
    *[Symbol.iterator]() { for (const item of manyTasks) { visits++; yield item; } },
  };
  eq(`late/geen treffer ${query} behoudt resultaat`, relationTaskOptions(counted, 'owner', query, 8),
    relationTaskOptions(manyTasks, 'owner', query).slice(0, 8));
  eq(`late/geen treffer ${query} blijft een volledige scan`, visits, 10000);
}
const renamed = searchTasks.map(item => item.id === 'last' ? { ...item, name: 'Nieuwe naam', wbsCode: '7.8' } : item);
eq('vernieuwde naam en WBS zijn meteen zoekbaar', relationTaskOptions(renamed, 'owner', '7.8 nieuwe', 8),
  [{ taskId: 'last', wbsCode: '7.8', name: 'Nieuwe naam', label: '7.8 Nieuwe naam' }]);
eq('oude invoer na undo wordt opnieuw gebruikt', relationTaskOptions(searchTasks, 'owner', '7.8 nieuwe', 8), []);
eq('ander document met hetzelfde taak-id heeft eigen inhoud',
  relationTaskOptions([task('last', '8', 'Ander document')], 'owner', '', 8),
  [{ taskId: 'last', wbsCode: '8', name: 'Ander document', label: '8 Ander document' }]);

const normalized = normalizeRelationTokenSources([
  { ...(items[0]!.parsedToken as ParsedInternalRelationToken), lagText: '+4d' },
  items[3]!.parsedToken,
]);
eq('chipbewerking herbouwt posities maar bewaart identiteiten', normalized.map(token => ({
  relationId: token.relationId,
  taskId: token.kind === 'internal' ? token.taskId : token.external.sourceRef.taskId,
  source: token.source,
})), [
  { relationId: 'seq-fs', taskId: 'B', source: { index: 0, start: 0, end: 9, text: '1.2 FS+4d' } },
  {
    relationId: 'ext-west', taskId: 'west-foundation',
    source: { index: 1, start: 11, end: 54, text: '"Project, West" / "Fundering, fase 1" FS+2d' },
  },
]);

const duplicateWbsTasks = [task('X1', '3.1', 'Eerste'), task('X2', '3.1', 'Tweede'), D];
const typedToken: ParsedInternalRelationToken = {
  kind: 'internal', wbsCode: '3.1', relType: 'FS', lagText: '',
  source: { index: 0, start: 0, end: 6, text: '3.1 FS' },
};
const typedPlan = planRelationSet({
  tasks: duplicateWbsTasks, sequences: [], ownerTaskId: D.id, direction: 'predecessor', tokens: [typedToken],
});
eq('exact getypte dubbele WBS blijft ambigu', typedPlan.ok ? [] : typedPlan.errors.map(error => error.code), ['ambiguousWbs']);
const chosenPlan = planRelationSet({
  tasks: duplicateWbsTasks, sequences: [], ownerTaskId: D.id, direction: 'predecessor',
  tokens: [{ ...typedToken, taskId: 'X2' }],
});
ok('autocompletekeuze met taak-id maakt dezelfde WBS eenduidig', chosenPlan.ok);
if (chosenPlan.ok) eq('gekozen taak-id bepaalt het echte eindpunt', chosenPlan.value.sequenceAdditions[0]?.predecessorId, 'X2');
const mismatchedPlan = planRelationSet({
  tasks: duplicateWbsTasks, sequences: [], ownerTaskId: D.id, direction: 'predecessor',
  tokens: [{ ...typedToken, taskId: 'D' }],
});
eq('verouderde of vervalste autocomplete-identiteit wordt geweigerd',
  mismatchedPlan.ok ? [] : mismatchedPlan.errors.map(error => error.code), ['taskIdentity']);

const internalParts = (text: string) => {
  const parsed = parseRelationCellText({ text, ownerTaskId: D.id, direction: 'predecessor' });
  if (!parsed.ok) return parsed.errors.map(error => error.code);
  return parsed.value.map(token => token.kind === 'internal'
    ? [token.wbsCode, token.relType, token.lagText, token.source.text]
    : ['external']);
};
for (const [text, want] of [
  ['8FS', [['8', 'FS', '', '8FS']]],
  ['8fs', [['8', 'FS', '', '8fs']]],
  ['2.1FS', [['2.1', 'FS', '', '2.1FS']]],
  ['8FS+2d', [['8', 'FS', '+2d', '8FS+2d']]],
  ['8ss-1.5ed', [['8', 'SS', '-1.5ed', '8ss-1.5ed']]],
  ['1.2FF+50%; 1.4SF2', [['1.2', 'FF', '+50%', '1.2FF+50%'], ['1.4', 'SF', '2', '1.4SF2']]],
  ['8FS +2d', [['8', 'FS', '+2d', '8FS +2d']]],
  ['8 FS', [['8', 'FS', '', '8 FS']]],
  ['8FS FS', [['8FS', 'FS', '', '8FS FS']]],
  ['2.FFS', [['2.F', 'FS', '', '2.FFS']]],
  ['1SSS+2d', [['1S', 'SS', '+2d', '1SSS+2d']]],
  ['A-FF-2SF', [['A-FF-2', 'SF', '', 'A-FF-2SF']]],
  ['FSFS', [['FS', 'FS', '', 'FSFS']]],
  ['FS', ['relationToken']],
  ['8', ['relationToken']],
  ['8F', ['relationToken']],
] as const) {
  eq(`relatie zonder spatie tussen WBS en type: ${text}`, internalParts(text), want);
}

const compactTasks = [
  task('T8', '8', 'Acht'), task('T21', '2.1', 'Twee-een'), task('T2F', '2.F', 'Gevel'),
  task('TP', 'P', 'Project'), task('TPSS1', 'PSS1', 'Subsysteem 1'),
  task('TA1', 'A1', 'Kolom'), task('TA1SS', 'A1SS', 'Kolom SS'), task('owner', '9', 'Eigenaar'),
];
const compactPlan = (text: string) => {
  const parsed = parseRelationCellText({ text, ownerTaskId: 'owner', direction: 'predecessor' });
  if (!parsed.ok) return parsed.errors.map(error => error.code);
  const plan = planRelationSet({
    tasks: compactTasks, sequences: [], ownerTaskId: 'owner', direction: 'predecessor', tokens: parsed.value,
  });
  if (!plan.ok) return plan.errors.map(error => error.code);
  return plan.value.sequenceAdditions.map(sequence => [sequence.predecessorId, sequence.type, sequence.lagDays]);
};
for (const [text, want] of [
  ['8FS', [['T8', 'FINISH_START', 0]]],
  ['8 FS', [['T8', 'FINISH_START', 0]]],
  ['8FS+2d', [['T8', 'FINISH_START', 2]]],
  ['2.1ss', [['T21', 'START_START', 0]]],
  ['2.FFS', [['T2F', 'FINISH_START', 0]]],
  ['PSS1', ['relationToken']],
  ['PSS1+2d', ['relationToken']],
  ['PSS1 FS', [['TPSS1', 'FINISH_START', 0]]],
  ['PSS+2d', [['TP', 'START_START', 2]]],
  ['A1SS', ['relationToken']],
  ['A1SS+2d', ['relationToken']],
  ['A1 SS', [['TA1', 'START_START', 0]]],
  ['A1SSFS', [['TA1SS', 'FINISH_START', 0]]],
  ['7FS', ['unknownWbs']],
] as const) {
  eq(`zonder spatie wijst naar de juiste taak of weigert: ${text}`, compactPlan(text), want);
}

if (diffs.length) {
  console.error(`XX relation-cell: ${diffs.length}/${checks} checks rood`);
  for (const diff of diffs) console.error(` - ${diff}`);
  process.exit(1);
}
console.log(`OK relation-cell: ${checks}/${checks} checks groen`);
checkVoltooid();
