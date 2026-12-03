import { parseOpenedFile } from '@/services/formatRegistry';
import { useAppStore } from '@/state/appStore';
import { buildWriteIFCInput } from '@/state/ifcSaveInput';
import { writeIFC } from '@/services/ifc/ifcWriter';
import { readIFC } from '@/services/ifc/ifcReader';
import { installDOMParser } from './xmldom-shim';
import { createCheckKit } from './checkKit';
import { caseXml, fileSlots, fileStart, observe, originCases, type OriginCase, type OriginObservation } from './contourOriginCases';
import { MAIN_EXPECTATIONS } from './contourOriginMain';

installDOMParser();
const S = () => useAppStore.getState();
const { eq, finish } = createCheckKit();
const day = (iso: string) => iso.slice(0, 10);
const total = (load: Record<string, number>) => Math.round(Object.values(load).reduce((s, h) => s + h, 0) * 100) / 100;
const withoutOrigin = (ifc: string) => ifc.replace(/IFCPROPERTYSINGLEVALUE\('Origin'/g, "IFCPROPERTYSINGLEVALUE('OudeOorsprong'");

function invariants(c: OriginCase, o: OriginObservation): void {
  eq(`a1 ${c.name}: bij openen staat de belasting op de werkdagen van het bestand`, o.loadOpen, o.fileWork);
  eq(`a2 ${c.name}: de export schrijft elke periode met begin, einde, soort en werk zoals het bestand`, o.exportOpen, fileSlots(c));
  eq(`a3 ${c.name}: opnieuw geopend: dezelfde export en dezelfde belasting`, [o.exportReopen, o.loadReopen], [o.exportOpen, o.loadOpen]);
  eq(`a4 ${c.name}: als IFC opgeslagen en opnieuw geopend: dezelfde belasting`, o.loadIfc, o.loadOpen);
  eq(`a5 ${c.name}: na F5 geven exporteren, openen, F5 en exporteren dezelfde perioden`, o.exportF5Again, o.exportF5);
  if (o.startF5 === fileStart(c)) {
    eq(`a6 ${c.name}: F5 laat de taak staan, dus dezelfde belastingdagen als bij openen`, o.loadF5, o.loadOpen);
  } else {
    eq(`a6 ${c.name}: F5 verplaatst de taak, het werk volgt de balk`,
      [Object.keys(o.loadF5).sort()[0], total(o.loadF5)], [day(o.startF5), total(o.loadOpen)]);
  }
  if (o.moved) {
    eq(`a7 ${c.name}: een beperking verplaatst de taak; na F5 volgt het werk de balk`,
      [day(o.moved.start), Object.keys(o.moved.load).sort()[0], total(o.moved.load)], ['2026-03-10', '2026-03-10', total(o.loadOpen)]);
  }
}

function sameAsMain(c: OriginCase, o: OriginObservation, oldIfc: Record<string, number>): void {
  const main = MAIN_EXPECTATIONS[c.name];
  eq(`b1 ${c.name}: na F5 dezelfde datums en belasting als main`, [o.startF5, o.finishF5, o.loadF5], [main.startF5, main.finishF5, main.loadF5]);
  if (main.loadOpen) eq(`b2 ${c.name}: bij openen dezelfde belasting als main`, o.loadOpen, main.loadOpen);
  if (main.exportOpen) eq(`b3 ${c.name}: dezelfde export als main, bij openen en na F5`, [o.exportOpen, o.exportF5], [main.exportOpen, main.exportF5]);
  eq(`b4 ${c.name}: een IFC zonder oorsprong opent met de belasting van main`, oldIfc, main.loadIfc);
}

async function modelChecks(): Promise<void> {
  const c = originCases().find(x => x.name === 'handmatig/unstarted/13:00/aaneen/front/vroege-start-18')!;
  const live = () => S().tasks.find(t => t.name === 'Werk');
  const parsed = await parseOpenedFile({ name: 'model.xml', text: caseXml(c) });
  S().newProject();
  S().applyOpenedImport(parsed, { filePath: null, recompute: true, fit: false, linkedOpen: true });
  eq('c1 de lezer legt de oorsprong vast: het moment waarvandaan hij de perioden mat', [S().datesAsRecorded, live()?.timephasedOrigin], [true, '2026-03-03T13:00']);
  const ifcTask = readIFC(writeIFC(buildWriteIFCInput(S(), 'planOnly'))).tasks.find(t => t.name === 'Werk');
  eq('c2 IFC bewaart de oorsprong', ifcTask?.timephasedOrigin, '2026-03-03T13:00');
  S().runCPM();
  eq('c3 F5 plaatst de taak opnieuw: geen eigen oorsprong meer', live()?.timephasedOrigin, undefined);
  S().undo();
  eq('c3 F5 ongedaan maken zet de oorsprong en de vastgelegde datums terug', [S().datesAsRecorded, live()?.timephasedOrigin], [true, '2026-03-03T13:00']);
  S().redo();
  const ifcAfterF5 = readIFC(writeIFC(buildWriteIFCInput(S(), 'planOnly'))).tasks.find(t => t.name === 'Werk');
  eq('c4 na F5 schrijft IFC geen oorsprong', ifcAfterF5?.timephasedOrigin, undefined);

  S().newProject();
  S().applyOpenedImport(parsed, { filePath: null, recompute: true, fit: false, linkedOpen: true });
  const assignment = S().assignments.find(a => a.taskId === live()?.id)!;
  S().setAssignmentContour(assignment.id, null);
  eq('c5 zonder contour vervalt de oorsprong', [live()?.timephasedContours, live()?.timephasedOrigin], [undefined, undefined]);
}

async function main(): Promise<void> {
  for (const c of originCases()) {
    const o = await observe(c);
    invariants(c, o);
    if (!c.manual) sameAsMain(c, o, (await observe(c, withoutOrigin)).loadIfc);
  }
  await modelChecks();
}

main().then(() => finish('contour-origin'), (error: unknown) => {
  console.log(`XX  contour-origin: ${error instanceof Error ? error.stack : String(error)}`);
  process.exitCode = 1;
});
