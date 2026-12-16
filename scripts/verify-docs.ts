import { readFileSync, readdirSync, existsSync } from 'node:fs';
import { join } from 'node:path';
import {
  HELP_DOC_LANGS, HELP_SOURCE_LANGS, MANIFEST_HELP_KINDS, extractHeadingSlugs, resolveHelpImagePath,
  splitHelpTarget,
} from '@/utils/helpManifest';
import * as APP_HELP_ARTICLES from '@/state/helpArticles';
import { isSettingId } from '@/utils/settingIds';
import { RELEASE_HIGHLIGHT_CATALOG } from '@/services/updater/releaseHighlights';
import { stripCode, subsetErrors } from './lib/docs-structure';
import { checkOptionalDocLang, optionalLangReportLine } from './lib/docs-translations';
import { AGENT_GUIDE_FILE, checkAgentGuideLinks } from './lib/agent-guide-links';
import { checkSkillFrontmatter } from './lib/agent-skills-check';

const ROOT = process.cwd();
const DOCS_DIR = join(ROOT, 'public', 'docs');
const MANIFEST_PATH = join(DOCS_DIR, 'manifest.json');
const EXAMPLES_MANIFEST_PATH = join(ROOT, 'public', 'examples', 'manifest.json');

interface ManifestArticle {
  id: string;
  title?: Record<string, string>;
  kind?: string;
  order?: unknown;
  draft?: unknown;
  layer?: unknown;
  cluster?: unknown;
}
interface Manifest {
  version: number;
  articles: ManifestArticle[];
  aliases?: unknown;
}

const MANIFEST_VERSION = 2;

const DOC_LANGS: readonly string[] = HELP_SOURCE_LANGS;
const OPTIONAL_DOC_LANGS: readonly string[] = HELP_DOC_LANGS.filter((l) => !DOC_LANGS.includes(l));
const DOCS_SOURCES_DIR = join(ROOT, 'i18n', 'docs-sources');
const DOCS_EXTRA_DIRS = new Set(['img']);

interface Check { ok: boolean; msg: string }
function expect(diffs: string[], ok: boolean, msg: string): Check {
  if (!ok) diffs.push(msg);
  return { ok, msg };
}

function loadManifest(): Manifest {
  return JSON.parse(readFileSync(MANIFEST_PATH, 'utf8'));
}

function loadExampleFiles(): Set<string> {
  const raw = JSON.parse(readFileSync(EXAMPLES_MANIFEST_PATH, 'utf8'));
  const list = Array.isArray(raw) ? raw : raw.examples ?? [];
  return new Set(list.map((e: any) => e.file));
}

const HEADER_RE = /^(#{1,3})\s+(.*)$/;

function extractHeadings(source: string): string[] {
  const headings: string[] = [];
  for (const line of source.replace(/\r\n/g, '\n').split('\n')) {
    const m = HEADER_RE.exec(line);
    if (m) headings.push(m[2].trim());
  }
  return headings;
}

function extractHeadingLevels(source: string): number[] {
  const levels: number[] = [];
  for (const line of stripCode(source).replace(/\r\n/g, '\n').split('\n')) {
    const m = HEADER_RE.exec(line);
    if (m) levels.push(m[1].length);
  }
  return levels;
}

function extractLinkTargets(source: string): string[] {
  return [...source.matchAll(/(docs|examples|settings):\/\/([^\s)\]#]+)/g)]
    .map((m) => `${m[1]}://${m[2]}`)
    .sort();
}

function checkParserCompat(id: string, lang: string, source: string, diffs: string[], draftNotes: string[], isDraft: boolean) {
  const label = `${id}/${lang}`;
  const imageCheck = (path: string, line: number): string | null => {
    const resolved = resolveHelpImagePath(path, lang);
    if (existsSync(join(DOCS_DIR, resolved))) return null;
    const msg = `afbeelding bestaat niet: public/docs/${resolved}`;
    if (!isDraft) return msg;
    draftNotes.push(`${label}:${line} ${msg}`);
    return null;
  };
  for (const err of subsetErrors(source, imageCheck)) diffs.push(`${label}:${err}`);
}

function checkTranslationDrift(id: string, lang: string, translated: string, enSource: string, diffs: string[]) {
  const norm = (s: string) => s.replace(/\r\n/g, '\n').split('\n').map((l) => l.trim()).filter((l) => l.length > 0);
  const tLines = norm(translated);
  const enLines = norm(enSource);
  if (tLines.length === 0 || enLines.length === 0) return;
  const enSet = new Set(enLines);
  const identical = tLines.filter((l) => enSet.has(l)).length;
  const ratio = identical / tLines.length;
  if (ratio > 0.6) {
    diffs.push(`${id}: ${lang} verdacht identiek aan EN (${Math.round(ratio * 100)}% van de ${lang}-regels komt woordelijk terug in EN) — vertaling mogelijk vergeten`);
  }
}

function stripFencedBlocks(text: string): string {
  return text.replace(/```[\s\S]*?```/g, (m) => '\n'.repeat((m.match(/\n/g) ?? []).length));
}

function escapeRegExp(s: string): string {
  return s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

function backtickSpans(text: string): string[] {
  return [...stripFencedBlocks(text).matchAll(/`([^`]+)`/g)].map((m) => m[1]);
}

function mentionsToken(text: string, token: string): boolean {
  const re = new RegExp(`\\b${escapeRegExp(token)}\\b`);
  return backtickSpans(text).some((span) => re.test(span));
}

function checkSupportingDocs(diffs: string[], manifestArticleCount: number): void {
  const pkg = JSON.parse(readFileSync(join(ROOT, 'package.json'), 'utf8')) as {
    scripts: Record<string, string>;
  };
  const files: Record<string, string> = {
    'README.md': readFileSync(join(ROOT, 'README.md'), 'utf8'),
    'CONTRIBUTING.md': readFileSync(join(ROOT, 'CONTRIBUTING.md'), 'utf8'),
  };
  const wikiDir = join(ROOT, 'docs', 'wiki');
  const wikiFiles: Record<string, string> = {};
  if (existsSync(wikiDir)) {
    for (const file of readdirSync(wikiDir)) {
      if (file.endsWith('.md')) wikiFiles[`docs/wiki/${file}`] = readFileSync(join(wikiDir, file), 'utf8');
    }
  }

  for (const [name, text] of Object.entries(files)) {
    const referenced = [...text.matchAll(/npm run ([a-z][\w:-]*)/g)].map((m) => m[1]);
    const dangling = [...new Set(referenced)].filter((s) => !(s in pkg.scripts));
    if (dangling.length) {
      diffs.push(`${name} verwijst naar npm-scripts die niet bestaan: ${dangling.join(', ')}`);
    }
  }

  if (typeof pkg.scripts.verify !== 'string') {
    diffs.push('package.json#scripts.verify ontbreekt of is geen string — Poort 8b kan de verify-keten niet lezen (check uitgezet, geen crash)');
  } else {
    const rawSteps = pkg.scripts.verify.split('&&').map((s) => s.trim());
    const verifySteps: string[] = [];
    const unparsed: string[] = [];
    for (const s of rawSteps) {
      if (s === 'npm test') { verifySteps.push('test'); continue; }
      const m = s.match(/^npm run ([\w:-]+)$/);
      if (m) { verifySteps.push(m[1]); continue; }
      unparsed.push(s);
    }
    if (unparsed.length) {
      diffs.push(`Poort 8b: de verify-keten bevat een stap zonder \`npm run <x>\`-vorm (${unparsed.join(', ')}) — breid Poort 8 uit (scripts/verify-docs.ts, checkSupportingDocs) in plaats van op de rauwe shellstring te vertrouwen`);
    }
    const missing = verifySteps.filter((step) => !mentionsToken(files['CONTRIBUTING.md'], step));
    if (missing.length) {
      diffs.push(`CONTRIBUTING.md noemt niet elke stap uit de verify-keten (package.json#scripts.verify) als backtick-token: mist ${missing.join(', ')}`);
    }
  }

  if (typeof pkg.scripts.test !== 'string') {
    diffs.push('package.json#scripts.test ontbreekt of is geen string — Poort 8c kan de suitelijst niet lezen (check uitgezet, geen crash)');
  } else {
    const suites = [...pkg.scripts.test.matchAll(/npm run test:([\w-]+)/g)].map((m) => m[1]);
    for (const [name, text] of Object.entries(files)) {
      const missing = suites.filter((suite) => !mentionsToken(text, suite));
      if (missing.length) {
        diffs.push(`${name} noemt niet elke suite uit package.json#scripts.test als backtick-token: mist ${missing.join(', ')}`);
      }
    }
  }

  for (const [name, text] of Object.entries({ ...files, ...wikiFiles })) {
    if (text.includes('localhost:3007')) {
      diffs.push(`${name} hardcodeert "localhost:3007" — de dev-poort is per worktree vast toegewezen (3007–3106); lees hem uit de dev-server-uitvoer`);
    }
  }

  const articleClaim = files['README.md'].match(/(\d+)\s+artikelen/);
  if (articleClaim && Number(articleClaim[1]) !== manifestArticleCount) {
    diffs.push(`README.md zegt "${articleClaim[1]} artikelen" maar public/docs/manifest.json telt er ${manifestArticleCount}`);
  }
}

function checkPublicSkills(diffs: string[]): void {
  const skillsDir = join(ROOT, 'public', 'skills');
  if (!existsSync(skillsDir)) {
    diffs.push('ontbreekt: public/skills/');
    return;
  }
  const names = readdirSync(skillsDir, { withFileTypes: true }).filter((d) => d.isDirectory()).map((d) => d.name);
  if (names.length === 0) diffs.push('public/skills/ bevat geen enkele skill');
  for (const name of names) {
    const source = join(skillsDir, name, 'SKILL.md');
    if (!existsSync(source)) {
      diffs.push(`ontbreekt: public/skills/${name}/SKILL.md`);
      continue;
    }
    diffs.push(...checkSkillFrontmatter(readFileSync(source, 'utf8'), name, `public/skills/${name}/SKILL.md`));
  }
}

function checkAgentGuide(diffs: string[]): void {
  const agentPath = join(ROOT, AGENT_GUIDE_FILE);
  if (!existsSync(agentPath)) {
    diffs.push(`ontbreekt: ${AGENT_GUIDE_FILE} (de agentgids die planner_get_planning_guide levert)`);
    return;
  }
  diffs.push(...checkAgentGuideLinks(readFileSync(agentPath, 'utf8')));
}

function manifestAliases(manifest: Manifest): Record<string, string> {
  const raw = manifest.aliases;
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return {};
  return Object.fromEntries(Object.entries(raw).filter((e): e is [string, string] => typeof e[1] === 'string'));
}

function resolveTarget(manifest: Manifest, id: string): ManifestArticle | undefined {
  return manifest.articles.find((a) => a.id === id)
    ?? manifest.articles.find((a) => a.id === manifestAliases(manifest)[id]);
}

function anchorsOf(id: string, lang: string): Set<string> | undefined {
  for (const l of [lang, 'en']) {
    const p = join(DOCS_DIR, l, `${id}.md`);
    if (existsSync(p)) return new Set(extractHeadingSlugs(readFileSync(p, 'utf8')));
  }
  return undefined;
}

function checkManifestV2(manifest: Manifest, diffs: string[]): void {
  if (manifest.version !== MANIFEST_VERSION) {
    diffs.push(`manifest: version is ${JSON.stringify(manifest.version)}, verwacht ${MANIFEST_VERSION}`);
  }
  const raw = manifest.aliases;
  if (raw === undefined) return;
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
    diffs.push('manifest: aliases moet een object zijn (oud id → nieuw id)');
    return;
  }
  const byId = new Map(manifest.articles.map((a) => [a.id, a] as const));
  for (const [from, to] of Object.entries(raw)) {
    if (typeof to !== 'string' || !to) { diffs.push(`alias "${from}": doel is geen artikel-id`); continue; }
    if (byId.has(from)) diffs.push(`alias "${from}" overschaduwt een bestaand artikel-id — een alias is alleen voor een id dat niet meer bestaat`);
    const target = byId.get(to);
    if (!target) diffs.push(`alias "${from}" → "${to}": dat artikel-id bestaat niet in het manifest`);
    else if (target.draft === true) diffs.push(`alias "${from}" → "${to}": het doel is een draft en bestaat in productie niet`);
  }
}

function checkArticleKind(article: ManifestArticle, diffs: string[]): void {
  const hasKind = article.kind !== undefined;
  if (!hasKind) diffs.push(`heeft geen kind (verwacht ${MANIFEST_HELP_KINDS.join('/')})`);
  if (article.layer !== undefined) diffs.push('layer bestaat niet meer (fase 4) — gebruik kind');
  if (article.cluster !== undefined) diffs.push('cluster bestaat niet meer (fase 4) — laat het veld weg');
  if (hasKind && article.kind === 'tutorial') {
    diffs.push('kind "tutorial" hoort niet in het manifest — tutorials levert een extensie via het Help-register (src/utils/helpArticleRegistry.ts)');
  } else if (hasKind && !(MANIFEST_HELP_KINDS as readonly string[]).includes(article.kind!)) {
    diffs.push(`ongeldige kind "${article.kind}" (verwacht ${MANIFEST_HELP_KINDS.join('/')})`);
  }
  if (article.order !== undefined) diffs.push('order hoort niet in het manifest (alleen geregistreerde tutorials hebben een leerroute)');
  if (article.draft !== undefined && typeof article.draft !== 'boolean') diffs.push(`draft moet true of false zijn, niet ${JSON.stringify(article.draft)}`);
}

function checkAppHelpArticles(manifest: Manifest, diffs: string[]): void {
  const used: Array<[string, string]> = [];
  for (const [name, value] of Object.entries(APP_HELP_ARTICLES)) {
    if (typeof value !== 'string') { diffs.push(`src/state/helpArticles.ts: export ${name} is geen artikel-id-string`); continue; }
    used.push([`helpArticles.${name}`, value]);
  }
  if (used.length === 0) diffs.push('src/state/helpArticles.ts exporteert geen artikel-ids (is het bestand verplaatst?)');
  for (const [version, entry] of Object.entries(RELEASE_HIGHLIGHT_CATALOG)) {
    if (entry.primary.docsId !== undefined) used.push([`releaseHighlights ${version}`, entry.primary.docsId]);
  }
  for (const [where, value] of used) {
    const { id, anchor } = splitHelpTarget(value);
    const target = resolveTarget(manifest, id);
    if (!target) { diffs.push(`${where}: "${id}" is geen artikel of alias in public/docs/manifest.json`); continue; }
    if (target.draft === true) { diffs.push(`${where}: "${id}" wijst naar een draft — in productie "artikel niet gevonden"`); continue; }
    if (anchor) {
      for (const lang of DOC_LANGS) {
        if (!anchorsOf(target.id, lang)?.has(anchor)) diffs.push(`${where}: anker "#${anchor}" bestaat niet in public/docs/${lang}/${target.id}.md`);
      }
    }
  }
}

function main() {
  let anyFail = false;
  const globalDiffs: string[] = [];

  const manifest = loadManifest();
  const exampleFiles = loadExampleFiles();
  const ids = manifest.articles.map((a) => a.id);
  const idSet = new Set(ids);

  checkSupportingDocs(globalDiffs, manifest.articles.filter((a) => a.draft !== true).length);
  checkPublicSkills(globalDiffs);
  checkAgentGuide(globalDiffs);
  checkManifestV2(manifest, globalDiffs);
  checkAppHelpArticles(manifest, globalDiffs);

  const seen = new Set<string>();
  const dupes = new Set<string>();
  for (const id of ids) {
    if (seen.has(id)) dupes.add(id);
    seen.add(id);
  }
  for (const d of dupes) globalDiffs.push(`manifest: dubbele id "${d}"`);

  for (const entry of readdirSync(DOCS_DIR, { withFileTypes: true })) {
    if (entry.isDirectory()) {
      if (!(HELP_DOC_LANGS as readonly string[]).includes(entry.name) && !DOCS_EXTRA_DIRS.has(entry.name)) {
        globalDiffs.push(`public/docs/${entry.name}/ hoort er niet: alleen de mappen van de UI-talen (src/i18n/locales.ts) en ${[...DOCS_EXTRA_DIRS].map((d) => `${d}/`).join(', ')}`);
      }
    } else if (entry.name !== 'manifest.json') {
      globalDiffs.push(`public/docs/${entry.name} hoort er niet (alleen manifest.json, de taalmappen en ${[...DOCS_EXTRA_DIRS].join(', ')})`);
    }
  }
  for (const lang of DOC_LANGS) {
    const dir = join(DOCS_DIR, lang);
    if (!existsSync(dir)) { globalDiffs.push(`map ontbreekt: public/docs/${lang}`); continue; }
    for (const file of readdirSync(dir)) {
      if (!file.endsWith('.md')) { globalDiffs.push(`public/docs/${lang}/${file}: alleen .md-artikelen horen in een taalmap`); continue; }
      const id = file.slice(0, -3);
      if (!idSet.has(id)) globalDiffs.push(`wees-bestand zonder manifest-entry: public/docs/${lang}/${file}`);
    }
  }

  console.log('── Manifest-hygiëne + README.md/CONTRIBUTING.md-beweringen ──');
  if (globalDiffs.length === 0) console.log('  OK  manifest v2 en aliassen geldig, alleen docstalen onder public/docs, geen dubbele ids, geen wees-bestanden in nl/en, app-artikel-id\'s bestaan, README en CONTRIBUTING lopen gelijk met de code');
  else { anyFail = true; for (const d of globalDiffs) console.log(`  XX  ${d}`); }

  for (const article of manifest.articles) {
    const diffs: string[] = [];
    const draftNotes: string[] = [];

    const paths: Record<string, string> = {};
    for (const lang of DOC_LANGS) {
      const p = join(DOCS_DIR, lang, `${article.id}.md`);
      paths[lang] = p;
      expect(diffs, existsSync(p), `ontbreekt: public/docs/${lang}/${article.id}.md`);
    }

    for (const lang of DOC_LANGS) {
      expect(diffs, !!article.title?.[lang]?.trim(), `title.${lang} ontbreekt of is leeg`);
    }
    const otherTitles = Object.keys(article.title ?? {}).filter((lang) => !DOC_LANGS.includes(lang));
    expect(diffs, otherTitles.length === 0, `titels in andere talen dan ${DOC_LANGS.join('/')}: ${otherTitles.join(', ')} — die vallen terug op en, laat ze weg`);
    checkArticleKind(article, diffs);
    const isDraft = article.draft === true;

    const sources: Record<string, string> = {};
    for (const lang of DOC_LANGS) {
      if (!existsSync(paths[lang])) continue;
      const source = readFileSync(paths[lang], 'utf8');
      sources[lang] = source;

      expect(diffs, source.trim().length > 0, `${lang}: bestand is leeg`);

      const docsLinks = [...stripCode(source).matchAll(/docs:\/\/([a-zA-Z0-9_-]+)(?:#([^\s)\]]*))?/g)];
      for (const [, target, anchor] of docsLinks) {
        const resolved = resolveTarget(manifest, target);
        if (!resolved) { diffs.push(`${lang}: docs://${target} wijst naar een onbekend artikel-id`); continue; }
        if (!isDraft && resolved.draft === true) {
          diffs.push(`${lang}: docs://${target} wijst naar een draft — in productie "artikel niet gevonden"`);
        }
        if (anchor !== undefined) {
          const anchors = anchorsOf(resolved.id, lang);
          expect(diffs, !!anchor && !!anchors?.has(anchor), `${lang}: docs://${target}#${anchor} — geen kop met dat anker in ${resolved.id} (${lang}, anders en)`);
        }
      }

      const exLinks = [...source.matchAll(/examples:\/\/([^\s)\]]+)/g)].map((m) => m[1]);
      for (const file of exLinks) {
        expect(diffs, exampleFiles.has(file), `${lang}: examples://${file} staat niet in public/examples/manifest.json`);
      }

      for (const m of source.matchAll(/settings:\/\/([^\s)\]]+)/g)) {
        expect(diffs, isSettingId(m[1]), `${lang}: settings://${m[1]} is geen instelling uit src/utils/settingIds.ts`);
      }

      checkParserCompat(article.id, lang, source, diffs, draftNotes, isDraft);

      const headings = extractHeadings(source);
      const headSeen = new Set<string>();
      for (const h of headings) {
        if (headSeen.has(h)) diffs.push(`${lang}: dubbele kop "${h}"`);
        headSeen.add(h);
      }
    }

    if (sources.en && sources.nl) checkTranslationDrift(article.id, 'nl', sources.nl, sources.en, diffs);

    if (sources.en && sources.nl) {
      const enLevels = extractHeadingLevels(sources.en);
      const nlLevels = extractHeadingLevels(sources.nl);
      if (nlLevels.length !== enLevels.length || nlLevels.some((v, i) => v !== enLevels[i])) {
        diffs.push(`nl: kop-structuur wijkt af van EN — EN heeft ${enLevels.length} koppen [${enLevels.join('')}], nl heeft ${nlLevels.length} [${nlLevels.join('')}] (sectie mogelijk weggevallen/toegevoegd)`);
      }
      const enLinks = extractLinkTargets(sources.en);
      const nlLinks = extractLinkTargets(sources.nl);
      if (nlLinks.length !== enLinks.length || nlLinks.some((v, i) => v !== enLinks[i])) {
        diffs.push(`nl: link-targets wijken af van EN — EN [${enLinks.join(', ')}] vs nl [${nlLinks.join(', ')}]`);
      }
    }

    const ok = diffs.length === 0;
    if (!ok) anyFail = true;
    console.log(`${ok ? 'OK ' : 'XX '} ${article.id}`);
    for (const d of diffs) console.log(`     - ${d}`);
    for (const n of draftNotes) console.log(`     ! ${n} — draft, vóór het publiceren oplossen`);
  }

  console.log('\n── Andere docstalen (optioneel, via de vertaalstraat) ──');
  const aliases = manifestAliases(manifest);
  const absent: string[] = [];
  for (const lang of OPTIONAL_DOC_LANGS) {
    if (!existsSync(join(DOCS_DIR, lang))) { absent.push(lang); continue; }
    const r = checkOptionalDocLang({
      docsDir: DOCS_DIR, sourcesDir: DOCS_SOURCES_DIR, lang, manifestIds: ids,
      isKnownDocTarget: (id) => idSet.has(id) || Object.prototype.hasOwnProperty.call(aliases, id),
      exampleFiles, resolveImagePath: resolveHelpImagePath,
    });
    if (r.errors.length) {
      anyFail = true;
      console.log(`  XX  ${lang}: ${r.errors.length} fout(en)`);
      for (const e of r.errors) console.log(`     - ${e}`);
    }
    console.log(`  ..  ${optionalLangReportLine(r, ids.length)}`);
  }
  if (absent.length) console.log(`  ..  nog geen vertaling (alles Engels in de viewer): ${absent.join(', ')}`);

  console.log(`\n${manifest.articles.length} artikelen × ${DOC_LANGS.length} talen (${DOC_LANGS.join(', ')}) geverifieerd — ${anyFail ? 'FALEN' : 'alles groen'}`);
  process.exit(anyFail ? 1 : 0);
}

main();
