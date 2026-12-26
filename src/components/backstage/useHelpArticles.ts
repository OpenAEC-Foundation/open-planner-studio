import { startTransition, useCallback, useEffect, useRef, useState } from 'react';
import { fetchHelpArticle, fetchHelpDocIndex } from '@/utils/helpArticlePrompt';
import { articleLang, isHelpSourceLang, type HelpArticleMeta, type HelpDocIndex, type HelpDocLang } from '@/utils/helpManifest';

type Article = Awaited<ReturnType<typeof fetchHelpArticle>> | null;
type Articles = ReadonlyMap<string, Article>;
const EMPTY_ARTICLES: Articles = new Map();
const base = import.meta.env.BASE_URL;

async function readArticle(id: string, want: HelpDocLang): Promise<Article> {
  try {
    return await fetchHelpArticle(base, id, want).catch(error => {
      if (want === 'en') throw error;
      return fetchHelpArticle(base, id, 'en');
    });
  } catch (error) {
    console.error(`[Help] Artikel "${id}" (taal ${want}, incl. EN-fallback) laden mislukt:`, error);
    return null;
  }
}

export function useHelpArticles(
  lang: HelpDocLang, manifest: readonly HelpArticleMeta[], selectedId: string | null, selectionNonce: number, searching: boolean,
) {
  const requested = useRef(new Set<string>());
  const [indexes, setIndexes] = useState<Partial<Record<HelpDocLang, HelpDocIndex | null>>>({});
  const [library, setLibrary] = useState<Partial<Record<HelpDocLang, Articles>>>({});
  const docIndex = isHelpSourceLang(lang) ? null : indexes[lang];
  const articles = library[lang] ?? EMPTY_ARTICLES;

  useEffect(() => {
    if (docIndex !== undefined || requested.current.has(lang)) return;
    requested.current.add(lang);
    void fetchHelpDocIndex(base, lang).then(index => {
      setIndexes(previous => ({ ...previous, [lang]: index }));
    });
  }, [lang, docIndex]);

  const load = useCallback((id: string) => {
    const key = `${lang}/${id}`;
    if (docIndex === undefined || requested.current.has(key)) return;
    requested.current.add(key);
    void readArticle(id, articleLang(id, lang, docIndex).lang).then(article => {
      if (!article) requested.current.delete(key);
      startTransition(() => {
        setLibrary(previous => ({
          ...previous, [lang]: new Map(previous[lang]).set(id, article),
        }));
      });
    });
  }, [lang, docIndex]);

  useEffect(() => {
    if (selectedId) load(selectedId);
  }, [load, selectedId, selectionNonce]);

  useEffect(() => {
    if (searching) for (const { id } of manifest) load(id);
  }, [load, manifest, searching]);

  const indexing = searching && manifest.some(a => !articles.has(a.id));
  return { articles, docIndex, indexing };
}
