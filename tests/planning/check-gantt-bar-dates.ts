const g = globalThis as unknown as Record<string, unknown>;
g.document = { documentElement: {} };
g.getComputedStyle = () => ({ getPropertyValue: () => '' });

import { useAppStore } from '@/state/appStore';
import { GanttRenderer, type GanttRenderOptions } from '@/engine/renderer/GanttRenderer';
import type { ViewRow } from '@/engine/view/visibleRows';
import type { Task } from '@/types/task';
import {
  barDateText, barLabelWidth, fitsInsideBar, labelRegions, layoutAfterBar, layoutInsideBar, NEUTRAL_BAR_DATE_WORDS,
  placeBarLabel, placeInsideBar, placeNameInsideBar, taskBarDateText, type BarMoment,
} from '@/engine/renderer/barDateLabel';
import type { WorkCalendar } from '@/types/calendar';
import { parseClock } from '@/utils/displayTime';
import { BAR_LABEL_DARK, BAR_LABEL_LIGHT } from '@/engine/renderer/themePalette';
import type { Resource, ResourceAssignment } from '@/types/resource';
import { checkVoltooid } from './checkKit';

const S = () => useAppStore.getState();

let checks = 0;
const diffs: string[] = [];
function ok(label: string, cond: boolean): void {
  checks++;
  if (!cond) diffs.push(label);
}

const CHAR_W = 6;
const OUTSIDE_GAP = 8 + 6;
const GAP = 6;
const INSET = 6;
const SEP = '|';
const RANGE = '05-01-2026 – 09-01-2026';

interface TextCall { text: string; x: number; y: number; color: string }
function makeCtx(): { ctx: CanvasRenderingContext2D; texts: TextCall[] } {
  const texts: TextCall[] = [];
  const noop = () => {};
  const ctx: Record<string, unknown> = {
    fillStyle: '', strokeStyle: '', lineWidth: 1, font: '', textAlign: '', textBaseline: '',
    globalAlpha: 1, lineCap: '', lineJoin: '', shadowBlur: 0, shadowColor: '',
    fillRect: noop, strokeRect: noop, clearRect: noop, beginPath: noop, closePath: noop,
    moveTo: noop, lineTo: noop, arc: noop, arcTo: noop, ellipse: noop, rect: noop, roundRect: noop,
    fill: noop, stroke: noop, save: noop, restore: noop, clip: noop,
    translate: noop, scale: noop, rotate: noop,
    setLineDash: noop, getLineDash: () => [],
    fillText: (text: string, x: number, y: number) => { texts.push({ text: String(text), x, y, color: String(ctx.fillStyle) }); },
    strokeText: noop,
    measureText: (t: string) => ({ width: String(t).length * CHAR_W }),
    createLinearGradient: () => ({ addColorStop: noop }),
    createPattern: () => null,
    quadraticCurveTo: noop, bezierCurveTo: noop, drawImage: noop,
  };
  return { ctx: ctx as unknown as CanvasRenderingContext2D, texts };
}

const START = '2026-01-05';
const FINISH = '2026-01-09';
const VIEW_START = '2025-12-29';
const KORT = 'Fundering';
const LANG = 'Gevelbekleding noordzijde aanbrengen';

S().newProject();
S().addTask({ name: KORT });
S().runCPM();
const tijd = (start: string, finish: string) => ({
  ...S().tasks[0].time,
  scheduleStart: start, scheduleFinish: finish,
  earlyStart: start, earlyFinish: finish, lateStart: start, lateFinish: finish,
  totalFloat: 0, isCritical: false,
});
const basis = S().tasks[0];
const kort: Task = { ...basis, id: 'kort', name: KORT, time: tijd(START, FINISH) } as Task;
const lang: Task = { ...basis, id: 'lang', name: LANG, time: tijd(START, FINISH) } as Task;
const fase: Task = { ...kort, id: 'fase', name: 'Ruwbouw', isSummary: true } as Task;
const breed: Task = { ...basis, id: 'breed', name: KORT, time: tijd(START, '2026-01-30') } as Task;
const mijlpaal: Task = {
  ...basis, id: 'mp', name: 'Oplevering', isMilestone: true,
  time: { ...tijd(FINISH, FINISH), scheduleDuration: 0 },
} as Task;

const rows: ViewRow[] = [kort, lang, fase, mijlpaal, breed]
  .map(task => ({ kind: 'task', rowKey: task.id, task, depth: 0, dimmed: false }));

const W = 1200, H = 400, ROWH = 28, HDRH = 60, ZOOM = 24;
function render(extra: Partial<GanttRenderOptions>): { texts: TextCall[]; renderer: GanttRenderer } {
  const { ctx, texts } = makeCtx();
  const st = S();
  const renderer = new GanttRenderer(ctx, {
    rows,
    sequences: [],
    calendar: st.calendar,
    view: { ...st.view, scrollX: 0, scrollY: 0, zoom: ZOOM, viewStartDate: VIEW_START },
    selectedTaskIds: [],
    showStatusDateLine: false,
    showProgressLine: false,
    canvasWidth: W,
    canvasHeight: H,
    rowHeight: ROWH,
    headerHeight: HDRH,
    ...extra,
  });
  renderer.render();
  return { texts, renderer };
}
const rowBand = (i: number) => ({ top: HDRH + i * ROWH, bottom: HDRH + (i + 1) * ROWH });
const inRow = (texts: TextCall[], i: number) => texts.filter(t => t.y > rowBand(i).top && t.y < rowBand(i).bottom);
const fmt = (ts: TextCall[]) => JSON.stringify(ts.map(t => [t.text, t.x]));
const near = (a: number, b: number) => Math.abs(a - b) < 0.001;

{
  const { texts } = render({});
  ok(`uit: geen datumtekst getekend (${fmt(texts.filter(t => /\d{2}-\d{2}-\d{4}/.test(t.text)))})`,
    !texts.some(t => /\d{2}-\d{2}-\d{4}/.test(t.text)));
}

const w = (t: string) => t.length * CHAR_W;
const span = (t: TextCall) => [t.x, t.x + w(t.text)] as const;
const overlap = (ts: TextCall[]) => ts.some((a, i) => ts.some((b, j) => j > i && span(a)[0] < span(b)[1] && span(b)[0] < span(a)[1]));

{
  const widths = { name: 54, separator: 6, dates: 138 };
  const total = 54 + GAP + 6 + GAP + 138;
  const spacing = { gap: GAP, inset: INSET };
  ok('regel: breedte van naam, scheiding en datums', barLabelWidth(widths, GAP) === total);
  ok('regel: zonder datums telt alleen de naam', barLabelWidth({ ...widths, dates: 0 }, GAP) === 54);
  ok('regel: zonder naam alleen de datums', barLabelWidth({ ...widths, name: 0 }, GAP) === 138);
  ok('regel: past precies met de marge ⇒ binnen', fitsInsideBar(widths, total + 2 * INSET, spacing));
  ok('regel: één pixel te smal ⇒ buiten', !fitsInsideBar(widths, total + 2 * INSET - 1, spacing));
  ok('regel: het vinkje telt mee', !fitsInsideBar(widths, total + 2 * INSET, spacing, 10));
  const binnen = layoutInsideBar(widths, 100, 500, spacing);
  ok(`regel: binnen staat de naam links (${JSON.stringify(binnen)})`, binnen.nameX === 106);
  ok(`regel: binnen staan de datums rechts (${JSON.stringify(binnen)})`, binnen.datesX === 500 - INSET - 138);
  ok(`regel: de scheiding vlak vóór de datums (${JSON.stringify(binnen)})`, binnen.separatorX === 500 - INSET - 138 - GAP - 6);
  const rtl = layoutInsideBar(widths, 100, 500, spacing, true);
  ok(`regel rtl: binnen staat de naam rechts (${JSON.stringify(rtl)})`, rtl.nameX === 500 - INSET - 54);
  ok(`regel rtl: binnen staan de datums links (${JSON.stringify(rtl)})`, rtl.datesX === 106);
  ok(`regel rtl: de scheiding vlak na de datums (${JSON.stringify(rtl)})`, rtl.separatorX === 106 + 138 + GAP);
  const buiten = layoutAfterBar(widths, 200, GAP);
  ok(`regel: buiten eerst de naam, dan de scheiding en de datums (${JSON.stringify(buiten)})`,
    buiten.nameX === 200 && buiten.separatorX === 200 + 54 + GAP && buiten.datesX === 200 + 54 + GAP + 6 + GAP && buiten.right === 200 + total);
  const buitenRtl = layoutAfterBar(widths, 200, GAP, true);
  ok(`regel rtl: buiten eerst de datums, de naam aan het eind (${JSON.stringify(buitenRtl)})`,
    buitenRtl.datesX === 200 && buitenRtl.separatorX === 200 + 138 + GAP && buitenRtl.nameX === 200 + 138 + GAP + 6 + GAP);
  const op = (day: string, time: string) => (time ? { day, time, minutes: parseClock(time, { endOfDay: true }) ?? Number.NaN } : null);
  const dag = (day: string, time = '', clock = time, dayEdge = ''): BarMoment => ({ day, time, clock: op(day, clock), dayEdge: op(day, dayEdge), movedFrom: null });
  const geen = dag('');
  ok('tekst: begin en einde', barDateText(dag('a'), dag('b')) === 'a – b');
  ok('tekst: gelijke datums één keer', barDateText(dag('a'), dag('a')) === 'a');
  ok('tekst: alleen begin', barDateText(dag('a'), geen) === NEUTRAL_BAR_DATE_WORDS.from('a'));
  ok('tekst: alleen einde', barDateText(geen, dag('b')) === NEUTRAL_BAR_DATE_WORDS.until('b'));
  ok('tekst: niets', barDateText(geen, geen) === '');
  ok('tekst: de woorden van de taal', barDateText(dag('a'), dag('b'), { range: (x, y) => `${x} tot ${y}`, from: x => x, until: y => y }) === 'a tot b');
  ok(`tekst: andere dagen met tijden (${barDateText(dag('a', '10:00'), dag('b', '14:00'))})`,
    barDateText(dag('a', '10:00'), dag('b', '14:00')) === 'a 10:00 – b 14:00');
  ok(`tekst: zelfde dag met twee tijden één datum (${barDateText(dag('a', '10:00'), dag('a', '14:00'))})`,
    barDateText(dag('a', '10:00'), dag('a', '14:00')) === 'a 10:00 – 14:00');
  ok(`tekst: zelfde dag, einde op de werkdaggrens houdt zijn tijd (${barDateText(dag('a', '10:00'), dag('a', '', '17:00'))})`,
    barDateText(dag('a', '10:00'), dag('a', '', '17:00')) === 'a 10:00 – 17:00');
  ok(`tekst: zelfde dag, begin op de werkdaggrens houdt zijn tijd (${barDateText(dag('a', '', '08:00'), dag('a', '14:00'))})`,
    barDateText(dag('a', '', '08:00'), dag('a', '14:00')) === 'a 08:00 – 14:00');
  ok('tekst: zelfde dag zonder tijden één datum', barDateText(dag('a', '', '08:00'), dag('a', '', '17:00')) === 'a');
  ok('tekst: zelfde moment één datum en tijd', barDateText(dag('a', '10:00'), dag('a', '10:00')) === 'a 10:00');
  ok(`tekst: zelfde dag, einde zonder tijd krijgt de daggrens (${barDateText(dag('a', '10:00'), dag('a', '', '', '24:00'))})`,
    barDateText(dag('a', '10:00'), dag('a', '', '', '24:00')) === 'a 10:00 – 24:00');
  ok('tekst: zonder tijden blijft de daggrens weg', barDateText(dag('a', '', '', '00:00'), dag('b', '', '', '24:00')) === 'a – b');

  const vlak = (from: number, to: number) => labelRegions([{ from, to, base: '#111111' }], -Infinity, false);
  const scherm = { left: 0, right: 1000 };
  ok('plaatsing: in één vlak past het', placeInsideBar(widths, 100, 500, vlak(100, 500), spacing, { viewport: scherm, clip: true }) !== null);
  const x = (placed: ReturnType<typeof placeInsideBar>, piece: string) => placed?.pieces.find(p => p.piece === piece)?.x;
  const rechtsAf = placeInsideBar(widths, 100, 500, vlak(100, 500), spacing, { viewport: { left: 0, right: 490 }, clip: true });
  ok(`plaatsing: balk voorbij de rechterrand ⇒ datums tegen de rand van het zichtbare deel (${JSON.stringify(rechtsAf)})`,
    x(rechtsAf, 'name') === 106 && x(rechtsAf, 'dates') === 490 - INSET - 138);
  const rechtsAfRtl = placeInsideBar(widths, 100, 500, vlak(100, 500), spacing, { rtl: true, viewport: { left: 0, right: 490 }, clip: true });
  ok(`plaatsing rtl: balk voorbij de rechterrand ⇒ naam tegen de rand van het zichtbare deel (${JSON.stringify(rechtsAfRtl)})`,
    x(rechtsAfRtl, 'name') === 490 - INSET - 54 && x(rechtsAfRtl, 'dates') === 106);
  const linksAf = placeInsideBar(widths, 100, 500, vlak(100, 500), spacing, { viewport: { left: 110, right: 1000 }, clip: true });
  ok(`plaatsing: balk voorbij de linkerrand ⇒ naam tegen de rand van het zichtbare deel (${JSON.stringify(linksAf)})`,
    x(linksAf, 'name') === 110 + INSET && x(linksAf, 'dates') === 500 - INSET - 138);
  ok('plaatsing: zichtbaar deel te smal ⇒ niet binnen',
    placeInsideBar(widths, 100, 500, vlak(100, 500), spacing, { viewport: { left: 300, right: 1000 }, clip: true }) === null);
  ok('plaatsing: balk helemaal buiten beeld ⇒ niet binnen',
    placeInsideBar(widths, 100, 500, vlak(100, 500), spacing, { viewport: { left: 600, right: 1000 }, clip: true }) === null);
  const pauzeVooraan = placeInsideBar(widths, 100, 500, [...vlak(100, 120), ...vlak(150, 500)], spacing, { viewport: { left: 110, right: 1000 }, clip: true });
  ok(`plaatsing: zichtbaar deel begint met een kort stuk en een pauze ⇒ niet binnen, net als een kort eerste stuk (${JSON.stringify(pauzeVooraan)})`,
    pauzeVooraan === null);
  const pauzeBuitenBeeld = placeInsideBar(widths, 100, 500, [...vlak(100, 120), ...vlak(150, 500)], spacing, { viewport: { left: 130, right: 1000 }, clip: true });
  ok(`plaatsing: de pauze aan de rand telt niet, het zichtbare deel begint bij het volgende stuk (${JSON.stringify(pauzeBuitenBeeld)})`,
    pauzeBuitenBeeld?.left === 150 && x(pauzeBuitenBeeld, 'name') === 150 + INSET);
  const alleenNaam = placeNameInsideBar(54, 100, 500, [...vlak(100, 120), ...vlak(150, 500)], spacing, { viewport: { left: 0, right: 1000 }, clip: true });
  ok(`plaatsing naam: in het eerste stuk waar hij heel past (${JSON.stringify(alleenNaam)})`,
    alleenNaam?.pieces.length === 1 && alleenNaam.left === 150 && x(alleenNaam, 'name') === 150 + INSET);
  const alleenNaamRtl = placeNameInsideBar(54, 100, 500, [...vlak(100, 300), ...vlak(320, 340)], spacing, { rtl: true, viewport: { left: 0, right: 1000 }, clip: true });
  ok(`plaatsing naam rtl: van rechts af het eerste stuk waar hij heel past (${JSON.stringify(alleenNaamRtl)})`,
    alleenNaamRtl?.right === 300 && x(alleenNaamRtl, 'name') === 300 - INSET - 54);
  const gat = [...vlak(100, 200), ...vlak(220, 500)];
  ok('plaatsing: naam en datums elk in een eigen stuk mag', placeInsideBar(widths, 100, 500, gat, spacing, { viewport: scherm, clip: true }) !== null);
  ok('plaatsing: een stuk over een pauze ⇒ niet binnen',
    placeInsideBar(widths, 100, 500, [...vlak(100, 130), ...vlak(150, 500)], spacing, { viewport: scherm, clip: true }) === null);
  const tweeKleuren = [
    ...labelRegions([{ from: 100, to: 130, base: '#111111' }], -Infinity, false),
    ...labelRegions([{ from: 130, to: 500, base: '#FACC15' }], -Infinity, false),
  ];
  const geknipt = placeInsideBar(widths, 100, 500, tweeKleuren, spacing, { viewport: scherm, clip: true });
  ok(`plaatsing: met knippen krijgt de naam twee kleuren (${JSON.stringify(geknipt)})`,
    geknipt !== null && geknipt.pieces.find(p => p.piece === 'name')?.regions.length === 2);
  ok('plaatsing: zonder knippen en met twee kleuren onder de naam ⇒ niet binnen',
    placeInsideBar(widths, 100, 500, tweeKleuren, spacing, { viewport: scherm, clip: false }) === null);
  const voortgang = labelRegions([{ from: 100, to: 500, base: '#111111' }], 300, false);
  const papier = placeInsideBar(widths, 100, 500, voortgang, spacing, { viewport: scherm, clip: false });
  ok(`plaatsing: de naam aan de voltooide kant, de datums ervoorbij (${JSON.stringify(papier)})`,
    papier !== null && papier.pieces.find(p => p.piece === 'name')?.regions[0].color !== papier.pieces.find(p => p.piece === 'dates')?.regions[0].color);
}

{
  const { texts, renderer } = render({ showBarDates: true, dateNotation: 'dmy' });
  const rect = renderer.getTaskBarRect('kort');
  const rectLang = renderer.getTaskBarRect('lang');
  const rectBreed = renderer.getTaskBarRect('breed');
  ok('opzet: balkgeometrie', rect !== null && rectLang !== null && rectBreed !== null);
  if (rect && rectLang && rectBreed) {
    for (let i = 0; i < 5; i++) {
      const r = inRow(texts, i);
      ok(`rij ${i}: niets links van de balk (${fmt(r)})`, r.every(t => t.x >= rect.left));
      ok(`rij ${i}: niets overlapt (${fmt(r)})`, !overlap(r));
    }

    const r0 = inRow(texts, 0);
    const naam0 = r0.find(t => t.text === KORT);
    const sep0 = r0.find(t => t.text === SEP);
    const datums0 = r0.find(t => t.text === RANGE);
    ok(`korte balk: het hele label rechts achter de balk (${fmt(r0)})`,
      naam0 !== undefined && near(naam0.x, rect.right + OUTSIDE_GAP));
    ok(`korte balk: scheiding na de naam (${fmt(r0)})`,
      naam0 !== undefined && sep0 !== undefined && near(sep0.x, naam0.x + w(KORT) + GAP));
    ok(`korte balk: datums na de scheiding (${fmt(r0)})`,
      sep0 !== undefined && datums0 !== undefined && near(datums0.x, sep0.x + w(SEP) + GAP));
    ok(`korte balk: geen losse begin- of einddatum (${fmt(r0)})`, !r0.some(t => t.text === '05-01-2026' || t.text === '09-01-2026'));

    const r1 = inRow(texts, 1);
    const naam1 = r1.find(t => t.text === LANG);
    const datums1 = r1.find(t => t.text === RANGE);
    ok(`lange naam: naam direct achter de balk, datums erachter (${fmt(r1)})`,
      naam1 !== undefined && datums1 !== undefined && near(naam1.x, rectLang.right + OUTSIDE_GAP)
      && near(datums1.x, naam1.x + w(LANG) + GAP + w(SEP) + GAP));
    if (naam1 && datums1) {
      const y = HDRH + 1 * ROWH + ROWH / 2;
      ok('lange naam: klik op de naam vindt de taak', renderer.getTaskNameAt(naam1.x + 3, y)?.id === 'lang');
      ok('lange naam: klik op de datums vindt de taak ook', renderer.getTaskNameAt(datums1.x + 3, y)?.id === 'lang');
      ok('lange naam: klik voorbij het label is geen naamklik', renderer.getTaskNameAt(datums1.x + w(RANGE) + 10, y) === null);
    }

    const r2 = inRow(texts, 2);
    const naam2 = r2.find(t => t.text === 'Ruwbouw');
    const datums2 = r2.find(t => t.text === RANGE);
    ok(`samenvatting: naam en datums rechts achter de balk (${fmt(r2)})`,
      naam2 !== undefined && datums2 !== undefined && near(naam2.x, rect.right + OUTSIDE_GAP)
      && near(datums2.x, naam2.x + w('Ruwbouw') + GAP + w(SEP) + GAP));

    const r3 = inRow(texts, 3);
    const datums3 = r3.filter(t => /\d{2}-\d{2}-\d{4}/.test(t.text));
    const naam3 = r3.find(t => t.text === 'Oplevering');
    ok(`mijlpaal: precies één datum (${fmt(r3)})`, datums3.length === 1 && datums3[0].text === '09-01-2026');
    ok(`mijlpaal: eerst de naam, dan de datum (${fmt(r3)})`,
      datums3.length === 1 && naam3 !== undefined && near(datums3[0].x, naam3.x + w('Oplevering') + GAP + w(SEP) + GAP));

    const r4 = inRow(texts, 4);
    const range4 = '05-01-2026 – 30-01-2026';
    const naam4 = r4.find(t => t.text === KORT);
    const datums4 = r4.find(t => t.text === range4);
    ok(`brede balk: naam links in de balk (${fmt(r4)})`, naam4 !== undefined && near(naam4.x, rectBreed.left + INSET));
    ok(`brede balk: datums rechts in de balk (${fmt(r4)})`,
      datums4 !== undefined && near(datums4.x + w(range4), rectBreed.right - INSET));
    ok(`brede balk: niets achter de balk (${fmt(r4)})`, r4.every(t => t.x + w(t.text) <= rectBreed.right));
  }
}

{
  const { renderer } = render({ showBarDates: true, dateNotation: 'dmy' });
  const rect = renderer.getTaskBarRect('kort');
  if (rect) {
    const label = w(KORT) + GAP + w(SEP) + GAP + w(RANGE) + 2 * INSET;
    const zoomPast = label / 5 + 0.01;
    for (const [zoom, binnen] of [[zoomPast, true], [zoomPast - 0.25, false]] as const) {
      const { texts, renderer: r } = render({ showBarDates: true, dateNotation: 'dmy', view: { ...S().view, scrollX: 0, scrollY: 0, zoom, viewStartDate: VIEW_START } });
      const bar = r.getTaskBarRect('kort');
      const r0 = inRow(texts, 0);
      const stukken = r0.filter(t => t.text === KORT || t.text === SEP || t.text === RANGE);
      ok(`grens zoom ${zoom}: drie stukken (${fmt(r0)})`, stukken.length === 3);
      if (bar) {
        const allesBinnen = stukken.every(t => t.x >= bar.left && t.x + w(t.text) <= bar.right);
        const allesBuiten = stukken.every(t => t.x >= bar.right);
        ok(`grens zoom ${zoom}: ${binnen ? 'alles in' : 'alles achter'} de balk, nooit gesplitst (${fmt(stukken)}, balk ${bar.left}–${bar.right})`,
          binnen ? allesBinnen : allesBuiten);
      }
    }
  }
}

{
  const smal = render({ showBarDates: true, dateNotation: 'dmy', canvasWidth: 560 });
  const rect = smal.renderer.getTaskBarRect('lang');
  const r1 = inRow(smal.texts, 1);
  const r0 = inRow(smal.texts, 0);
  ok(`smal: past het label niet tot de rand, dan alleen de naam, zonder datums (${fmt(r1)})`,
    r1.some(t => t.text.startsWith('Gevel')) && !r1.some(t => t.text === RANGE || t.text === SEP));
  ok(`smal: de korte naam past wel met datums (${fmt(r0)})`, r0.some(t => t.text === KORT) && r0.some(t => t.text === RANGE));
  ok(`smal: niets overlapt (${fmt(r1)})`, !overlap(r1));
  if (rect) {
    const krap = render({ showBarDates: true, dateNotation: 'dmy', canvasWidth: Math.round(rect.right + OUTSIDE_GAP + 30) });
    const k1 = inRow(krap.texts, 1);
    ok(`krap: geen datums als ze niet passen (${fmt(k1)})`, !k1.some(t => t.text === RANGE || t.text === SEP));
    ok(`krap: niets links van de balk (${fmt(k1)})`, k1.every(t => t.x >= rect.left));
    ok(`krap: niets overlapt (${fmt(k1)})`, !overlap(k1));
  }
}

{
  const { texts, renderer } = render({ showBarDates: true, dateNotation: 'dmy', rtl: true });
  const rect = renderer.getTaskBarRect('kort');
  const r0 = inRow(texts, 0);
  const naam = r0.find(t => t.text === KORT);
  const datums = r0.find(t => t.text === RANGE);
  ok(`rtl: label achter de balk, datums eerst, naam aan het eind (${fmt(r0)})`,
    rect !== null && naam !== undefined && datums !== undefined && near(datums.x, rect.right + OUTSIDE_GAP)
    && near(naam.x, datums.x + w(RANGE) + GAP + w(SEP) + GAP));
  const r4 = inRow(texts, 4);
  const breedRect = renderer.getTaskBarRect('breed');
  const naam4 = r4.find(t => t.text === KORT);
  ok(`rtl: in de balk staat de naam rechts (${fmt(r4)})`,
    breedRect !== null && naam4 !== undefined && near(naam4.x + w(KORT), breedRect.right - INSET));
}

{
  const words = { range: (a: string, b: string) => `${a} tot ${b}`, from: (a: string) => `vanaf ${a}`, until: (b: string) => `tot ${b}` };
  const { texts } = render({ showBarDates: true, dateNotation: 'dmy', barDateWords: words });
  ok(`woorden van de taal (${fmt(inRow(texts, 0))})`, inRow(texts, 0).some(t => t.text === '05-01-2026 tot 09-01-2026'));
}

{
  const open: Task = { ...kort, time: { ...kort.time, scheduleFinish: '', earlyFinish: '', lateFinish: '' } } as Task;
  const { ctx, texts } = makeCtx();
  const st = S();
  new GanttRenderer(ctx, {
    rows: [{ kind: 'task', rowKey: open.id, task: open, depth: 0, dimmed: false }],
    sequences: [], calendar: st.calendar,
    view: { ...st.view, scrollX: 0, scrollY: 0, zoom: ZOOM, viewStartDate: VIEW_START },
    selectedTaskIds: [], showStatusDateLine: false, showProgressLine: false,
    canvasWidth: W, canvasHeight: H, rowHeight: ROWH, headerHeight: HDRH,
    showBarDates: true, dateNotation: 'dmy',
  }).render();
  const r0 = inRow(texts, 0);
  ok(`zonder einde: alleen het begin (${fmt(r0)})`, r0.some(t => t.text === NEUTRAL_BAR_DATE_WORDS.from('05-01-2026')) && !r0.some(t => t.text.includes(' – 0')));
}

{
  const losseStart: Task = { ...mijlpaal, time: { ...mijlpaal.time, scheduleFinish: '', earlyFinish: '', lateFinish: '' } } as Task;
  const { ctx, texts } = makeCtx();
  const st = S();
  new GanttRenderer(ctx, {
    rows: [{ kind: 'task', rowKey: losseStart.id, task: losseStart, depth: 0, dimmed: false }],
    sequences: [], calendar: st.calendar,
    view: { ...st.view, scrollX: 0, scrollY: 0, zoom: ZOOM, viewStartDate: VIEW_START },
    selectedTaskIds: [], showStatusDateLine: false, showProgressLine: false,
    canvasWidth: W, canvasHeight: H, rowHeight: ROWH, headerHeight: HDRH,
    showBarDates: true, dateNotation: 'dmy',
  }).render();
  const r0 = inRow(texts, 0);
  ok(`mijlpaal met alleen start: datum 09-01-2026 (${fmt(r0)})`, r0.some(t => t.text === '09-01-2026'));
}

{
  const { texts } = render({ showBarDates: true, dateNotation: 'mdy' });
  const r0 = inRow(texts, 0);
  ok(`maand-dag-jaar: begin en einde in die notatie (${fmt(r0)})`, r0.some(t => t.text === '01-05-2026 – 01-09-2026'));
}

{
  const uren: Task = { ...kort, time: tijd('2026-01-05T10:00', '2026-01-09T14:30') } as Task;
  const { ctx, texts } = makeCtx();
  const st = S();
  new GanttRenderer(ctx, {
    rows: [{ kind: 'task', rowKey: uren.id, task: uren, depth: 0, dimmed: false }],
    sequences: [], calendar: st.calendar,
    view: { ...st.view, scrollX: 0, scrollY: 0, zoom: ZOOM, viewStartDate: VIEW_START },
    selectedTaskIds: [], showStatusDateLine: false, showProgressLine: false,
    canvasWidth: W, canvasHeight: H, rowHeight: ROWH, headerHeight: HDRH,
    showBarDates: true, dateNotation: 'dmy', timeNotation: '12h',
  }).render();
  const r0 = inRow(texts, 0);
  ok(`met tijd: '05-01-2026 10:00 AM – 09-01-2026 2:30 PM' (${fmt(r0)})`, r0.some(t => t.text === '05-01-2026 10:00 AM – 09-01-2026 2:30 PM'));
}

function renderTasks(tasks: Task[], extra: Partial<GanttRenderOptions>): { texts: TextCall[]; renderer: GanttRenderer } {
  const { ctx, texts } = makeCtx();
  const st = S();
  const renderer = new GanttRenderer(ctx, {
    rows: tasks.map(task => ({ kind: 'task', rowKey: task.id, task, depth: 0, dimmed: false })),
    sequences: [], calendar: st.calendar,
    view: { ...st.view, scrollX: 0, scrollY: 0, zoom: ZOOM, viewStartDate: VIEW_START },
    selectedTaskIds: [], showStatusDateLine: false, showProgressLine: false,
    canvasWidth: W, canvasHeight: H, rowHeight: ROWH, headerHeight: HDRH,
    showBarDates: true, dateNotation: 'dmy',
    ...extra,
  });
  renderer.render();
  return { texts, renderer };
}
const RANGE_BREED = '05-01-2026 – 30-01-2026';

{
  for (const rtl of [false, true]) {
    const { texts, renderer } = render({ showBarDates: true, dateNotation: 'dmy', canvasWidth: 720, rtl });
    const bar = renderer.getTaskBarRect('breed');
    const r4 = inRow(texts, 4);
    ok(`rand${rtl ? ' rtl' : ''}: opzet, de brede balk loopt over de canvasrand (${JSON.stringify(bar)})`, bar !== null && bar.right > 720);
    ok(`rand${rtl ? ' rtl' : ''}: niets wordt aan de rand afgekapt (${fmt(r4)})`, r4.every(t => t.x + w(t.text) <= 720));
    ok(`rand${rtl ? ' rtl' : ''}: naam en datums in het zichtbare deel van de balk (${fmt(r4)})`,
      bar !== null && r4.some(t => t.text === KORT && near(rtl ? t.x + w(t.text) : t.x, rtl ? 720 - INSET : bar.left + INSET))
      && r4.some(t => t.text === RANGE_BREED && near(rtl ? t.x : t.x + w(t.text), rtl ? bar.left + INSET : 720 - INSET)));
  }
}

{
  const gesplitst: Task = { ...breed, id: 'gesplitst', splitGaps: [{ afterMinutes: 480, gapMinutes: 480 * 18, source: 'user' }] } as Task;
  const { texts, renderer } = renderTasks([gesplitst], {});
  const bar = renderer.getTaskBarRect('gesplitst');
  const r0 = inRow(texts, 0);
  const stukken = r0.filter(t => t.text === KORT || t.text === SEP || t.text === RANGE_BREED);
  ok(`gesplitst, korte stukken: drie stukken (${fmt(r0)})`, stukken.length === 3);
  ok(`gesplitst, korte stukken: niets in het gat, het label staat achter de balk (${fmt(r0)}, balk ${JSON.stringify(bar)})`,
    bar !== null && stukken.every(t => t.x >= bar.right));

  const langeStukken: Task = { ...breed, id: 'lange-stukken', splitGaps: [{ afterMinutes: 480 * 8, gapMinutes: 480 * 2, source: 'user' }] } as Task;
  const lang2 = renderTasks([langeStukken], {});
  const bar2 = lang2.renderer.getTaskBarRect('lange-stukken');
  const l0 = inRow(lang2.texts, 0);
  ok(`gesplitst, lange stukken: naam en datums elk in hun eigen stuk, in de balk (${fmt(l0)})`,
    bar2 !== null && l0.some(t => t.text === KORT && near(t.x, bar2.left + INSET))
    && l0.some(t => t.text === RANGE_BREED && near(t.x + w(RANGE_BREED), bar2.right - INSET)));
}

{
  const resources: Resource[] = [
    { id: 'zwart', name: 'Zwart', type: 'LABOR', description: '', maxUnits: 1, color: '#111111' },
    { id: 'geel', name: 'Geel', type: 'LABOR', description: '', maxUnits: 1, color: '#FACC15' },
  ];
  const assignments: ResourceAssignment[] = [
    { id: 'a1', taskId: 'breed', resourceId: 'zwart', unitsPerDay: 1 },
    { id: 'a2', taskId: 'breed', resourceId: 'geel', unitsPerDay: 1 },
  ];
  const { texts } = renderTasks([breed], { resources, assignments, barColorSelection: { mode: 'category', field: { src: 'resource' } } });
  const r0 = inRow(texts, 0);
  const naam = r0.filter(t => t.text === KORT);
  const datums = r0.filter(t => t.text === RANGE_BREED);
  ok(`twee kleuren: de naam op zwart in licht (${JSON.stringify(naam)})`, naam.length > 0 && naam.every(t => t.color === BAR_LABEL_LIGHT));
  ok(`twee kleuren: de datums op geel in donker (${JSON.stringify(datums)})`, datums.length > 0 && datums.every(t => t.color === BAR_LABEL_DARK));
}

{
  const vrij = inRow(render({ showBarDates: true, dateNotation: 'dmy' }).texts, 3).find(t => t.text === 'Oplevering');
  ok('mijlpaal krap: opzet', vrij !== undefined);
  if (vrij) {
    const canvasWidth = vrij.x + 4 + 73;
    const gate: Task = { ...mijlpaal, id: 'gate', name: 'Gate' } as Task;
    const g0 = inRow(renderTasks([gate], { canvasWidth }).texts, 0);
    ok(`mijlpaal krap: met naam valt hij terug op alleen de naam (${fmt(g0)})`,
      g0.some(t => t.text === 'Gate') && !g0.some(t => t.text === '09-01-2026'));
    const naamloos: Task = { ...mijlpaal, id: 'naamloos', name: '' } as Task;
    const n0 = inRow(renderTasks([naamloos], { canvasWidth }).texts, 0);
    ok(`mijlpaal krap: zonder naam alleen de datum (${fmt(n0)})`, n0.some(t => t.text === '09-01-2026'));
  }
}

{
  const eenDag: Task = { ...kort, id: 'een-dag', time: tijd('2026-01-05T10:00', '2026-01-05T14:00') } as Task;
  const r0 = inRow(renderTasks([eenDag], {}).texts, 0);
  ok(`zelfde dag met tijden: één datum, beide tijden (${fmt(r0)})`, r0.some(t => t.text === '05-01-2026 10:00 – 14:00'));
}

{
  const verschoven = (day: string, movedDay: string, movedTime: string): BarMoment =>
    ({ day, time: '', clock: null, dayEdge: null, movedFrom: { day: movedDay, time: movedTime, minutes: parseClock(movedTime) ?? Number.NaN } });
  const tijdstip = (day: string, time: string): BarMoment =>
    ({ day, time, clock: { day, time, minutes: parseClock(time) ?? Number.NaN }, dayEdge: null, movedFrom: null });
  ok(`tekst: verschoven einde op dezelfde kalenderdag één datum (${barDateText(tijdstip('b', '01:00'), verschoven('a', 'b', '06:00'))})`,
    barDateText(tijdstip('b', '01:00'), verschoven('a', 'b', '06:00')) === 'b 01:00 – 06:00');
  ok(`tekst: verschoven einde op een andere kalenderdag twee datums (${barDateText(tijdstip('a', '23:00'), verschoven('a', 'b', '06:00'))})`,
    barDateText(tijdstip('a', '23:00'), verschoven('a', 'b', '06:00')) === 'a 23:00 – b 06:00');

  const nachtBanden = [{ start: 1320, end: 1800 }];
  const nacht: WorkCalendar = {
    ...S().calendar, id: 'nacht', name: 'nacht', workDays: [1, 2, 3, 4, 5],
    workTime: { byWeekday: Object.fromEntries([1, 2, 3, 4, 5, 6, 7].map(d => [d, d <= 5 ? nachtBanden : []])) as NonNullable<WorkCalendar['workTime']>['byWeekday'] },
  };
  const nachtTaak = (id: string, start: string, finish: string): Task => ({ ...kort, id, time: tijd(start, finish) } as Task);
  const tekst = (task: Task, timeNotation: '24h' | '12h' = '24h') => taskBarDateText(task, { calendar: nacht, dateNotation: 'dmy', timeNotation });
  const naMiddernacht = nachtTaak('na-middernacht', '2026-01-06T01:00', '2026-01-06T06:00');
  const voorMiddernacht = nachtTaak('voor-middernacht', '2026-01-05T23:00', '2026-01-06T06:00');
  const heleNacht = nachtTaak('hele-nacht', '2026-01-05T22:00', '2026-01-06T06:00');
  ok(`nachtkalender: begin di 01:00 loopt niet terug (${tekst(naMiddernacht)})`, tekst(naMiddernacht) === '06-01-2026 01:00 – 06:00');
  ok(`nachtkalender: begin ma 23:00 houdt de eindtijd (${tekst(voorMiddernacht)})`,
    tekst(voorMiddernacht) === '05-01-2026 23:00 – 06-01-2026 06:00');
  ok(`nachtkalender: 12-uursklok (${tekst(voorMiddernacht, '12h')})`,
    tekst(voorMiddernacht, '12h') === '05-01-2026 11:00 PM – 06-01-2026 6:00 AM');
  ok(`nachtkalender: een hele werknacht blijft één werkdag (${tekst(heleNacht)})`, tekst(heleNacht) === '05-01-2026');
  const scherm = inRow(renderTasks([naMiddernacht], { calendar: nacht }).texts, 0);
  ok(`nachtkalender: het scherm toont dezelfde tekst (${fmt(scherm)})`, scherm.some(t => t.text === '06-01-2026 01:00 – 06:00'));
}

{
  const speling = (id: string, finish: string): Task => ({
    ...kort, id,
    time: { ...tijd(START, finish), lateFinish: '2026-01-30', totalFloat: 9600, isCritical: false },
  } as Task);
  const half = (t: TextCall) => t.x < 0 && t.x + w(t.text) > 0;
  for (const rtl of [false, true]) {
    const tag = rtl ? ' rtl' : '';
    for (const [id, finish, naamBuiten] of [['speling', FINISH, false], ['speling-smal', START, true]] as const) {
      const voor = renderTasks([speling(id, finish)], { rtl }).renderer.getTaskBarRect(id);
      ok(`linkerrand${tag} ${id}: opzet`, voor !== null);
      if (!voor) continue;
      const scrollX = voor.right + 22;
      const { texts, renderer } = renderTasks([speling(id, finish)], { rtl, view: { ...S().view, scrollX, scrollY: 0, zoom: ZOOM, viewStartDate: VIEW_START } });
      const bar = renderer.getTaskBarRect(id);
      const r0 = inRow(texts, 0);
      ok(`linkerrand${tag} ${id}: opzet, de balk eindigt links buiten beeld (${JSON.stringify(bar)})`, bar !== null && near(bar.right, -22));
      ok(`linkerrand${tag} ${id}: geen label half afgekapt (${fmt(r0)})`, !r0.some(half));
      ok(`linkerrand${tag} ${id}: geen datums (${fmt(r0)})`, !r0.some(t => t.text.includes('2026') || t.text === SEP));
      if (naamBuiten) ok(`linkerrand${tag} ${id}: de naam binnen beeld (${fmt(r0)})`, r0.some(t => t.text === KORT && t.x >= 0));
    }

    const vrij = inRow(renderTasks([mijlpaal], { rtl }).texts, 0);
    const eerste = Math.min(...vrij.map(t => t.x));
    ok(`mijlpaal linkerrand${tag}: opzet (${fmt(vrij)})`, vrij.length > 0);
    const m0 = inRow(renderTasks([mijlpaal], { rtl, view: { ...S().view, scrollX: eerste + 10, scrollY: 0, zoom: ZOOM, viewStartDate: VIEW_START } }).texts, 0);
    ok(`mijlpaal linkerrand${tag}: niets begint links buiten beeld (${fmt(m0)})`, m0.every(t => t.x >= 0));
    ok(`mijlpaal linkerrand${tag}: alleen de naam, binnen beeld (${fmt(m0)})`,
      m0.some(t => t.text === 'Oplevering') && !m0.some(t => t.text === '09-01-2026' || t.text === SEP));
  }
}

{
  const voor = renderTasks([breed], { canvasWidth: 350 }).renderer.getTaskBarRect('breed');
  ok('verschoven brede balk: opzet', voor !== null);
  if (voor) {
    for (const rtl of [false, true]) {
      const tag = rtl ? ' rtl' : '';
      const { texts, renderer } = renderTasks([breed], { canvasWidth: 350, rtl, view: { ...S().view, scrollX: voor.left + 44, scrollY: 0, zoom: ZOOM, viewStartDate: VIEW_START } });
      const bar = renderer.getTaskBarRect('breed');
      const r0 = inRow(texts, 0);
      const naam = r0.find(t => t.text === KORT);
      const datums = r0.find(t => t.text === RANGE_BREED);
      ok(`verschoven brede balk${tag}: opzet, de balk loopt over beide randen (${JSON.stringify(bar)})`, bar !== null && near(bar.left, -44) && bar.right > 350);
      ok(`verschoven brede balk${tag}: niets begint links buiten beeld (${fmt(r0)})`, r0.every(t => t.x >= 0));
      ok(`verschoven brede balk${tag}: de hele naam binnen beeld (${fmt(r0)})`, naam !== undefined && naam.x >= 0 && naam.x + w(KORT) <= 350);
      ok(`verschoven brede balk${tag}: naam, scheiding en datums passen in het zichtbare deel van de balk (${fmt(r0)})`,
        naam !== undefined && datums !== undefined && r0.some(t => t.text === SEP)
        && r0.every(t => t.x >= 0 && t.x + w(t.text) <= 350));
      ok(`verschoven brede balk${tag}: ${rtl ? 'datums links, naam rechts' : 'naam links, datums rechts'} in het zichtbare deel (${fmt(r0)})`,
        naam !== undefined && datums !== undefined && (rtl
          ? near(datums.x, INSET) && near(naam.x + w(KORT), 350 - INSET)
          : near(naam.x, INSET) && near(datums.x + w(RANGE_BREED), 350 - INSET)));
    }
  }
}

{
  const gepauzeerd: Task = { ...breed, id: 'gepauzeerd', splitGaps: [{ afterMinutes: 480, gapMinutes: 960, source: 'user' }] } as Task;
  const voor = renderTasks([gepauzeerd], {}).renderer.getTaskBarRect('gepauzeerd');
  ok('verschoven gesplitste balk: opzet', voor !== null);
  if (voor) {
    const view = { ...S().view, scrollX: voor.left + 44, scrollY: 0, zoom: ZOOM, viewStartDate: VIEW_START };
    const tweedeStuk = -44 + 3 * ZOOM;
    const breedBeeld = inRow(renderTasks([gepauzeerd], { canvasWidth: 350, view }).texts, 0);
    const naamBreed = breedBeeld.find(t => t.text === KORT);
    ok(`verschoven gesplitste balk: opzet, het tweede stuk begint op ${tweedeStuk} (${fmt(breedBeeld)})`, tweedeStuk === 28);
    ok(`verschoven gesplitste balk: het hele label in het tweede stuk, niet over de pauze (${fmt(breedBeeld)})`,
      naamBreed !== undefined && near(naamBreed.x, tweedeStuk + INSET)
      && breedBeeld.some(t => t.text === RANGE_BREED && near(t.x + w(RANGE_BREED), 350 - INSET)));
    const smalBeeld = inRow(renderTasks([gepauzeerd], { canvasWidth: 240, view }).texts, 0);
    const naamSmal = smalBeeld.filter(t => t.text === KORT);
    ok(`verschoven gesplitste balk, smal: alleen de naam (${fmt(smalBeeld)})`,
      naamSmal.length > 0 && !smalBeeld.some(t => t.text === RANGE_BREED || t.text === SEP));
    ok(`verschoven gesplitste balk, smal: de naam begint in het tweede stuk, niet in de pauze (${fmt(smalBeeld)})`,
      naamSmal.every(t => near(t.x, tweedeStuk + INSET)));
    ok(`verschoven gesplitste balk, smal: de naam in de labelkleur van dat stuk (${JSON.stringify(naamSmal)}, ${JSON.stringify(naamBreed)})`,
      naamBreed !== undefined && naamSmal.every(t => t.color === naamBreed.color));
  }
}

{
  const vrij = inRow(render({ showBarDates: true, dateNotation: 'dmy' }).texts, 3).find(t => t.text === 'Oplevering');
  ok('mijlpaal, naam eerst: opzet', vrij !== undefined);
  if (vrij) {
    const heel = w('Oplevering') + GAP + w(SEP) + GAP + w('09-01-2026');
    for (const [room, beide] of [[100, false], [heel - 1, false], [heel, true]] as const) {
      const r0 = inRow(renderTasks([mijlpaal], { canvasWidth: vrij.x + 4 + room }).texts, 0);
      ok(`mijlpaal, naam eerst, ruimte ${room}: de hele naam, nooit ingekort (${fmt(r0)})`,
        r0.some(t => t.text === 'Oplevering') && !r0.some(t => t.text.endsWith('…')));
      ok(`mijlpaal, naam eerst, ruimte ${room}: ${beide ? 'met' : 'zonder'} datum (${fmt(r0)})`,
        r0.some(t => t.text === '09-01-2026') === beide && r0.some(t => t.text === SEP) === beide);
    }
  }
}

{
  const LANGE_MIJLPAAL = 'Handover of the main mechanical plant';
  const lange: Task = { ...mijlpaal, id: 'lange-mijlpaal', name: LANGE_MIJLPAAL } as Task;
  const vrij = inRow(renderTasks([lange], {}).texts, 0).find(t => t.text.startsWith('Handover'));
  ok('lange mijlpaalnaam: opzet', vrij !== undefined);
  if (vrij) {
    const heel = w(LANGE_MIJLPAAL) + 2 * GAP + w(SEP) + w('09-01-2026');
    for (const [room, met] of [[heel - 1, false], [heel, true], [1000, true]] as const) {
      const canvasWidth = vrij.x + 4 + room;
      const aan = inRow(renderTasks([lange], { canvasWidth }).texts, 0);
      const uit = inRow(renderTasks([lange], { canvasWidth, showBarDates: false }).texts, 0);
      ok(`lange mijlpaalnaam, ruimte ${room}: geen datum naast een ingekorte naam (${fmt(aan)})`,
        !aan.some(t => t.text.endsWith('…')) || !aan.some(t => t.text === '09-01-2026' || t.text === SEP));
      if (met) {
        ok(`lange mijlpaalnaam, ruimte ${room}: past naam en datum samen, dan de hele naam met de datum, ook boven de naamgrens (${fmt(aan)})`,
          aan.some(t => t.text === LANGE_MIJLPAAL) && aan.some(t => t.text === '09-01-2026'));
      } else {
        ok(`lange mijlpaalnaam, ruimte ${room}: de naam precies als zonder datums (${fmt(aan)} tegen ${fmt(uit)})`,
          fmt(aan) === fmt(uit));
      }
    }
  }
}

{
  const widths = { name: 300, separator: 6, dates: 138 };
  const heel = barLabelWidth(widths, GAP);
  const spacing = { gap: GAP, inset: INSET };
  const scherm = (afterX: number, right: number) => placeBarLabel({ widths, spacing, areas: [{ left: 0, right }], afterX, afterMargin: 4 });
  ok('achter de balk: de hele naam telt, er is geen naamgrens', scherm(100, 100 + heel + 4)?.after?.nameX === 100);
  ok('achter de balk: één pixel te weinig ⇒ niets', scherm(100, 100 + heel + 3) === null);
  ok('achter de balk: begin links buiten beeld ⇒ niets', scherm(-1, 2000) === null);
  ok('achter de balk: zonder datums ⇒ niets, dan de naamregel', placeBarLabel({
    widths: { ...widths, dates: 0 }, spacing, areas: [{ left: 0, right: 2000 }], afterX: 100, afterMargin: 4,
  }) === null);
  const vellen = [{ left: 0, right: 500 }, { left: 500, right: 1000 }];
  const opVel = (afterX: number) => placeBarLabel({ widths, spacing, areas: vellen, afterX, afterMargin: 4 });
  ok('vellen: het label op het vel waar het begint', opVel(500)?.after?.nameX === 500);
  ok('vellen: over de grens van een vel ⇒ niets', opVel(100) === null);
  const vlak = labelRegions([{ from: 300, to: 1000, base: '#111111' }], -Infinity, false);
  const binnen = placeBarLabel({
    widths, spacing, areas: vellen, afterX: 1100, afterMargin: 4, inside: { barLeft: 300, barRight: 1000, regions: vlak, clip: false },
  });
  ok(`vellen: in de balk op het eerste vel waar het heel past (${JSON.stringify(binnen)})`,
    binnen?.inside?.left === 500 && binnen.inside.pieces.every(p => p.x >= 500));
}

{
  const BREDE_NAAM = 'Install north elevation rainscreen support framing';
  const taak: Task = { ...kort, id: 'brede-naam', name: BREDE_NAAM } as Task;
  const samenvatting: Task = { ...fase, id: 'brede-fase', name: BREDE_NAAM } as Task;
  ok(`naam die heel past: opzet, de naam is breder dan de naamgrens van 260 (${w(BREDE_NAAM)})`, w(BREDE_NAAM) > 260);
  const rect = renderTasks([taak], {}).renderer.getTaskBarRect(taak.id);
  ok('naam die heel past: opzet, balkgeometrie', rect !== null);
  for (const t of [taak, samenvatting]) {
    const r0 = inRow(renderTasks([t], {}).texts, 0);
    ok(`${t.id}: de hele naam met de datums als dat samen past, nooit eerst ingekort (${fmt(r0)})`,
      r0.some(x => x.text === BREDE_NAAM) && r0.some(x => x.text === RANGE) && !r0.some(x => x.text.endsWith('…')));
    if (rect) {
      const x = rect.right + OUTSIDE_GAP;
      const heel = w(BREDE_NAAM) + 2 * GAP + w(SEP) + w(RANGE);
      for (const [room, met] of [[heel, true], [heel - 1, false]] as const) {
        const canvasWidth = x + room + 4;
        const aan = inRow(renderTasks([t], { canvasWidth }).texts, 0);
        const uit = inRow(renderTasks([t], { canvasWidth, showBarDates: false }).texts, 0);
        ok(`${t.id}, ruimte ${room}: ${met ? 'de hele naam met' : 'zonder'} datums (${fmt(aan)})`,
          aan.some(y => y.text === RANGE) === met && (!met || aan.some(y => y.text === BREDE_NAAM)));
        if (!met) ok(`${t.id}, ruimte ${room}: de naam precies als zonder datums (${fmt(aan)} tegen ${fmt(uit)})`, fmt(aan) === fmt(uit));
      }
    }
  }
}

{
  const S0 = '2026-06-01';
  const halfOpen: Task = { ...kort, id: 'half-open', time: tijd(`${S0}T10:00`, S0) } as Task;
  const tekst = taskBarDateText(halfOpen, { calendar: S().calendar, dateNotation: 'dmy', timeNotation: '24h' });
  ok(`zelfde dag, einde zonder tijd: het einde van de dag, zoals de balk (${tekst})`, tekst === '01-06-2026 10:00 – 24:00');
  const halfOpenBegin: Task = { ...kort, id: 'half-open-begin', time: tijd(S0, `${S0}T14:00`) } as Task;
  const tekstBegin = taskBarDateText(halfOpenBegin, { calendar: S().calendar, dateNotation: 'dmy', timeNotation: '24h' });
  ok(`zelfde dag, begin zonder tijd: het begin van de dag, zoals de balk (${tekstBegin})`, tekstBegin === '01-06-2026 00:00 – 14:00');
  const twaalf = taskBarDateText(halfOpen, { calendar: S().calendar, dateNotation: 'dmy', timeNotation: '12h' });
  ok(`zelfde dag, einde zonder tijd, 12-uursklok: het einde van de dag op de volgende datum (${twaalf})`,
    twaalf === '01-06-2026 10:00 AM – 02-06-2026 12:00 AM');
  const heleDag: Task = { ...kort, id: 'hele-dag', time: tijd(`${S0}T00:00`, S0) } as Task;
  const heleDag24 = taskBarDateText(heleDag, { calendar: S().calendar, dateNotation: 'dmy', timeNotation: '24h' });
  ok(`hele dag, 24-uursklok: begin en einde van de dag (${heleDag24})`, heleDag24 === '01-06-2026 00:00 – 24:00');
  const heleDag12 = taskBarDateText(heleDag, { calendar: S().calendar, dateNotation: 'dmy', timeNotation: '12h' });
  ok(`hele dag, 12-uursklok: niet ingeklapt tot één middernacht (${heleDag12})`,
    heleDag12 === '01-06-2026 12:00 AM – 02-06-2026 12:00 AM');
}

if (diffs.length) {
  for (const d of diffs) console.log(`XX ${d}`);
  console.log(`check-gantt-bar-dates: ${diffs.length} van ${checks} checks ROOD`);
  process.exit(1);
}
console.log(`check-gantt-bar-dates: alle ${checks} checks groen`);
checkVoltooid();
