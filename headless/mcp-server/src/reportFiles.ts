import i18next from 'i18next';
import { localeDirection, pluralLocale, type Locale } from '@/i18n/locales';
import type { ReportAssets } from '@/services/pdf/reportAssets';
import type { ReportTranslations } from '@/services/print/ganttReportOptions';
import { ASSET, type HeadlessPlatform } from './platform';

export const REPORT_NAMESPACES = ['common', 'task', 'report'] as const;
export type ReportBundles = Record<typeof REPORT_NAMESPACES[number], Record<string, unknown>>;

export interface ReportFiles extends ReportAssets {
  locale(language: Locale): Promise<ReportBundles>;
}

export function assetReportFiles(asset: HeadlessPlatform['asset']): ReportFiles {
  const json = async (language: Locale, namespace: string) => {
    const bytes = await asset(ASSET.locale(language, namespace));
    if (bytes === null) throw new Error(`The report texts in '${language}' are missing from this server.`);
    return JSON.parse(new TextDecoder().decode(bytes)) as Record<string, unknown>;
  };
  return {
    async bytes(name) {
      const bytes = await asset(ASSET.report(name));
      if (bytes === null) throw new Error(`The report file '${name}' is missing from this server.`);
      return bytes;
    },
    async locale(language) {
      const [common, task, report] = await Promise.all(REPORT_NAMESPACES.map((namespace) => json(language, namespace)));
      return { common, task, report };
    },
  };
}

export function reportTranslationsFrom(files: ReportFiles): (language: Locale | undefined) => Promise<ReportTranslations> {
  const made = new Map<Locale, Promise<ReportTranslations>>();
  const make = async (lng: Locale): Promise<ReportTranslations> => {
    const [own, en] = await Promise.all([files.locale(lng), lng === 'en' ? null : files.locale('en')]);
    const i18n = i18next.createInstance();
    await i18n.init({
      resources: { [lng]: own, ...(en ? { en } : {}) },
      lng,
      fallbackLng: 'en',
      ns: [...REPORT_NAMESPACES],
      defaultNS: 'common',
      interpolation: { escapeValue: false },
      showSupportNotice: false,
    });
    const { pluralResolver } = i18n.services;
    const ruleFor = pluralResolver.getRule.bind(pluralResolver);
    pluralResolver.getRule = (code: string, options?: object) => ruleFor(pluralLocale(code), options);
    return {
      report: i18n.getFixedT(lng, 'report'),
      common: i18n.getFixedT(lng, 'common'),
      task: i18n.getFixedT(lng, 'task'),
      language: lng,
      dir: localeDirection(lng),
    };
  };
  return (language = 'en') => {
    let pending = made.get(language);
    if (!pending) {
      pending = make(language);
      pending.catch(() => made.delete(language));
      made.set(language, pending);
    }
    return pending;
  };
}
