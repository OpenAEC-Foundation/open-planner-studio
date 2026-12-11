import './domStub';
import { createAppStoreContext } from '@/state/appStore';
import { createDefaultCalendar } from '@/engine/calendar/defaultCalendar';
import { checkVoltooid } from './checkKit';
import { FIXTURE_CONTACT, fixtureLogo } from './houseStyleFixture';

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
  eq('07 huisstijl zonder fasen: in het lege tabblad', H().documents.length, leegDocs);
  H().createNewProject({ name: 'Tweede', startDate: '2027-03-01', calendar: createDefaultCalendar(2027), phaseNames: [] });
  eq('08 tweede nieuw project na een project zonder taken: nieuw tabblad', H().documents.length, leegDocs + 1);
  H().switchDocument(eerste);
  eq('09 het eerste project houdt zijn naam, plaats en logo',
    [H().project.name, H().project.contact?.town, H().project.logo?.mime], ['Ziekenhuis', 'Gouda', 'image/png']);
  const naamloos = (contact?: typeof FIXTURE_CONTACT) => H().createNewProject({
    name: '', startDate: '2027-03-01', calendar: createDefaultCalendar(2027), phaseNames: [], ...(contact ? { contact } : {}),
  });
  H().newDocument();
  const blanco = H().documents.length;
  naamloos();
  eq('10 een project zonder enig gegeven blijft vervangbaar', H().documents.length, blanco);
  naamloos(FIXTURE_CONTACT);
  eq('11 de vervanging krijgt het tabblad', H().documents.length, blanco);
  naamloos();
  eq('12 alleen contactgegevens: het volgende project krijgt een eigen tabblad', H().documents.length, blanco + 1);
}

if (diffs.length) {
  for (const d of diffs) console.log(`XX ${d}`);
  console.log(`check-new-project-view-rows: ${diffs.length}/${checks} afwijkingen`);
  process.exit(1);
}
console.log(`check-new-project-view-rows: ${checks} checks groen`);
checkVoltooid();
