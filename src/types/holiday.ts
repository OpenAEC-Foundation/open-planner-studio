export interface Holiday {
  name: string;
  startDate: string;
  endDate: string;
}

export const HOLIDAY_COUNTRIES = [
  'NL', 'DE', 'BE', 'FR', 'UK', 'AT', 'CH', 'US', 'CA', 'BO',
  'ES', 'IT', 'PL', 'PT', 'CZ', 'SE', 'DK', 'NO', 'FI', 'MX',
] as const;
export type HolidayCountry = typeof HOLIDAY_COUNTRIES[number];
