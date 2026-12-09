import { doneBarTones } from './themePalette';

export interface BarPainter {
  fillStyle: string | CanvasGradient | CanvasPattern;
  beginPath(): void;
  roundRect(x: number, y: number, w: number, h: number, r: readonly [number, number, number, number]): void;
  fill(): void;
}

const SEAM_OVERLAP = 1;

function fillSided(d: BarPainter, x1: number, x2: number, y: number, h: number, r: number, roundLeft: boolean, roundRight: boolean): void {
  if (x2 <= x1 || h <= 0) return;
  const rl = roundLeft ? r : 0;
  const rr = roundRight ? r : 0;
  d.beginPath();
  d.roundRect(x1, y, x2 - x1, h, [rl, rr, rr, rl]);
  d.fill();
}

export function paintProgressBarPiece(
  d: BarPainter,
  x1: number, x2: number, y: number, h: number, r: number,
  base: string, progressX: number, dark: boolean,
  roundLeft = true, roundRight = true,
): void {
  if (x2 <= x1) return;
  const doneTo = Math.max(x1, Math.min(x2, progressX));
  if (x2 > doneTo) {
    const from = doneTo > x1 ? Math.max(x1, doneTo - SEAM_OVERLAP) : x1;
    d.fillStyle = base;
    fillSided(d, from, x2, y, h, r, doneTo <= x1 && roundLeft, roundRight);
  }
  if (doneTo > x1) {
    d.fillStyle = doneBarTones(base, dark).fill;
    fillSided(d, x1, doneTo, y, h, r, roundLeft, doneTo >= x2 && roundRight);
  }
}

export interface BracketPainter {
  fillStyle: string | CanvasGradient | CanvasPattern;
  fillRect(x: number, y: number, w: number, h: number): void;
}

export const MANUAL_BRACKET = { reach: 2, stroke: 1.5, lip: 3 } as const;

export function paintManualBrackets(
  d: BracketPainter,
  x1: number, x2: number, y: number, h: number, color: string,
  sides: { left: boolean; right: boolean } = { left: true, right: true },
  bounds: { min: number; max: number } = { min: -Infinity, max: Infinity },
): void {
  const { reach, stroke, lip } = MANUAL_BRACKET;
  const top = y - reach;
  const height = h + 2 * reach;
  const fill = (x: number, rectY: number, w: number, rectH: number) => {
    const left = Math.max(x, bounds.min);
    const right = Math.min(x + w, bounds.max);
    if (right > left) d.fillRect(left, rectY, right - left, rectH);
  };
  d.fillStyle = color;
  if (sides.left) {
    const x = Math.max(x1 - reach, bounds.min);
    fill(x, top, stroke, height);
    fill(x, top, lip, stroke);
    fill(x, top + height - stroke, lip, stroke);
  }
  if (sides.right) {
    const x = Math.min(x2 + reach, bounds.max);
    fill(x - stroke, top, stroke, height);
    fill(x - lip, top, lip, stroke);
    fill(x - lip, top + height - stroke, lip, stroke);
  }
}
