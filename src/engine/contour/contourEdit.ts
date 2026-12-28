import { CONTOUR_SHAPE_VALUES, slotWeightsFromValues, type ContourShape } from './contourEngine';

export function shapeSlotWork(shape: ContourShape, totalWorkMinutes: number, slotCount: number): number[] {
  const n = Math.max(0, Math.floor(slotCount));
  if (n === 0) return [];
  const total = Number.isFinite(totalWorkMinutes) && totalWorkMinutes > 0 ? totalWorkMinutes : 0;
  return slotWeightsFromValues(CONTOUR_SHAPE_VALUES[shape], n).map((w) => w * total);
}

export const EDITABLE_CONTOUR_SHAPES: readonly ContourShape[] = [
  'FLAT', 'BACK_LOADED', 'FRONT_LOADED', 'DOUBLE_PEAK', 'EARLY_PEAK', 'LATE_PEAK', 'BELL', 'TURTLE',
];
