import i18n from './config';
import { gregorianDateFormat, localizedMonths } from '@/utils/monthLabel';

function uiLocale(locale?: string): string {
  return locale || i18n.language || 'nl';
}

export function formatDisplayDate(d: Date, locale?: string): string {
  return gregorianDateFormat(uiLocale(locale), { day: 'numeric', month: 'short', year: 'numeric' }).format(d);
}

export function getLocalizedMonths(locale?: string): string[] {
  return localizedMonths(uiLocale(locale), 'long');
}

export function getLocalizedMonthsShort(locale?: string): string[] {
  return localizedMonths(uiLocale(locale), 'short');
}
