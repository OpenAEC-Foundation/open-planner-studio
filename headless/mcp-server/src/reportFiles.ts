import { promises as fsp } from 'node:fs';
import path from 'node:path';
import i18next from 'i18next';
import { localeDirection, pluralLocale, type Locale } from '@/i18n/locales';
import type { ReportAssets } from '@/services/pdf/reportAssets';
import type { ReportTranslations } from '@/services/print/ganttReportOptions';

export const REPORT_NAMESPACES = ['common', 'task', 'report'] as const;
export type ReportBundles = Record<typeof REPORT_NAMESPACES[number], Record<string, unknown>>;

export interface ReportFiles extends ReportAssets {
  locale(language: Locale): Promise<ReportBundles>;
}

export function embeddedReportFiles(files: Readonly<Record<string, string>>, locales: Readonly<Record<string, string>>): ReportFiles {
  return {
    async bytes(name) {
      const base64 = Object.prototype.hasOwnProperty.call(files, name) ? files[name] : undefined;
      if (base64 === undefined) throw new Error(`The report file '${name}' is missing from this server.`);
      return new Uint8Array(Buffer.from(base64, 'base64'));
    },
    async locale(language) {
      const json = Object.prototype.hasOwnProperty.call(locales, language) ? locales[language] : undefined;
      if (json === undefined) throw new Error(`The report texts in '${language}' are missing from this server.`);
      return JSON.parse(json) as ReportBundles;
    },
  };
}

export function checkoutReportFiles(repo: string): ReportFiles {
  const pdf = path.join(repo, 'src/services/pdf');
  return {
    async bytes(name) {
      return new Uint8Array(await fsp.readFile(path.join(pdf, name.endsWith('.wasm') ? 'vendor' : 'fonts', name)));
    },
    async locale(language) {
      const read = async (ns: string) => JSON.parse(await fsp.readFile(path.join(repo, 'src/i18n/locales', language, `${ns}.json`), 'utf8')) as Record<string, unknown>;
      const [common, task, report] = await Promise.all(REPORT_NAMESPACES.map(read));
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
