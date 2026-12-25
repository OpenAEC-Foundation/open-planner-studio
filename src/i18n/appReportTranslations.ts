import i18n, { loadLocale, localeDirection, type Locale } from './config';
import type { ReportTranslations } from '@/services/print/ganttReportOptions';

export async function appReportTranslations(language: Locale | undefined): Promise<ReportTranslations> {
  const lng = language ?? i18n.language;
  await loadLocale(lng as Locale);
  return {
    report: i18n.getFixedT(lng, 'report'),
    common: i18n.getFixedT(lng, 'common'),
    task: i18n.getFixedT(lng, 'task'),
    language: lng,
    dir: localeDirection(lng),
  };
}
