const globals = globalThis as unknown as Record<string, unknown>;
globals.document = { documentElement: {} };
globals.getComputedStyle = () => ({ getPropertyValue: () => '' });

import { useAppStore } from '@/state/appStore';
import { GanttRenderer } from '@/engine/renderer/GanttRenderer';
import { MANUAL_BRACKET, paintManualBrackets } from '@/engine/renderer/barPaint';
import { PRINT_PALETTE } from '@/engine/renderer/themePalette';
import { renderReport, type PrintOptions } from '@/services/print/printPreview';
import type { Draw2D } from '@/services/pdf/draw2d';
import type { Task } from '@/types/task';
import { computedStart } from '@/utils/taskDates';
import type { ViewRow } from '@/engine/view/visibleRows';
import { createCheckKit } from './checkKit';

const { eq, finish } = createCheckKit();
const S = () => useAppStore.getState();
const taskOf = (id: string): Task => S().tasks.find(t => t.id === id)!;

interface Rect { x: number; y: number; w: number; h: number; color: string }

const isBracketStroke = (r: Rect) => Math.abs(r.w - MANUAL_BRACKET.stroke) < 1e-9 && r.h > MANUAL_BRACKET.lip;

function screenRects(rows: ViewRow[]): Rect[] {
  const rects: Rect[] = [];
  const noop = () => {};
  const ctx = {
    fillStyle: '', strokeStyle: '', lineWidth: 1, font: '', textAlign: '', textBaseline: '',
    globalAlpha: 1, lineCap: '', lineJoin: '', shadowBlur: 0, shadowColor: '',
    fillRect(x: number, y: number, w: number, h: number) { rects.push({ x, y, w, h, color: String(this.fillStyle) }); },
    strokeRect: noop, clearRect: noop, beginPath: noop, closePath: noop,
    moveTo: noop, lineTo: noop, arc: noop, arcTo: noop, ellipse: noop, rect: noop, roundRect: noop,
    fill: noop, stroke: noop, save: noop, restore: noop, clip: noop,
    translate: noop, scale: noop, rotate: noop,
    setLineDash: noop, getLineDash: () => [], fillText: noop, strokeText: noop,
    measureText: (text: string) => ({ width: String(text).length * 6 }),
    createLinearGradient: () => ({ addColorStop: noop }),
    createPattern: () => null,
    quadraticCurveTo: noop, bezierCurveTo: noop, drawImage: noop,
  };
  const state = S();
  new GanttRenderer(ctx as unknown as CanvasRenderingContext2D, {
    rows,
    sequences: [],
    calendar: state.calendar,
    view: { ...state.view, scrollX: 0, scrollY: 0 },
    selectedTaskIds: [],
    canvasWidth: 1200,
    canvasHeight: 400,
    rowHeight: 28,
    headerHeight: 60,
  }).render();
  return rects;
}

function strokesPerRow(rects: Rect[], rowCount: number): number[] {
  const counts = new Array<number>(rowCount).fill(0);
  for (const r of rects.filter(isBracketStroke)) {
    const row = Math.floor((r.y + r.h / 2 - 60) / 28);
    if (row >= 0 && row < rowCount) counts[row]++;
  }
  return counts;
}

function printRects(
  tasks: Task[], timeWindow?: { from: string; to: string }, customZoom = 20,
): { rects: Rect[]; textRects: Rect[]; tableWidth: number; width: number } {
  const rects: Rect[] = [];
  const st: Record<string, unknown> = { font: '', fillStyle: '', strokeStyle: '', lineWidth: 0, textAlign: 'left', textBaseline: 'alphabetic' };
  const noop = () => {};
  const d2d = {
    get font() { return st.font; }, set font(v) { st.font = v; },
    get fillStyle() { return st.fillStyle; }, set fillStyle(v) { st.fillStyle = v; },
    get strokeStyle() { return st.strokeStyle; }, set strokeStyle(v) { st.strokeStyle = v; },
    get lineWidth() { return st.lineWidth; }, set lineWidth(v) { st.lineWidth = v; },
    get textAlign() { return st.textAlign; }, set textAlign(v) { st.textAlign = v; },
    get textBaseline() { return st.textBaseline; }, set textBaseline(v) { st.textBaseline = v; },
    setLineDash: noop, strokeRect: noop, beginPath: noop, moveTo: noop, lineTo: noop,
    closePath: noop, fill: noop, stroke: noop, roundRect: noop, fillText: noop,
    fillRect(x: number, y: number, w: number, h: number) { rects.push({ x, y, w, h, color: String(st.fillStyle) }); },
    measureText: (t: string) => ({ width: t.length * 6 }),
  } as unknown as Draw2D;
  const options = {
    showCritical: false, showFloat: false, showDeps: false, showWeekends: true, showLegend: false,
    showTaskNames: false, showCompletion: false, autoFit: false, customZoom,
    paperSize: 'A3', orientation: 'landscape', companyName: '', barColorSelection: { mode: 'critical' },
    activityCodeTypes: [], customFieldDefs: [], dateNotation: 'dmy',
    ...(timeWindow ? { timeWindow } : {}),
  } as unknown as PrintOptions;
  const result = renderReport(() => d2d, tasks, [], S().calendar, 'P', options);
  const textRects = rects.filter(r => r.color === PRINT_PALETTE.text);
  return { rects: textRects.filter(isBracketStroke), textRects, tableWidth: result.tableWidth, width: result.width };
}

S().newProject();
const manualMilestone = S().addTask({ name: 'Oplevering', isMilestone: true });
const autoMilestone = S().addTask({ name: 'Keuring', isMilestone: true });
const groupManual = S().addTask({ name: 'Sleutel', isMilestone: true });
const groupAuto = S().addTask({ name: 'Vergunning', isMilestone: true });
const pairA = S().addTask({ name: 'Start bouw', isMilestone: true });
const pairB = S().addTask({ name: 'Start werk', isMilestone: true });
const bar = S().addTask({ name: 'Ruwbouw' });
S().updateTask(bar, { time: { ...taskOf(bar).time, scheduleDuration: 5 } });
S().runCPM();
S().setTasksManuallyScheduled([manualMilestone, groupManual, bar], true);
S().runCPM();
eq('fixture: handmatige mijlpaal', [taskOf(manualMilestone).manuallyScheduled, taskOf(manualMilestone).isMilestone], [true, true]);

const taskRow = (id: string): ViewRow => ({ kind: 'task', rowKey: id, task: taskOf(id), depth: 0, dimmed: false });
const runRow = (key: string, ids: string[]): ViewRow => ({ kind: 'milestones', rowKey: key, tasks: ids.map(taskOf), depth: 0, dimmed: false });
const rows: ViewRow[] = [
  taskRow(manualMilestone),
  taskRow(autoMilestone),
  runRow('gemengd', [groupManual, groupAuto]),
  runRow('automatisch', [pairA, pairB]),
  taskRow(bar),
];
eq('scherm: haken per rij (handmatige mijlpaal, automatische, gemengde groep, automatische groep, balk)',
  strokesPerRow(screenRects(rows), rows.length), [2, 0, 2, 0, 2]);

const printed = printRects([taskOf(manualMilestone), taskOf(autoMilestone), taskOf(bar)]);
eq('afdruk: haken rond de handmatige mijlpaal en de balk, niet rond de automatische mijlpaal', printed.rects.length, 4);

const inside = (p: { rects: Rect[]; tableWidth: number; width: number }) =>
  p.rects.every(r => r.x >= p.tableWidth - 1e-9 && r.x + r.w <= p.width + 1e-9);
const edgeBar: Task = {
  ...taskOf(bar),
  time: {
    ...taskOf(bar).time,
    scheduleStart: '2026-06-01T00:00', scheduleFinish: '2026-06-06T00:00',
    earlyStart: '2026-06-01T00:00', earlyFinish: '2026-06-06T00:00',
  },
};
const windowed = printRects([edgeBar], { from: '2026-06-01', to: '2026-06-05' });
eq('afdruk met tijdvak: beide haken getekend', windowed.rects.length, 2);
eq('afdruk met tijdvak: balk precies op de vensterranden houdt haar haken binnen de grafiek', inside(windowed), true);
const milestoneDay = (computedStart(taskOf(manualMilestone)) ?? '').slice(0, 10);
const windowedMilestone = printRects([taskOf(manualMilestone)], { from: milestoneDay, to: milestoneDay });
eq('afdruk met tijdvak: haken rond een mijlpaal aan de rand blijven binnen de grafiek',
  windowedMilestone.rects.length === 2 && inside(windowedMilestone), true);

const painted: Rect[] = [];
paintManualBrackets(
  { fillStyle: '', fillRect(x, y, w, h) { painted.push({ x, y, w, h, color: String(this.fillStyle) }); } },
  335, 336, 10, 8, '#000', undefined, { min: 335, max: 336 },
);
eq('haken in een smalle grafiek: niets buiten de grenzen',
  painted.filter(r => r.x < 335 - 1e-9 || r.x + r.w > 336 + 1e-9).map(r => [r.x, r.w]), []);
eq('haken in een smalle grafiek: geen lege rechthoeken', painted.every(r => r.w > 0 && r.h > 0), true);

const narrow = printRects([edgeBar], { from: '2026-06-01', to: '2026-06-05' }, 0.2);
eq('afdruk met tijdvak op kleine schaal: haken blijven binnen de grafiek',
  narrow.textRects.filter(r => r.x < narrow.tableWidth - 1e-9 || r.x + r.w > narrow.width + 1e-9).map(r => [r.x, r.w]), []);

finish('check-handmatig-plannen-tekening');
