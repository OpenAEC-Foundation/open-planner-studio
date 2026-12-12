import './domStub';
import { createAppStoreContext } from '@/state/appStore';
import { createDefaultCalendar } from '@/engine/calendar/defaultCalendar';
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { checkVoltooid } from './checkKit';
import { FIXTURE_CONTACT, fixtureLogo } from './houseStyleFixture';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..', '..');
const diffs: string[] = [];
let checks = 0;
const eq = (label: string, got: unknown, want: unknown) => {
  checks++;
  if (JSON.stringify(got) !== JSON.stringify(want)) diffs.push(`${label}: verwacht ${JSON.stringify(want)}, kreeg ${JSON.stringify(got)}`);
};
const ctx = createAppStoreContext();
const S = () => ctx.store.getState();
const phases = ['Voorbereiding', 'Ruwbouw', 'Afbouw'];
const create = () => S().createNewProject({
  name: 'Sjabloon', startDate: '2027-03-01', calendar: createDefaultCalendar(2027), phaseNames: phases,
});
const rowTaskIds = () => S().viewRows.flatMap(row => row.kind === 'task' ? [row.task.id] : []);

S().newProject();
const docsBefore = S().documents.length;
create();
eq('01 pristine: geen nieuw tabblad', S().documents.length, docsBefore);
eq('02 pristine: drie fasetaken', S().tasks.length, 3);
eq('03 pristine: elke fasetaak heeft een zichtbare rij', rowTaskIds(), S().tasks.map(task => task.id));

S().addTask({ name: 'Bestaand' });
const before = S().documents.length;
create();
eq('04 nieuw tabblad', S().documents.length, before + 1);
eq('05 nieuw tabblad: elke fasetaak heeft een zichtbare rij', rowTaskIds(), S().tasks.map(task => task.id));

S().createNewProject({ name: 'Leeg', startDate: '2027-03-01', calendar: createDefaultCalendar(2027), phaseNames: [] });
eq('06 leeg project: geen rijen', S().viewRows.length, 0);

S().createNewProject({
  name: '', startDate: '2027-03-01', calendar: createDefaultCalendar(2027), phaseNames: [],
  showContractWeeks: true, contractStartDate: '2027-02-01',
});
const contractDoc = S().activeDocumentId;
eq('Een contractdatum zonder taken moet nog worden opgeslagen', S().isDirty, true);
create();
eq('Nieuw laat het project met een contractdatum open', S().documents.some(d => d.id === contractDoc) && S().activeDocumentId !== contractDoc, true);

{
  const huisstijl = createAppStoreContext();
  const H = () => huisstijl.store.getState();
  H().newProject();
  const leegDocs = H().documents.length;
  H().createNewProject({
    name: 'Ziekenhuis', startDate: '2027-03-01', calendar: createDefaultCalendar(2027), phaseNames: [],
    contact: { town: 'Gouda' }, logo: fixtureLogo('image/png'),
  });
  const eerste = H().activeDocumentId;
  eq('07 huisstijl zonder fasen: in het lege tabblad, en het document is gewijzigd', [H().documents.length, H().isDirty], [leegDocs, true]);
  H().requestCloseDocument(eerste);
  eq('08 sluiten vraagt eerst om op te slaan', [H().ui.pendingCloseDocId, H().documents.length], [eerste, leegDocs]);
  H().setUI({ pendingCloseDocId: null });
  const voorbeeld = readFileSync(join(ROOT, 'public/examples/03-kantoorgebouw-zuidas.ifc'), 'utf8');
  eq('09 openen komt in een eigen tabblad', [await H().openExampleFromString(voorbeeld, 'zuidas'), H().documents.length], [true, leegDocs + 1]);
  H().switchDocument(eerste);
  eq('10 het eerste project houdt zijn naam, plaats en logo',
    [H().project.name, H().project.contact?.town, H().project.logo?.mime], ['Ziekenhuis', 'Gouda', 'image/png']);
  const naamloos = (contact?: typeof FIXTURE_CONTACT) => H().createNewProject({
    name: '', startDate: '2027-03-01', calendar: createDefaultCalendar(2027), phaseNames: [], ...(contact ? { contact } : {}),
  });
  H().newDocument();
  const blanco = H().documents.length;
  naamloos();
  eq('11 een project zonder ingevoerde gegevens blijft ongewijzigd en vervangbaar', [H().documents.length, H().isDirty], [blanco, false]);
  H().setUI({ houseStyle: { contact: FIXTURE_CONTACT } });
  naamloos(FIXTURE_CONTACT);
  eq('12 alleen de standaardhuisstijl van de app: ongewijzigd', [H().documents.length, H().isDirty], [blanco, false]);
  naamloos({ ...FIXTURE_CONTACT, town: 'Gouda' });
  eq('13 een eigen plaats naast de standaard: gewijzigd, in hetzelfde tabblad', [H().documents.length, H().isDirty], [blanco, true]);
  naamloos();
  eq('14 het volgende project krijgt een eigen tabblad', H().documents.length, blanco + 1);
}

{
  const model = createAppStoreContext();
  const M = () => model.store.getState();
  M().newProject();
  const gevel = new Uint8Array(readFileSync(join(ROOT, 'tests/fixtures/ifcx/extern/gevel.ifcx')));
  await M().openOpenedFile({ name: 'gevel.ifcx', content: '', bytes: gevel, ref: null });
  const modelTab = M().activeDocumentId;
  const docs = M().documents.length;
  eq('15 het IFCX-model opent met een modelverwijzing en zonder taken', [!!M().ifcxReferences, M().tasks.length], [true, 0]);
  M().createNewProject({ name: 'Nieuw', startDate: '2027-03-01', calendar: createDefaultCalendar(2027), phaseNames: [] });
  eq('16 een nieuw project krijgt een eigen tabblad naast het model', [M().documents.length, M().activeDocumentId !== modelTab], [docs + 1, true]);
  M().switchDocument(modelTab);
  eq('17 het modeltabblad houdt zijn verwijzing', !!M().ifcxReferences, true);
}

if (diffs.length) {
  for (const d of diffs) console.log(`XX ${d}`);
  console.log(`check-new-project-view-rows: ${diffs.length}/${checks} afwijkingen`);
  process.exit(1);
}
console.log(`check-new-project-view-rows: ${checks} checks groen`);
checkVoltooid();
