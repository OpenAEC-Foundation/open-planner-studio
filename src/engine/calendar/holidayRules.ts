import type { HolidayCountry } from '@/types/holiday';
export type HolidayRule =
  | { kind: 'fixed'; month: number; day: number; days?: number;
      substitute?: 'nl-kingsday' | 'weekend-to-monday' | 'us-federal' | 'sunday-to-monday' | 'ca-boxing-day' }
  | { kind: 'easter'; offset: number; days?: number }
  | { kind: 'nth-weekday'; month: number; weekday: 1 | 2 | 3 | 4 | 5 | 6 | 7;
      nth: 1 | 2 | 3 | 4 | 'last' }
  | { kind: 'weekday-before'; month: number; day: number; weekday: number }
  | { kind: 'weekday-on-after'; month: number; day: number; weekday: number };

export interface HolidayDef {
  id: string;
  name: string;
  rule: HolidayRule;
  ruleByYear?: Readonly<Partial<Record<number, HolidayRule>>>;
  onlyYear?: number;
  regions?: string[];
  optional?: boolean;
  lustrumOnly?: boolean;
  cycle?: { every: number; anchor: number };
  fromYear?: number;
  untilYear?: number;
  excludedYears?: readonly number[];
}

export interface HolidaySet {
  country: HolidayCountry;
  regions?: { id: string; name: string }[];
  defs: HolidayDef[];
  nationalDefs?: HolidayDef[];
}
