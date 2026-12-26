import { useEffect, useMemo, useState } from 'react';
import { fetchHelpArticle, fetchHelpDocIndex } from '@/utils/helpArticlePrompt';
import { articleLang, isHelpSourceLang, type HelpArticleMeta, type HelpDocIndex, type HelpDocLang } from '@/utils/helpManifest';

type Article = Awaited<ReturnType<typeof fetchHelpArticle>> | null;
const EMPTY_ARTICLES: ReadonlyMap<string, Article> = new Map();
const base = import.meta.env.BASE_URL;

function articleLoader(lang: HelpDocLang, index: HelpDocIndex | null) {
  const requests = new Map<string, Promise<Article>>();
  return (id: string) => {
    const pending = requests.get(id);
    if (pending) return pending;
    const want = articleLang(id, lang, index).lang;
    const request = fetchHelpArticle(base, id, want)
      .catch(error => {
        if (want === 'en') throw error;
        return fetchHelpArticle(base, id, 'en');
      })
      .catch(error => {
        console.error(`[Help] Artikel "${id}" (taal ${want}, incl. EN-fallback) laden mislukt:`, error);
        return null;
      });
    requests.set(id, request);
    return request;
  };
}

interface LoadedArticles {
  load: ReturnType<typeof articleLoader>;
  articles: ReadonlyMap<string, Article>;
}

export function useHelpArticles(
  lang: HelpDocLang, manifest: readonly HelpArticleMeta[], selectedId: string | null, searching: boolean,
) {
  const [index, setIndex] = useState<{ lang: HelpDocLang; data: HelpDocIndex | null } | null>(null);
  const [loaded, setLoaded] = useState<LoadedArticles | null>(null);
  const docIndex = isHelpSourceLang(lang) ? null : index?.lang === lang ? index.data : undefined;

  useEffect(() => {
    if (docIndex !== undefined) return;
    let active = true;
    void fetchHelpDocIndex(base, lang).then(data => {
      if (active) setIndex({ lang, data });
    });
    return () => { active = false; };
  }, [lang, docIndex]);

  const load = useMemo(() => docIndex === undefined ? null : articleLoader(lang, docIndex), [lang, docIndex]);
  const articles = loaded && loaded.load === load ? loaded.articles : EMPTY_ARTICLES;
  const missingId = selectedId && !articles.has(selectedId) ? selectedId : null;
  const indexing = searching && manifest.some(a => !articles.has(a.id));

  useEffect(() => {
    if (!load || !missingId) return;
    let active = true;
    void load(missingId).then(article => {
      if (!active) return;
      setLoaded(previous => {
        const next = new Map(previous?.load === load ? previous.articles : EMPTY_ARTICLES);
        return { load, articles: next.set(missingId, article) };
      });
    });
    return () => { active = false; };
  }, [load, missingId]);

  useEffect(() => {
    if (!load || !indexing) return;
    let active = true;
    void Promise.all(manifest.map(async ({ id }) => [id, await load(id)] as const)).then(entries => {
      if (active) setLoaded({ load, articles: new Map(entries) });
    });
    return () => { active = false; };
  }, [load, manifest, indexing]);

  return { articles, docIndex, indexing };
}
