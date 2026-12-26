import { startTransition, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { fetchHelpArticle, fetchHelpDocIndex } from '@/utils/helpArticlePrompt';
import { articleLang, isHelpSourceLang, type HelpArticleMeta, type HelpDocIndex, type HelpDocLang } from '@/utils/helpManifest';

type Article = Awaited<ReturnType<typeof fetchHelpArticle>> | null;
const base = import.meta.env.BASE_URL;

async function readArticle(id: string, want: HelpDocLang) {
  try {
    return { article: await fetchHelpArticle(base, id, want), retry: false };
  } catch (error) {
    if (want !== 'en') {
      try {
        return { article: await fetchHelpArticle(base, id, 'en'), retry: true };
      } catch (fallbackError) {
        console.error(`[Help] Engelse versie van "${id}" laden mislukt:`, fallbackError);
      }
    }
    console.error(`[Help] Artikel "${id}" (taal ${want}) laden mislukt:`, error);
    return { article: null, retry: true };
  }
}

export function useHelpArticles(
  lang: HelpDocLang, manifest: readonly HelpArticleMeta[], selectedId: string | null, selectionNonce: number, query: string,
) {
  const requested = useRef(new Set<string>());
  const [indexes, setIndexes] = useState<Partial<Record<HelpDocLang, HelpDocIndex | null>>>({});
  const [library, setLibrary] = useState<ReadonlyMap<string, Article>>(() => new Map());
  const docIndex = isHelpSourceLang(lang) ? null : indexes[lang];

  useEffect(() => {
    if (isHelpSourceLang(lang) || requested.current.has(lang)) return;
    requested.current.add(lang);
    void fetchHelpDocIndex(base, lang).then(index => {
      if (!index) requested.current.delete(lang);
      setIndexes(previous => ({ ...previous, [lang]: index }));
    });
  }, [lang]);

  const languageOf = useCallback((id: string) => articleLang(id, lang, docIndex).lang, [lang, docIndex]);
  const articles = useMemo(() => {
    const visible = new Map<string, Article>();
    if (docIndex === undefined) return visible;
    for (const { id } of manifest) {
      const article = library.get(`${languageOf(id)}/${id}`);
      if (article !== undefined) visible.set(id, article);
    }
    return visible;
  }, [docIndex, manifest, library, languageOf]);

  const load = useCallback((id: string) => {
    if (docIndex === undefined) return;
    const want = languageOf(id);
    const key = `${want}/${id}`;
    if (requested.current.has(key)) return;
    requested.current.add(key);
    setLibrary(previous => {
      if (previous.get(key) !== null) return previous;
      const pending = new Map(previous);
      pending.delete(key);
      return pending;
    });
    void readArticle(id, want).then(({ article, retry }) => {
      if (retry) requested.current.delete(key);
      startTransition(() => setLibrary(previous => new Map(previous).set(key, article)));
    });
  }, [docIndex, languageOf]);

  useEffect(() => {
    if (selectedId) load(selectedId);
  }, [load, selectedId, selectionNonce]);

  useEffect(() => {
    if (!query) return;
    const timer = setTimeout(() => {
      for (const { id } of manifest) load(id);
    }, 150);
    return () => clearTimeout(timer);
  }, [load, manifest, query]);

  const indexing = !!query && manifest.some(a => !articles.has(a.id));
  return { articles, docIndex, indexing };
}
