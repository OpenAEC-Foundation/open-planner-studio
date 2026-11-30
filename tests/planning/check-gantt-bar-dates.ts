const g = globalThis as unknown as Record<string, unknown>;
g.document = { documentElement: {} };
g.getComputedStyle = () => ({ getPropertyValue: () => '' });

import { useAppStore } from '@/state/appStore';
import { GanttRenderer, type GanttRenderOptions } from '@/engine/renderer/GanttRenderer';
import type { ViewRow } from '@/engine/view/visibleRows';
import type { Task } from '@/types/task';
import {
  barDateText, barLabelWidth, fitsInsideBar, layoutAfterBar, layoutInsideBar, NEUTRAL_BAR_DATE_WORDS,
} from '@/engine/renderer/barDateLabel';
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

interface TextCall { text: string; x: number; y: number }
function makeCtx(): { ctx: CanvasRenderingContext2D; texts: TextCall[] } {
  const texts: TextCall[] = [];
  const noop = () => {};
  const ctx = {
    fillStyle: '', strokeStyle: '', lineWidth: 1, font: '', textAlign: '', textBaseline: '',
    globalAlpha: 1, lineCap: '', lineJoin: '', shadowBlur: 0, shadowColor: '',
    fillRect: noop, strokeRect: noop, clearRect: noop, beginPath: noop, closePath: noop,
    moveTo: noop, lineTo: noop, arc: noop, arcTo: noop, ellipse: noop, rect: noop, roundRect: noop,
    fill: noop, stroke: noop, save: noop, restore: noop, clip: noop,
    translate: noop, scale: noop, rotate: noop,
    setLineDash: noop, getLineDash: () => [],
    fillText: (text: string, x: number, y: number) => { texts.push({ text: String(text), x, y }); },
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
  ok('tekst: begin en einde', barDateText('a', 'b') === 'a – b');
  ok('tekst: gelijke datums één keer', barDateText('a', 'a') === 'a');
  ok('tekst: alleen begin', barDateText('a', '') === NEUTRAL_BAR_DATE_WORDS.from('a'));
  ok('tekst: alleen einde', barDateText('', 'b') === NEUTRAL_BAR_DATE_WORDS.until('b'));
  ok('tekst: niets', barDateText('', '') === '');
  ok('tekst: de woorden van de taal', barDateText('a', 'b', { range: (x, y) => `${x} tot ${y}`, from: x => x, until: y => y }) === 'a tot b');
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
  const smal = render({ showBarDates: true, dateNotation: 'dmy', canvasWidth: 450 });
  const rect = smal.renderer.getTaskBarRect('lang');
  const r1 = inRow(smal.texts, 1);
  const naam = r1.find(t => t.text.startsWith('Gevel'));
  const datums = r1.find(t => t.text === RANGE);
  ok(`smal: naam afgekapt, datums heel (${fmt(r1)})`, naam !== undefined && naam.text.endsWith('…') && datums !== undefined);
  ok(`smal: label blijft achter de balk (${fmt(r1)})`, rect !== null && naam !== undefined && near(naam.x, rect.right + OUTSIDE_GAP));
  ok(`smal: binnen het canvas (${fmt(r1)})`, datums !== undefined && datums.x + w(RANGE) <= 450 - 4);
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

if (diffs.length) {
  for (const d of diffs) console.log(`XX ${d}`);
  console.log(`check-gantt-bar-dates: ${diffs.length} van ${checks} checks ROOD`);
  process.exit(1);
}
console.log(`check-gantt-bar-dates: alle ${checks} checks groen`);
checkVoltooid();
