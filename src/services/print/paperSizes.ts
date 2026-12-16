export type PaperGroup = 'isoA' | 'isoB' | 'ansi' | 'arch';
export type PaperUnit = 'mm' | 'in';

interface PaperSizeSpec {
  id: string;
  name: string;
  group: PaperGroup;
  unit: PaperUnit;
  width: number;
  height: number;
}

export const PAPER_SIZE_SPECS = [
  { id: 'A4', name: 'A4', group: 'isoA', unit: 'mm', width: 210, height: 297 },
  { id: 'A3', name: 'A3', group: 'isoA', unit: 'mm', width: 297, height: 420 },
  { id: 'A2', name: 'A2', group: 'isoA', unit: 'mm', width: 420, height: 594 },
  { id: 'A1', name: 'A1', group: 'isoA', unit: 'mm', width: 594, height: 841 },
  { id: 'B4', name: 'B4', group: 'isoB', unit: 'mm', width: 250, height: 353 },
  { id: 'B3', name: 'B3', group: 'isoB', unit: 'mm', width: 353, height: 500 },
  { id: 'Letter', name: 'Letter', group: 'ansi', unit: 'in', width: 8.5, height: 11 },
  { id: 'Legal', name: 'Legal', group: 'ansi', unit: 'in', width: 8.5, height: 14 },
  { id: 'Tabloid', name: 'Tabloid (ANSI B)', group: 'ansi', unit: 'in', width: 11, height: 17 },
  { id: 'ANSI-C', name: 'ANSI C', group: 'ansi', unit: 'in', width: 17, height: 22 },
  { id: 'ANSI-D', name: 'ANSI D', group: 'ansi', unit: 'in', width: 22, height: 34 },
  { id: 'ANSI-E', name: 'ANSI E', group: 'ansi', unit: 'in', width: 34, height: 44 },
  { id: 'ARCH-A', name: 'Arch A', group: 'arch', unit: 'in', width: 9, height: 12 },
  { id: 'ARCH-B', name: 'Arch B', group: 'arch', unit: 'in', width: 12, height: 18 },
  { id: 'ARCH-C', name: 'Arch C', group: 'arch', unit: 'in', width: 18, height: 24 },
  { id: 'ARCH-D', name: 'Arch D', group: 'arch', unit: 'in', width: 24, height: 36 },
  { id: 'ARCH-E1', name: 'Arch E1', group: 'arch', unit: 'in', width: 30, height: 42 },
  { id: 'ARCH-E', name: 'Arch E', group: 'arch', unit: 'in', width: 36, height: 48 },
] as const satisfies readonly PaperSizeSpec[];

export type PaperSize = typeof PAPER_SIZE_SPECS[number]['id'];
export type Orientation = 'portrait' | 'landscape';

export const PAPER_SIZES: readonly PaperSize[] = PAPER_SIZE_SPECS.map(spec => spec.id);

export const DEFAULT_PAPER_SIZE: PaperSize = 'A3';

const PT_PER_UNIT: Record<PaperUnit, number> = { mm: 72 / 25.4, in: 72 };

const roundPt = (pt: number): number => Math.round(pt * 100) / 100;

export const PAPER_PT: Record<PaperSize, { width: number; height: number }> = Object.fromEntries(
  PAPER_SIZE_SPECS.map(spec => [spec.id, {
    width: roundPt(spec.width * PT_PER_UNIT[spec.unit]),
    height: roundPt(spec.height * PT_PER_UNIT[spec.unit]),
  }]),
) as Record<PaperSize, { width: number; height: number }>;

export function paperSizeSpec(id: PaperSize): typeof PAPER_SIZE_SPECS[number] {
  return PAPER_SIZE_SPECS.find(spec => spec.id === id)!;
}

export function isPaperSize(value: unknown): value is PaperSize {
  return typeof value === 'string' && (PAPER_SIZES as readonly string[]).includes(value);
}

export function pagePt(paperSize: PaperSize, orientation: Orientation): { width: number; height: number } {
  const paper = PAPER_PT[paperSize];
  return orientation === 'landscape'
    ? { width: paper.height, height: paper.width }
    : { width: paper.width, height: paper.height };
}
