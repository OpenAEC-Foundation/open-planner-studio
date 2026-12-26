import {
  articleLang, isHelpDocLang, isHelpSourceLang, resolveHelpDocLang, type HelpDocIndex, type HelpDocLang,
} from '@/utils/helpManifest';
import { promptBlocksOf } from '@/utils/miniMarkdown';
import { readLocal } from '@/utils/settingsStore';
import { AI_CONNECTION_HELP_ARTICLE_ID } from '@/state/helpArticles';
import { fetchTextAsset } from '@/utils/textAsset';

export const HELP_DOCS_LANG_KEY = 'ops-docs-locale';

export async function fetchHelpDocIndex(base: string, lang: HelpDocLang): Promise<HelpDocIndex | null> {
  try {
    const res = await fetch(`${base}docs/${lang}/index.json`);
    if (!res.ok) return null;
    const data: unknown = await res.json();
    return data && typeof data === 'object' && !Array.isArray(data) ? data as HelpDocIndex : null;
  } catch {
    return null;
  }
}

export async function fetchHelpArticle(base: string, id: string, lang: HelpDocLang) {
  const text = await fetchTextAsset(`${base}docs/${lang}/${id}.md`);
  if (id === AI_CONNECTION_HELP_ARTICLE_ID && !isHelpSourceLang(lang) && !promptBlocksOf(text)[0]?.includes('open-planner-studio-mcp-')) {
    return { text: await fetchTextAsset(`${base}docs/en/${id}.md`), lang: 'en' as const };
  }
  return { text, lang };
}

const firstPrompt = async (base: string, id: string, lang: HelpDocLang): Promise<string | null> =>
  promptBlocksOf((await fetchHelpArticle(base, id, lang)).text)[0] ?? null;

export async function loadHelpArticlePrompt(
  id: string,
  uiLang: string,
  base: string = import.meta.env.BASE_URL,
): Promise<string | null> {
  const saved = readLocal(HELP_DOCS_LANG_KEY);
  const { lang } = resolveHelpDocLang(uiLang, isHelpDocLang(saved) ? saved : null);
  const want = isHelpSourceLang(lang) ? lang : articleLang(id, lang, await fetchHelpDocIndex(base, lang)).lang;
  const shown = await firstPrompt(base, id, want).catch(() => undefined);
  if (shown) return shown;
  return want === 'en' ? null : firstPrompt(base, id, 'en');
}
