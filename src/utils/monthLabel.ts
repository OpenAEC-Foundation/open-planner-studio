export function gregoryBaseLocale(locale: string): string {
  const base = locale.split('-u-')[0] || 'en';
  try {
    return Intl.DateTimeFormat.supportedLocalesOf(base).length > 0 ? base : 'en';
  } catch {
    return 'en';
  }
}

export function gregorianDateFormat(locale: string, options: Intl.DateTimeFormatOptions): Intl.DateTimeFormat {
  const utc = { ...options, timeZone: 'UTC' };
  try {
    return new Intl.DateTimeFormat(`${gregoryBaseLocale(locale)}-u-ca-gregory-nu-latn`, utc);
  } catch {
    return new Intl.DateTimeFormat('en-u-ca-gregory-nu-latn', utc);
  }
}

export function makeMonthLabeler(locale: string): (isoMonthStart: string) => string {
  const fmt = gregorianDateFormat(locale, { month: 'short', year: 'numeric' });
  return (iso) => {
    const [y, m] = iso.split('-').map(Number);
    return fmt.format(new Date(Date.UTC(y, m - 1, 1)));
  };
}

export function localizedMonths(locale: string, month: 'long' | 'short'): string[] {
  const formatter = gregorianDateFormat(locale, { month });
  return Array.from({ length: 12 }, (_, i) => formatter.format(new Date(Date.UTC(2000, i, 15))));
}
