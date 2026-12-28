import type { Task } from '@/types/task';
import type { CPMResult } from '@/engine/scheduler/CPMSolver';
import { basename, stripExtension } from '@/utils/filePath';
import { shownStart, shownFinish } from '@/utils/taskDates';
import { parseInstant } from '@/utils/dateUtils';
import { isLeafTask, isSummaryTask } from '@/utils/taskHierarchy';
import { nameWithProjectCode } from '@/utils/projectCodeName';

export const DOC_PALETTE = [
  '#D97706', '#2563EB', '#16A34A', '#7C3AED',
  '#DB2777', '#0891B2', '#CA8A04', '#0D9488',
];

export function documentColor(seed: string): string {
  let h = 0;
  for (let i = 0; i < seed.length; i++) h = (h * 31 + seed.charCodeAt(i)) >>> 0;
  return DOC_PALETTE[h % DOC_PALETTE.length];
}

export function documentCode(title: string): string {
  const words = title.trim().split(/[\s\-_]+/).filter(Boolean);
  if (words.length === 0) return '–';
  if (words.length === 1) return words[0].slice(0, 2).toUpperCase();
  return (words[0][0] + words[1][0]).toUpperCase();
}

export function documentTitle(
  filePath: string | null,
  projectName: string,
  projectCode?: string | null,
  oneOfPlannings = false,
): string {
  if (filePath) {
    const file = stripExtension(basename(filePath));
    return oneOfPlannings && projectName ? `${file} · ${projectName}` : file;
  }
  if (projectCode) return nameWithProjectCode(projectName, projectCode);
  return projectName || '';
}

export const DEFAULT_PROJECT_FILE_BASE = 'project';
export function projectFileBase(projectName: string): string {
  return (projectName ?? '').trim() || DEFAULT_PROJECT_FILE_BASE;
}

export function documentFileBase(projectName: string, projectCode?: string | null): string {
  return projectFileBase(projectCode ? nameWithProjectCode(projectName, projectCode) : projectName);
}

export function untitledOrdinals(rawTitles: string[]): (number | undefined)[] {
  const untitledCount = rawTitles.filter((t) => !t).length;
  let seen = 0;
  return rawTitles.map((t) => {
    if (t) return undefined;
    seen++;
    return untitledCount > 1 && seen > 1 ? seen : undefined;
  });
}

export function displayDocumentTitle(
  raw: string,
  ordinal: number | undefined,
  untitledLabel: string,
): string {
  if (raw) return raw;
  return ordinal === undefined ? untitledLabel : `${untitledLabel} (${ordinal})`;
}

export function overviewTitles(titles: string[], paths: (string | null)[]): string[] {
  const labels = titles.map((title, i) =>
    titles.indexOf(title) === titles.lastIndexOf(title) ? title : paths[i] || title);
  if (new Set(labels).size === labels.length) return labels;
  return labels.map((label, i) => `#${i + 1} · ${label}`);
}

interface DocStats {
  taskCount: number;
  criticalCount: number;
  endDate: string | null;
}

export function buildStats(tasks: Task[], cpm: CPMResult | null, projectEnd: string): DocStats {
  let taskCount = 0;
  let criticalCount = cpm?.criticalPath.length ?? 0;
  for (const task of tasks) {
    if (isLeafTask(task)) taskCount++;
    if (!cpm && task.time.isCritical) criticalCount++;
  }
  return { taskCount, criticalCount, endDate: cpm?.projectEnd || projectEnd || null };
}

export interface ThumbBar {
  topPct: number;
  leftPct: number;
  widthPct: number;
  color: string;
}

export function buildThumbnail(tasks: Task[], identityColor: string, maxBars = 9): ThumbBar[] {
  type Point = { start: number; end: number; ms: boolean; crit: boolean };
  const byStart = (a: Point, b: Point) => a.start - b.start;
  const points: Point[] = [];
  const limit = Number.isInteger(maxBars) && maxBars > 0 ? maxBars : Infinity;
  const batchSize = Math.max(128, 2 * limit);
  let startCutoff = Infinity;
  let maxEnd = -Infinity;
  for (const t of tasks) {
    if (isSummaryTask(t)) continue;
    const startStr = shownStart(t);
    if (!startStr) continue;
    const start = parseInstant(startStr).getTime();
    if (Number.isNaN(start)) continue;
    const finStr = shownFinish(t);
    const endRaw = finStr && finStr !== startStr ? parseInstant(finStr).getTime() : start;
    const end = Number.isNaN(endRaw) ? start : Math.max(endRaw, start);
    maxEnd = Math.max(maxEnd, end);
    if (start >= startCutoff) continue;
    points.push({ start, end, ms: t.isMilestone, crit: t.time.isCritical });
    if (points.length === batchSize) {
      points.sort(byStart);
      points.length = limit;
      startCutoff = points[limit - 1].start;
    }
  }
  if (points.length === 0) return [];

  points.sort(byStart);
  const min = points[0].start;
  const span = Math.max(1, maxEnd - min);
  const shown = points.slice(0, maxBars);
  return shown.map((p, i) => ({
    topPct: shown.length === 1 ? 46 : (i / (shown.length - 1)) * 84 + 8,
    leftPct: ((p.start - min) / span) * 100,
    widthPct: Math.max(3, ((p.end - p.start) / span) * 100),
    color: p.crit ? 'var(--theme-critical-text)' : p.ms ? 'var(--color-task-milestone)' : identityColor,
  }));
}
