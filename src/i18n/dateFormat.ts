import i18n from './config';
import { gregorianDateFormat, localizedMonths } from '@/utils/monthLabel';

function uiLocale(locale?: string): string {
  return locale || i18n.language || 'nl';
}

let displayDate: { language: string; formatter: Intl.DateTimeFormat } | undefined;

export function formatDisplayDate(d: Date, locale?: string): string {
  const language = uiLocale(locale);
  if (displayDate?.language !== language) {
    displayDate = { language, formatter: gregorianDateFormat(language, { day: 'numeric', month: 'short', year: 'numeric' }) };
  }
  return displayDate.formatter.format(d);
}

export function getLocalizedMonths(locale?: string): string[] {
  return localizedMonths(uiLocale(locale), 'long');
}

export function getLocalizedMonthsShort(locale?: string): string[] {
  return localizedMonths(uiLocale(locale), 'short');
}
