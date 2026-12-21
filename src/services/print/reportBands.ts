import { PRINT_PALETTE as COLORS } from '@/engine/renderer/themePalette';
import { ellipsize, wrapText } from '@/engine/renderer/textFit';
import type { Draw2D } from '@/services/pdf/draw2d';
import { diffCalendarDays, parseDate } from '@/utils/dateUtils';
import { displayDate, displayDateTime } from '@/utils/displayDate';
import type { ReportLogoSize } from '@/utils/houseStyle';
import { ZONE_POSITIONS, zoneEdges, type BandLayout, type ReportBand, type ReportField, type ReportZones, type ZoneContent, type ZonePosition } from '@/utils/reportZones';
import { statusDateAsUsed } from '@/utils/statusDateTime';
import type { PrintOptions } from './printPreview';
import type { PageNumberAnchor } from './tileLayout';

const LOGO_HEIGHT: Record<ReportLogoSize, number> = { small: 32, medium: 48, large: 72 };

export interface BandMetrics {
  s(value: number): number;
  font(size: number, bold?: boolean): string;
}

function imageIn(field: ZoneContent, options: PrintOptions) {
  if (typeof field !== 'string') return field.kind === 'image' ? field : undefined;
  if (field === 'logo' && options.logo) return { image: options.logo, size: options.logoSize ?? 'medium' };
}

export function bandHeight(layout: BandLayout, band: ReportBand, options: PrintOptions) {
  if (!layout.visible) return 0;
  const fields = ZONE_POSITIONS.map(pos => layout[pos]);
  const logoHeight = Math.max(...fields.map(field => {
    const item = imageIn(field, options);
    return item ? LOGO_HEIGHT[item.size] + 16 : 0;
  }));
  const textHeight = band === 'header' || fields.includes('projectInfo') ? 64 : options.showLegend ? 32 : 50;
  return Math.max(textHeight, logoHeight);
}

interface BandLine { text: string; size: number; bold?: boolean }

export function reportFields(projectName: string, options: PrintOptions, hours: boolean) {
  const { labels, projectStartDate, projectEndDate, projectAuthor, companyName } = options;
  const notation = options.dateNotation ?? 'dmy';
  const date = new Date().toLocaleDateString(options.locale ?? 'nl', { day: '2-digit', month: 'long', year: 'numeric' });
  const printed = `${labels?.printed ?? 'Printed:'} ${date}`;
  const period = [
    projectStartDate && `${labels?.projectStart ?? 'Start:'} ${displayDate(projectStartDate, notation)}`,
    projectEndDate && `${labels?.projectEnd ?? 'End:'} ${displayDate(projectEndDate, notation)}`,
    projectStartDate && projectEndDate && `${labels?.projectDuration ?? 'Duration:'} ${diffCalendarDays(parseDate(projectStartDate), parseDate(projectEndDate))}${labels?.daySuffix ?? 'd'}`,
  ].filter(Boolean).join('  |  ');
  const status = options.statusDate && displayDateTime(statusDateAsUsed(options.statusDate, hours), notation, options.timeNotation ?? '24h');
  const byline = [companyName, projectAuthor, printed].filter(Boolean).join('  |  ');
  const name = { text: projectName, size: 14, bold: true };
  const contact = (options.contactLines ?? []).filter(Boolean).slice(0, 2);
  return {
    empty: [], pageNumber: [], logo: [],
    projectName: [name],
    projectInfo: [name, { text: byline, size: 9 }, { text: period, size: 9 }],
    projectPrint: [{ text: projectName, size: 10, bold: true }, { text: printed, size: 8 }],
    company: [{ text: companyName, size: 11, bold: true }],
    author: [{ text: projectAuthor ?? '', size: 10 }],
    contact: contact.map(text => ({ text, size: 8 })),
    period: [{ text: period, size: 9 }],
    reportType: [{ text: options.reportTitle ?? 'Gantt', size: 10, bold: true }],
    statusDate: status ? [{ text: labels?.statusDate ?? 'Status date', size: 8 }, { text: status, size: 10, bold: true }] : [],
    printed: [{ text: printed, size: 9 }],
  } satisfies Record<ReportField, BandLine[]>;
}

interface BandBox { top: number; height: number; width: number }

function zoneBox(layout: BandLayout, pos: ZonePosition, box: BandBox, m: BandMetrics) {
  const align = layout.align?.[pos] ?? pos;
  const [a, b] = zoneEdges(layout, pos);
  const x = box.width * a / 100;
  const w = box.width * (b - a) / 100;
  const pad = Math.min(m.s(10), w / 5);
  return {
    align,
    x: align === 'left' ? x + pad : align === 'right' ? x + w - pad : x + w / 2,
    y: box.top + box.height / 2, room: w - 2 * pad,
  };
}

export function numberAnchor(zones: ReportZones, boxes: Record<ReportBand, BandBox>, m: BandMetrics, d: Draw2D): PageNumberAnchor | undefined {
  for (const band of ['header', 'footer'] as const) {
    const pos = ZONE_POSITIONS.find(key => zones[band][key] === 'pageNumber');
    if (!pos || !boxes[band].height) continue;
    const { x, y, room, align } = zoneBox(zones[band], pos, boxes[band], m);
    d.font = m.font(8);
    const width = (text: string) => d.measureText(text).width / m.s(1);
    const digitWidths = [...'0123456789'].map(width);
    return { x, y, align, room, digitWidths, separatorWidth: width(' / ') };
  }
  return undefined;
}

function shortLines(d: Draw2D, m: BandMetrics, value: string, room: number): BandLine[] {
  const text = value.trim();
  if (!text) return [];
  d.font = m.font(10, true);
  const parts = text.includes('\n') ? text.split('\n') : wrapText(d, text, room);
  const lines: BandLine[] = [{ text: parts[0] ?? '', size: 10, bold: true }];
  if (parts.length > 1) lines.push({ text: parts.slice(1).join(' '), size: 9 });
  return lines;
}

export function drawBand(
  d: Draw2D, m: BandMetrics, band: ReportBand, layout: BandLayout, box: BandBox,
  fields: Record<ReportField, BandLine[]>, options: PrintOptions,
) {
  if (!box.height) return;
  const header = band === 'header';
  d.fillStyle = header ? COLORS.bg : COLORS.surface;
  d.fillRect(0, box.top, box.width, box.height);
  d.strokeStyle = header ? COLORS.borderDark : COLORS.border;
  d.lineWidth = header ? 1 : 0.6;
  if (header) d.strokeRect(0.5, 0.5, box.width - 1, box.height - 1);
  else {
    d.beginPath();
    d.moveTo(0, box.top);
    d.lineTo(box.width, box.top);
    d.stroke();
  }
  d.textBaseline = 'middle';
  for (const pos of ZONE_POSITIONS) {
    const field = layout[pos];
    const { x, y, room, align } = zoneBox(layout, pos, box, m);
    const item = imageIn(field, options);
    if (item) {
      const logo = item.image;
      const scale = Math.min(m.s(LOGO_HEIGHT[item.size]) / logo.height, room / logo.width);
      const w = logo.width * scale;
      const h = logo.height * scale;
      d.drawImage(logo, x - (align === 'center' ? w / 2 : align === 'right' ? w : 0), y - h / 2, w, h);
      continue;
    }
    const lines = typeof field === 'string' ? fields[field].filter(line => line.text)
      : field.kind === 'text' ? shortLines(d, m, field.text, room) : [];
    d.textAlign = align;
    const step = m.s(lines.length > 2 || header ? 16 : 13);
    for (const [index, line] of lines.entries()) {
      d.font = m.font(line.size, line.bold);
      d.fillStyle = line.bold ? COLORS.text : COLORS.textSecondary;
      const text = ellipsize(d, line.text, room);
      if (text) d.fillText(text, x, y + (index - (lines.length - 1) / 2) * step);
    }
  }
  d.textAlign = 'left';
  d.textBaseline = 'alphabetic';
}
