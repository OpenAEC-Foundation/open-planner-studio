const SOURCE_AND_RECORD_BUDGET = 256 * 1024 * 1024;
const RECORD_BUDGET = 80 * 1024 * 1024;

export function stepInstanceBudget(sourceLength: number): number {
  return Math.max(0, Math.min(RECORD_BUDGET, SOURCE_AND_RECORD_BUDGET - 2 * sourceLength));
}
