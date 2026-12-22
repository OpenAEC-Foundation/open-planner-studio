import { join } from 'node:path';
import { parseVersion } from '../bump-version.js';
import { DroogStop, ReleaseStop, ReleaseTaak } from './uitkomst.mjs';
import { hervatMerges, laatReleaseDoor, metMergepauze, pauzeerMerges } from './mergepauze.mjs';
import { api, runs, volgRun, wacht, wachtOfNull, wachtOpChecks, wachtOpReview, schrijfVerslag } from './github.mjs';
import { tekstOpdracht, herstelOpdracht, websiteOpdracht, TEKST_PADEN, WEBSITE_TEKST_PADEN, TEKST_TOOLS, WEBSITE_TOOLS } from './agent.mjs';

const MINUUT = 60_000;
const UUR = 60 * MINUUT;
const DAG = 24 * UUR;
const STABIELE_TAG = /^v([1-9]\d{3})\.([1-9]\d?)\.(0|[1-9]\d*)$/;
const WEBSITE = 'OpenAEC-Foundation/website';

export function versieDelen(versie) {
  try {
    return parseVersion(String(versie).replace(/^v/, ''));
  } catch (err) {
    throw new ReleaseStop('kandidaat', err.message);
  }
}

export function vergelijk(a, b) {
  const x = versieDelen(a);
  const y = versieDelen(b);
  for (let i = 0; i < 3; i++) if (x[i] !== y[i]) return x[i] < y[i] ? -1 : 1;
  return 0;
}

const geldig = tag => { try { parseVersion(tag.slice(1)); return true; } catch { return false; } };

export function originTags(ctx) {
  const regels = ctx.git(['ls-remote', '--tags', 'origin', 'v*']).split('\n').filter(Boolean);
  const tags = new Map();
  for (const regel of regels) {
    const [sha, ref] = regel.split('\t');
    const naam = ref.replace(/^refs\/tags\//, '');
    const kaal = naam.replace(/\^\{\}$/, '');
    if (!STABIELE_TAG.test(kaal) || !geldig(kaal)) continue;
    if (naam.endsWith('^{}') || !tags.has(kaal)) tags.set(kaal, sha);
  }
  return [...tags].map(([tag, sha]) => ({ tag, sha })).sort((a, b) => vergelijk(b.tag, a.tag));
}

const ORIGIN = /^(?:https:\/\/github\.com\/|git@github\.com:|ssh:\/\/git@github\.com\/)OpenAEC-Foundation\/open-planner-studio(?:\.git)?\/?$/;

export function controleerOrigin(ctx) {
  for (const args of [['remote', 'get-url', 'origin'], ['remote', 'get-url', '--push', 'origin']]) {
    let url;
    try { url = ctx.git(args); } catch { throw new ReleaseStop('origin', 'origin ontbreekt'); }
    if (!ORIGIN.test(url)) throw new ReleaseStop('origin', `origin wijst naar ${url}, niet naar OpenAEC-Foundation/open-planner-studio`);
  }
}

export function wachtOpReparatie(ctx) {
  const [eigenaar, naam] = ctx.repo.split('/');
  const query = `{ repository(owner: "${eigenaar}", name: "${naam}") { issues(states: OPEN, labels: ["browsertests-reparatie"], first: 20) { nodes { number comments(last: 1) { nodes { body } } } } } }`;
  wacht(ctx, 'het issue Browsertests repareren', () => {
    const open = ctx.ghJson(['api', 'graphql', '-f', `query=${query}`])?.data?.repository?.issues?.nodes;
    if (!Array.isArray(open)) throw new Error('onverwacht antwoord op de vraag naar het reparatie-issue');
    if (open.length === 0) return true;
    hervatMerges(ctx);
    const blok = open.find(i => (i.comments.nodes[0]?.body ?? '').startsWith('REPARATIE GEBLOKKEERD'));
    if (blok) throw new ReleaseStop('reparatie-geblokkeerd', `de reparatie meldt een blokkade in issue #${blok.number}`);
    return undefined;
  }, { intervalMs: 5 * MINUUT, maxMs: Infinity });
}

export function wachtOpNacht(ctx, regels) {
  const markering = join(ctx.home, '.local/state/ops-nachtvertalingen/actief');
  let gemeld = false;
  wacht(ctx, 'de nachtvertaling', () => {
    const mtime = ctx.fs.mtimeMs(markering);
    if (mtime !== null && ctx.now() - mtime < DAG) {
      hervatMerges(ctx);
      return undefined;
    }
    if (mtime !== null && !gemeld) {
      regels.push(`De markering van de nachtvertaling is ouder dan 24 uur en is genegeerd (${markering}).`);
      gemeld = true;
    }
    const vandaag = amsterdamDatum(ctx.now());
    const prs = ctx.ghJson(['pr', 'list', '--repo', ctx.repo, '--state', 'open', '--head', `vertalingen/${vandaag}`, '--json', 'number']);
    if (prs.length === 0) return true;
    hervatMerges(ctx);
    return undefined;
  }, { intervalMs: 5 * MINUUT, maxMs: Infinity });
}

export function amsterdamDatum(ms) {
  return new Intl.DateTimeFormat('en-CA', { timeZone: 'Europe/Amsterdam', year: 'numeric', month: '2-digit', day: '2-digit' }).format(ms);
}

const GH_FOUT = /gh api .*faalde|lege uitvoer|geen geldige JSON|onverwachte uitvoer|git merge-base/;

export function ciCheck(ctx, sha, { alleenBrowser }) {
  const args = [join(ctx.scriptRoot, 'scripts/release-ci-check.mjs'), ...(alleenBrowser ? ['--browser'] : []), sha];
  const res = ctx.run('node', args, { cwd: ctx.scriptRoot });
  if (res.status === 0) return;
  const fouten = res.stdout.split('\n').filter(r => r.startsWith('::error::')).map(r => r.replace('::error::release-ci-check: ', ''));
  const browserrun = res.stdout.match(/^BROWSERRUN=(\d*)$/m)?.[1] ?? '';
  if (res.status !== 1 || fouten.length === 0 || fouten.some(f => GH_FOUT.test(f))) {
    throw new ReleaseStop('onverwacht', `release-ci-check: ${fouten.join('; ') || res.stderr || `exit ${res.status}`}`);
  }
  if (fouten.some(f => /browserrun/i.test(f))) {
    throw new ReleaseTaak('browserreparatie', `BROWSERRUN=${browserrun}; ${fouten.join('; ')}`);
  }
  throw new ReleaseStop('main-ci-rood', fouten.join('; '));
}

export function werkplek(ctx, naam, { ref, branch, nieuweBranch }) {
  const pad = join(ctx.root, '.claude/worktrees', naam);
  if (ctx.fs.exists(pad)) {
    if (ctx.git(['status', '--porcelain'], { cwd: pad }) !== '') {
      throw new ReleaseStop('werkplek', `${pad} heeft niet-gecommitte wijzigingen; bekijk en ruim ze op, en start dan opnieuw`);
    }
    const huidig = ctx.git(['branch', '--show-current'], { cwd: pad });
    if (branch && huidig !== branch) {
      ctx.act(`werkplek ${naam} naar ${branch}`, () => {
        const lokaal = ctx.gitOk(['show-ref', '--verify', '--quiet', `refs/heads/${branch}`]);
        ctx.git(lokaal ? ['switch', '--quiet', branch] : ['switch', '--quiet', '--no-track', '-c', branch, ref], { cwd: pad });
      });
    }
    if (!branch && !nieuweBranch && ref) ctx.act(`werkplek ${naam} naar ${ref}`, () => ctx.git(['switch', '--quiet', '--detach', ref], { cwd: pad }));
    return pad;
  }
  ctx.act(`werkplek ${naam} maken`, () => {
    if (branch) {
      const lokaal = ctx.gitOk(['show-ref', '--verify', '--quiet', `refs/heads/${branch}`]);
      ctx.git(lokaal ? ['worktree', 'add', pad, branch] : ['worktree', 'add', '--no-track', '-b', branch, pad, ref]);
    } else {
      ctx.git(['worktree', 'add', '--detach', pad, ref]);
    }
  });
  return pad;
}

export function npmCi(ctx, pad) {
  if (ctx.npmGedaan.has(pad)) return;
  ctx.act(`npm ci in ${pad}`, () => moet(ctx, 'werkplek', 'npm', ['ci', '--no-audit', '--no-fund'], { cwd: pad }));
  ctx.npmGedaan.add(pad);
}

export function moet(ctx, code, cmd, args, opts) {
  const res = ctx.run(cmd, args, opts);
  if (res.status !== 0) {
    const staart = `${res.stdout}\n${res.stderr}`.trim().split('\n').slice(-15).join(' | ');
    throw new ReleaseStop(code, `${cmd} ${args.join(' ')} gaf exit ${res.status}: ${staart}`);
  }
  return res.stdout;
}

export function releasePr(ctx, tag, state = 'merged') {
  const prs = ctx.ghJson(['pr', 'list', '--repo', ctx.repo, '--base', 'main', '--state', state, '--search', `"Release ${tag}" in:title`,
    '--limit', '100', '--json', 'number,title,body,url,headRefName,headRefOid,isDraft']);
  return prs.filter(pr => pr.title === `Release ${tag}`);
}

export function isAfgeschreven(ctx, tag) {
  return releasePr(ctx, tag).some(pr => pr.body.split(/\r?\n/).includes(`Afgeschreven tag: ${tag}`));
}

function leesRelease(ctx, tag) {
  try {
    return api(ctx, `repos/${ctx.repo}/releases/tags/${tag}`);
  } catch (err) {
    if (/HTTP 404/.test(String(err.stderr ?? err.message))) return null;
    throw err;
  }
}

const gepubliceerd = rel => rel && rel.draft === false && rel.prerelease === false && Boolean(rel.published_at);

export function lever(ctx, { tag, sha }, regels) {
  const versie = tag.slice(1);
  const zoekRelease = () => runs(ctx, 'release.yml', { head_sha: sha }).find(r => r.head_branch === tag) ?? null;
  let release = leesRelease(ctx, tag);
  if (!wachtOfNull(ctx, `release.yml voor ${tag} start`, () => zoekRelease() ?? undefined, { intervalMs: MINUUT, maxMs: 10 * MINUUT })) {
    if (release) throw new ReleaseStop('release-ontbreekt', `${tag}: er is een release (draft=${release.draft}) maar geen release.yml-run`);
    ctx.act(`release.yml starten voor de bestaande tag ${tag}`, () =>
      ctx.gh(['workflow', 'run', 'release.yml', '--repo', ctx.repo, '--ref', tag, '-f', `version=${tag}`]));
    wacht(ctx, `release.yml voor ${tag} start`, () => zoekRelease() ?? undefined, { maxMs: UUR });
  }
  const releaseRun = volgRun(ctx, { label: `release.yml ${tag}`, stopcode: 'release-rood', zoek: zoekRelease, maxMs: 5 * UUR });
  release = leesRelease(ctx, tag);
  if (!gepubliceerd(release)) throw new ReleaseStop('release-ontbreekt', `${tag}: release.yml is groen, maar de release is niet gepubliceerd`);
  regels.push(`Release: [release.yml ${releaseRun.id}](${releaseRun.html_url}) groen, gepubliceerd ${release.published_at}.`);

  const vervolg = (workflow, label, stopcode, groen, ontbreekt = stopcode) => {
    const zoek = () => vervolgRun(ctx, workflow, { tag, releaseRun });
    const gevonden = wachtOfNull(ctx, `${label} voor ${tag} start`, () => zoek() ?? undefined, { maxMs: UUR });
    if (!gevonden) throw new ReleaseStop(ontbreekt, `${tag}: geen ${workflow}-run na release.yml`);
    return volgRun(ctx, { label: `${label} ${tag}`, stopcode, zoek: () => zoek() ?? gevonden, maxMs: 3 * UUR, groen, bewijs: run => hoortBijTag(ctx, run, tag) });
  };
  const verify = vervolg('release-verify.yml', 'release-verify.yml', 'release-verify-rood');
  regels.push(`Verify Release: [${verify.id}](${verify.html_url}) groen.`);

  const stapVan = (run, naam) => {
    const jobs = api(ctx, `repos/${ctx.repo}/actions/runs/${run.id}/jobs?per_page=100`).jobs ?? [];
    return jobs.flatMap(j => j.steps ?? []).find(s => s.name === naam)?.conclusion ?? 'ontbreekt';
  };
  const snap = vervolg('snap.yml', 'snap.yml', 'snap-mislukt',
    run => (run.conclusion === 'success' && ['success', 'skipped'].includes(stapVan(run, 'Publish to Snap Store'))) || snapLoginVerlopen(ctx, run),
    'snap-ontbreekt');
  if (snap.conclusion === 'success') {
    if (stapVan(snap, 'Publish to Snap Store') === 'success') {
      regels.push(`Snap: [${snap.id}](${snap.html_url}) groen, Publish to Snap Store gelukt.`);
    } else {
      regels.push(`Snap: [${snap.id}](${snap.html_url}) groen; publiceren naar de Snap Store doet snap-stable-sync.yml, elke zes uur.`);
      meldMislukteSnapSync(ctx, regels);
    }
  } else {
    const tekst = `Snap ${tag}: de .snap is gebouwd, maar de Snap Store weigert de verlopen login (${snap.html_url}); de Snap Store kreeg ${tag} niet.`;
    regels.push(tekst);
    ctx.meld('snap-login', tekst);
  }

  regels.push(controleerAssets(ctx, { tag, sha, versie }));
  regels.push(wiki(ctx, { tag, sha, versie }));
}

export function vervolgRun(ctx, workflow, { tag, releaseRun }) {
  const vanaf = Date.parse(releaseRun.created_at);
  const lijst = runs(ctx, workflow, { created: `>=${new Date(vanaf).toISOString()}` });
  return lijst.filter(r => r.event === 'workflow_run' && Date.parse(r.created_at) >= vanaf && r.conclusion !== 'skipped').at(-1)
    ?? lijst.find(r => r.event === 'workflow_dispatch' && r.head_branch === tag) ?? null;
}

export function jobLog(ctx, id) {
  const pad = `repos/${ctx.repo}/actions/jobs/${id}/logs`;
  try { return ctx.gh(['api', pad, '--allow-escape-sequences']); } catch { return ctx.gh(['api', pad]); }
}

export function hoortBijTag(ctx, run, tag) {
  if (run.event === 'workflow_dispatch') return run.head_branch === tag;
  const jobs = api(ctx, `repos/${ctx.repo}/actions/runs/${run.id}/jobs?per_page=100`).jobs ?? [];
  const regel = `HEAD_BRANCH: ${tag}`;
  return jobs.filter(j => j.conclusion && j.conclusion !== 'skipped')
    .some(j => jobLog(ctx, j.id).split('\n').some(r => r.replace(/^\S+\s+/, '').trim() === regel));
}

function meldMislukteSnapSync(ctx, regels) {
  const laatste = runs(ctx, 'snap-stable-sync.yml', { event: 'schedule', status: 'completed' })[0];
  if (laatste?.conclusion !== 'failure') return;
  const tekst = `De laatste snap-stable-sync.yml is mislukt (${laatste.html_url}); de Snap Store loopt mogelijk achter.`;
  regels.push(tekst);
  ctx.meld('snap-sync', tekst);
}

export const SNAP_LOGIN_VERLOPEN = 'credentials are no longer valid for the Snap Store';
export function snapLoginVerlopen(ctx, run) {
  if (run.conclusion !== 'failure') return false;
  const jobs = api(ctx, `repos/${ctx.repo}/actions/runs/${run.id}/jobs?per_page=100`).jobs ?? [];
  const rood = jobs.flatMap(j => (j.steps ?? []).filter(st => st.conclusion === 'failure').map(st => ({ job: j, stap: st.name })));
  return rood.length === 1 && rood[0].stap === 'Publish to Snap Store' && jobLog(ctx, rood[0].job.id).includes(SNAP_LOGIN_VERLOPEN);
}

function controleerAssets(ctx, { tag, sha, versie }) {
  const fout = reden => { throw new ReleaseStop('uitlevering', `${tag}: ${reden}`); };
  const stabiel = api(ctx, `repos/${ctx.repo}/releases?per_page=30`).filter(r => gepubliceerd(r) && STABIELE_TAG.test(r.tag_name));
  const vorige = stabiel.filter(r => vergelijk(r.tag_name, tag) < 0).sort((a, b) => vergelijk(b.tag_name, a.tag_name))[0];
  const nieuwste = !stabiel.some(r => vergelijk(r.tag_name, tag) > 0);
  const norm = (naam, v) => naam.split(v).join('<versie>');
  const ontbrekend = rel => {
    if (!rel) return ['de release zelf'];
    if (!vorige) return [];
    const nu = new Set(rel.assets.map(a => norm(a.name, versie)));
    return vorige.assets.map(a => norm(a.name, vorige.tag_name.slice(1))).filter(n => !nu.has(n));
  };
  let release = null;
  const compleet = wachtOfNull(ctx, `alle assets van ${tag}`, () => {
    release = leesRelease(ctx, tag);
    return ontbrekend(release).length ? undefined : release;
  }, { intervalMs: MINUUT, maxMs: 30 * MINUUT });
  if (!compleet) fout(`assets ontbreken na 30 minuten tegenover ${vorige?.tag_name ?? 'niets'}: ${ontbrekend(release).join(', ')}`);
  release = compleet;
  if (!release.assets.some(a => a.name === `open-planner-studio-${versie}.mcpb`)) fout('de .mcpb-bundel ontbreekt');
  const workflow = ctx.git(['show', `${sha}:.github/workflows/release.yml`]);
  if (workflow.includes('open-planner-studio-mcp-') && !release.assets.some(a => a.name === `open-planner-studio-mcp-${versie}.zip`)) {
    fout('de MCP-server ontbreekt');
  }
  if (!/### Downloads/.test(release.body ?? '')) fout('de releasebody mist het Downloads-blok');
  const latest = JSON.parse(ctx.gh(['release', 'download', tag, '--repo', ctx.repo, '-p', 'latest.json', '-O', '-']));
  if (latest.version !== versie && latest.version !== tag) fout(`latest.json noemt versie ${latest.version}`);
  if (!String(latest.notes ?? '').trim()) fout('latest.json heeft lege notes');
  const platforms = Object.keys(latest.platforms ?? {});
  for (const os of ['linux', 'windows', 'darwin']) if (!platforms.some(k => k.startsWith(`${os}-`))) fout(`latest.json mist ${os}`);
  const urls = [...new Set(Object.values(latest.platforms).map(p => p.url))];
  for (const url of urls) {
    const status = ctx.httpStatus(url);
    if (status !== 200) fout(`${url} gaf HTTP ${status}`);
  }
  if (nieuwste) {
    const publiek = `https://github.com/${ctx.repo}/releases/latest/download/latest.json`;
    const ok = wachtOfNull(ctx, 'publieke latest.json', () => (ctx.httpJson(publiek)?.version === versie ? true : undefined), { intervalMs: MINUUT, maxMs: 15 * MINUUT });
    if (!ok) fout(`${publiek} noemt na 15 minuten nog niet ${versie}`);
  }
  return `Uitlevering: ${release.assets.length} assets, latest.json ${versie} voor ${platforms.length} platforms, ${urls.length} downloads (HTTP 200), body met Downloads${nieuwste ? ', publieke updater actueel' : ''}.`;
}

function wiki(ctx, { tag, sha, versie }) {
  const changelog = 'https://raw.githubusercontent.com/wiki/OpenAEC-Foundation/open-planner-studio/Changelog.md';
  const heeftVersie = () => (ctx.httpText(changelog) ?? '').split('\n').some(r => r.startsWith(`## v${versie} `));
  if (heeftVersie()) return `Wiki: de Changelog-pagina heeft ${tag}.`;
  const pad = werkplek(ctx, 'release-wiki', { ref: sha });
  npmCi(ctx, pad);
  const proef = moet(ctx, 'wiki', 'npm', ['run', 'publish:wiki'], { cwd: pad });
  if (/warning\(s\):/.test(proef)) throw new ReleaseStop('wiki', `de proefgeneratie van de wiki geeft waarschuwingen: ${proef.split('warning(s):')[1].trim().split('\n').slice(0, 5).join(' | ')}`);
  moet(ctx, 'wiki', 'node', ['scripts/run-ts.mjs', 'scripts/check-wiki-links.ts'], { cwd: pad });
  ctx.act(`wiki publiceren vanaf ${tag}`, () => moet(ctx, 'wiki', 'npm', ['run', 'publish:wiki', '--', '--push'], { cwd: pad }));
  wacht(ctx, `wiki-Changelog toont ${tag}`, () => (heeftVersie() ? true : undefined), { intervalMs: MINUUT, maxMs: 30 * MINUUT });
  if (ctx.httpStatus('https://github.com/OpenAEC-Foundation/open-planner-studio/wiki') !== 200) throw new ReleaseStop('wiki', 'de wiki-Home geeft geen HTTP 200');
  const commit = ctx.git(['ls-remote', 'https://github.com/OpenAEC-Foundation/open-planner-studio.wiki.git', 'HEAD']).split('\t')[0];
  return `Wiki: gepubliceerd vanaf ${tag} (${sha.slice(0, 12)}), wiki-commit \`${commit}\`; Home live.`;
}

function websiteBestand(ctx, pad, ref = 'main') {
  return ctx.gh(['api', `repos/${WEBSITE}/contents/${pad}?ref=${ref}`, '-H', 'Accept: application/vnd.github.raw+json']);
}

function websiteVersie(ctx, ref) {
  const label = JSON.parse(websiteBestand(ctx, 'shared/translations/open-planner-studio.json', ref)).whatsnew?.label ?? '';
  return label.match(/v(\d{4}\.\d{1,2}\.\d+)/)?.[1] ?? null;
}

function websiteAf(ctx, versie) {
  const opMain = websiteVersie(ctx, 'main');
  if (!opMain || vergelijk(opMain, versie) < 0) return null;
  const deploy = runs(ctx, 'deploy.yml', { branch: 'main' }, WEBSITE).find(r => r.status === 'completed' && ['push', 'workflow_dispatch'].includes(r.event));
  if (deploy?.conclusion !== 'success') return null;
  const gedeployd = websiteVersie(ctx, deploy.head_sha);
  if (!gedeployd || vergelijk(gedeployd, versie) < 0) return null;
  const live = ctx.httpText('https://open-aec.com/open-planner-studio/') ?? '';
  if (!websiteBlokkenLive(live, gedeployd)) return null;
  return `Website: v${gedeployd} staat op main, [deploy ${deploy.id}](${deploy.html_url}) groen op \`${deploy.head_sha.slice(0, 12)}\`, live.`;
}

export function website(ctx, { tag, versie }) {
  try {
    const af = websiteAf(ctx, versie);
    if (af) return { regel: af, open: false };
    const branch = `release/open-planner-studio-${tag}`;
    let pr = ctx.ghJson(['pr', 'list', '--repo', WEBSITE, '--head', branch, '--state', 'all', '--json', 'number,state,mergeCommit,url'])[0];
    if (!pr || pr.state === 'CLOSED') {
      if (pr?.state === 'CLOSED') return { regel: `Website: PR ${pr.url} is gesloten zonder merge; volgende maandag opnieuw.`, open: true };
      pr = websitePr(ctx, { tag, versie, branch });
    }
    if (pr.state !== 'MERGED') {
      ctx.act(`website-PR ${pr.url} mergen`, () => ctx.gh(['pr', 'merge', String(pr.number), '--repo', WEBSITE, '--merge', '--admin']));
      pr = ctx.ghJson(['pr', 'view', String(pr.number), '--repo', WEBSITE, '--json', 'number,state,mergeCommit,url']);
    }
    const merge = pr.mergeCommit?.oid;
    if (!merge) return { regel: `Website: PR ${pr.url} heeft geen merge-commit.`, open: true };
    const deployNa = () => runs(ctx, 'deploy.yml', { branch: 'main' }, WEBSITE)
      .find(r => ['push', 'workflow_dispatch'].includes(r.event) && websiteAfstammeling(ctx, merge, r.head_sha));
    let deploy = wacht(ctx, 'website-deploy start', () => deployNa() ?? undefined, { maxMs: 20 * MINUUT });
    deploy = wacht(ctx, `website-deploy ${deploy.id}`, () => {
      const nu = api(ctx, `repos/${WEBSITE}/actions/runs/${deploy.id}`);
      return nu.status === 'completed' ? nu : undefined;
    }, { maxMs: UUR });
    if (deploy.conclusion !== 'success') {
      const dispatch = runs(ctx, 'deploy.yml', { branch: 'main', event: 'workflow_dispatch' }, WEBSITE)
        .find(r => Date.parse(r.created_at) > Date.parse(deploy.created_at));
      if (!dispatch) ctx.act('website deploy.yml eenmaal opnieuw starten', () => ctx.gh(['workflow', 'run', 'deploy.yml', '--repo', WEBSITE]));
      return { regel: `Website: deploy ${deploy.id} is ${deploy.conclusion}; een nieuwe deploy is gestart en wordt bij de volgende run gecontroleerd.`, open: true };
    }
    const nu = websiteAf(ctx, versie);
    return nu ? { regel: `${nu} PR ${pr.url}.`, open: false } : { regel: `Website: deploy groen, maar ${tag} staat nog niet live.`, open: true };
  } catch (err) {
    if ((err instanceof ReleaseStop && err.code === 'weekendstop') || err instanceof DroogStop) throw err;
    return { regel: `Website open: ${err instanceof ReleaseStop ? `${err.code}: ${err.reden}` : err.message}`, open: true };
  }
}

function websiteAfstammeling(ctx, voorouder, sha) {
  if (voorouder === sha) return true;
  try {
    const vergelijking = api(ctx, `repos/${WEBSITE}/compare/${voorouder}...${sha}`);
    return vergelijking.status === 'ahead' || vergelijking.status === 'identical';
  } catch { return false; }
}

const RN_BLOK = /<!-- rn:start[\s\S]*?<!-- rn:end -->/g;
const WHATSNEW = /<section\b[^>]*\bid="whats-new"[^>]*>[\s\S]*?<\/section>/g;
export function websiteBlokkenLive(html, versie) {
  const nieuw = html.match(WHATSNEW) ?? [];
  const tijdlijn = html.match(RN_BLOK) ?? [];
  if (!/^\d+\.\d+\.\d+$/.test(versie)) return false;
  const veilig = versie.replaceAll('.', '\\.');
  const versietekst = new RegExp(`v${veilig}(?![0-9.])`);
  return nieuw.length === 1 && tijdlijn.length === 1
    && versietekst.test(nieuw[0]) && versietekst.test(tijdlijn[0]);
}

const WEBSITE_PAGINAS = ['open-planner-studio/index.html', ...['en', 'fr', 'tr', 'es'].map(t => `${t}/open-planner-studio/index.html`)];
const WEBSITE_DATA = ['data/release-notes/open-planner-studio.json', 'data/release-highlights/open-planner-studio.json'];

export function vervangBlok(doel, bron, patroon, wat) {
  const inDoel = doel.match(patroon) ?? [];
  const inBron = bron.match(patroon) ?? [];
  if (inDoel.length !== 1 || inBron.length !== 1) throw new Error(`${wat}: verwacht precies één blok (doel ${inDoel.length}, bron ${inBron.length})`);
  return doel.replace(inDoel[0], () => inBron[0]);
}

function websitePr(ctx, { tag, versie, branch }) {
  const highlights = ctx.httpJson('https://open-planner-studio.open-aec.com/release-highlights.json');
  if (!JSON.stringify(highlights ?? {}).includes(versie)) throw new Error(`de live release-highlights.json noemt ${versie} nog niet`);
  const kloon = join(ctx.root, '.claude/worktrees/release-website');
  const kopie = join(ctx.root, '.claude/worktrees/release-website-generatie');
  ctx.act(`website klonen en branch ${branch} maken`, () => {
    ctx.fs.rm(kloon); ctx.fs.rm(kopie);
    ctx.git(['clone', '--quiet', `https://github.com/${WEBSITE}.git`, kloon]);
    ctx.git(['switch', '--quiet', '-c', branch], { cwd: kloon });
  });
  const antwoord = ctx.claude(websiteOpdracht({ tag, versie }), { cwd: kloon, ...WEBSITE_TOOLS });
  if (!antwoord.ok) throw new Error(`websitetekst: ${antwoord.fout}`);
  buitenGrenzen(ctx, kloon, WEBSITE_TEKST_PADEN, 'websitetekst');
  ctx.act('websitegeneratoren draaien in een tijdelijke kopie', () => {
    ctx.fs.copyDir(kloon, kopie);
    ctx.fs.write(join(kopie, 'package.json'), '{"type":"commonjs"}\n');
    for (const script of ['generate-release-notes.js', 'generate-release-highlights.js', 'build-i18n-pages.js', 'build-release-notes-static.js']) {
      moet(ctx, 'werkplek', 'node', [`scripts/${script}`], { cwd: kopie });
    }
  });
  for (const pagina of WEBSITE_PAGINAS) {
    let doel = ctx.fs.read(join(kloon, pagina));
    const bron = ctx.fs.read(join(kopie, pagina));
    doel = vervangBlok(doel, bron, RN_BLOK, `${pagina} rn-blok`);
    if (pagina !== 'open-planner-studio/index.html') doel = vervangBlok(doel, bron, WHATSNEW, `${pagina} #whats-new`);
    ctx.fs.write(join(kloon, pagina), doel);
  }
  for (const data of WEBSITE_DATA) ctx.fs.write(join(kloon, data), ctx.fs.read(join(kopie, data)));
  const notes = JSON.parse(ctx.fs.read(join(kloon, WEBSITE_DATA[0])));
  if (notes.latestStable?.tag !== tag) throw new Error(`latestStable.tag is ${notes.latestStable?.tag}, verwacht ${tag}`);
  if (!ctx.fs.read(join(kloon, WEBSITE_DATA[1])).includes(versie)) throw new Error(`de highlightsdata noemt ${versie} niet`);
  const toegestaan = [...WEBSITE_TEKST_PADEN, ...WEBSITE_PAGINAS, ...WEBSITE_DATA];
  const gewijzigd = buitenGrenzen(ctx, kloon, toegestaan, 'website');
  ctx.act(`website-PR voor ${tag} maken`, () => {
    ctx.git(['add', '--', ...gewijzigd], { cwd: kloon });
    ctx.git(['commit', '--quiet', '-m', `Open Planner Studio ${tag}: wat is er nieuw en de releasetijdlijn`], { cwd: kloon });
    ctx.git(['push', '--quiet', '-u', 'origin', `${branch}:${branch}`], { cwd: kloon });
    ctx.gh(['pr', 'create', '--repo', WEBSITE, '--base', 'main', '--head', branch, '--title', `Open Planner Studio ${tag}`,
      '--body', `Het blok \`#whats-new\` en de releasetijdlijn voor ${tag}, met de vier woordenboeken en de twee Planner-databestanden.\n\nGemaakt door het releasescript van Open Planner Studio, gestart door een AI-assistent.`]);
  });
  return ctx.ghJson(['pr', 'view', branch, '--repo', WEBSITE, '--json', 'number,state,mergeCommit,url']);
}

export function gewijzigdePaden(ctx, pad) {
  const delen = ctx.git(['status', '--porcelain=v2', '-z', '--untracked-files=all'], { cwd: pad }).split('\0');
  const paden = [];
  for (let i = 0; i < delen.length; i++) {
    const regel = delen[i];
    if (!regel) continue;
    const velden = regel.split(' ');
    if (regel.startsWith('1 ')) paden.push(velden.slice(8).join(' '));
    else if (regel.startsWith('2 ')) paden.push(velden.slice(9).join(' '), delen[++i]);
    else if (regel.startsWith('u ')) paden.push(velden.slice(10).join(' '));
    else if (regel.startsWith('? ')) paden.push(regel.slice(2));
    else if (!regel.startsWith('! ')) throw new Error(`onbekende statusregel: ${regel}`);
  }
  return paden;
}

function buitenGrenzen(ctx, pad, toegestaan, wat) {
  const paden = gewijzigdePaden(ctx, pad);
  const mag = p => toegestaan.some(t => (t.endsWith('/') ? p.startsWith(t) : p === t));
  const fout = paden.filter(p => !mag(p));
  if (fout.length) {
    if (wat === 'tekst') throw new ReleaseStop('tekst-grens', `de tekstagent schreef buiten zijn bestanden: ${fout.join(', ')}`);
    throw new Error(`${wat}: wijzigingen buiten de grens: ${fout.join(', ')}`);
  }
  return paden;
}

export function kiesKandidaat(ctx, { prev, tags }) {
  const getagd = new Set(tags.map(t => t.tag));
  const mainVersie = JSON.parse(ctx.git(['show', 'origin/main:package.json'])).version;
  const prs = ctx.ghJson(['pr', 'list', '--repo', ctx.repo, '--base', 'main', '--state', 'open', '--limit', '1000',
    '--json', 'number,title,headRefName,headRefOid,url']).filter(pr => /^Release v\d+\.\d+\.\d+$/.test(pr.title));
  if (prs.length > 1) throw new ReleaseStop('kandidaat', `meerdere open release-PR's: ${prs.map(p => p.url).join(', ')}`);
  const kandidaten = getagd.has(`v${mainVersie}`) ? [] : [{ mode: 'main', versie: mainVersie }];
  for (const pr of prs) {
    const versie = JSON.parse(ctx.gh(['api', `repos/${ctx.repo}/contents/package.json?ref=${pr.headRefOid}`, '-H', 'Accept: application/vnd.github.raw+json'])).version;
    if (pr.title !== `Release v${versie}`) throw new ReleaseStop('kandidaat', `${pr.url}: titel en pakketversie ${versie} verschillen`);
    if (getagd.has(`v${versie}`)) throw new ReleaseStop('kandidaat', `${pr.url}: versie ${versie} is al getagd`);
    kandidaten.push({ mode: 'pr', versie, pr });
  }
  for (const { versie } of kandidaten) {
    if (vergelijk(versie, prev) <= 0) throw new ReleaseStop('kandidaat', `kandidaat ${versie} is niet hoger dan ${prev}`);
  }
  if (new Set(kandidaten.map(k => k.versie)).size > 1) throw new ReleaseStop('kandidaat', `kandidaatversies botsen: ${kandidaten.map(k => k.versie).join(', ')}`);
  return kandidaten.find(k => k.mode === 'pr') ?? kandidaten[0] ?? { mode: 'nieuw' };
}

const CIJFER_PADEN = ['src', 'src-tauri', 'scripts', 'tests',
  ':(exclude)docs/**', ':(exclude)public/docs/**', ':(exclude)src/i18n/**', ':(exclude)**/package-lock.json',
  ':(exclude)**/*.lock', ':(exclude)dist/**', ':(exclude)node_modules/**', ':(exclude)vendor/**', ':(exclude)public/examples/**'];
export const HIGHLIGHTS = 'src/services/updater/releaseHighlights.ts';
const VERWACHTE_MERGE_MS = 30 * MINUUT;

export function meetCijfers(ctx, pad, { prev, base }, mergeOverMs = VERWACHTE_MERGE_MS) {
  const commits = Number(ctx.git(['rev-list', '--count', `${prev}..${base}`], { cwd: pad })) + 1;
  const numstat = ctx.git(['diff', '--numstat', prev, '--', ...CIJFER_PADEN], { cwd: pad });
  const regels = numstat.split('\n').filter(Boolean).reduce((som, r) => som + (r.split('\t')[0] === '-' ? 0 : Number(r.split('\t')[0] || 0)), 0);
  const prevDatum = Date.parse(ctx.git(['log', '-1', '--format=%cI', prev], { cwd: pad }));
  const dagen = Math.max(0, Math.round((ctx.now() + mergeOverMs - prevDatum) / DAG));
  return { daysSincePrevious: dagen, commitsSincePrevious: commits, addedCodeLines: regels };
}

export function zetCijfers(tekst, versie, cijfers) {
  const kop = `'${versie}': {`;
  const begin = tekst.indexOf(kop);
  if (begin < 0 || tekst.indexOf(kop, begin + 1) >= 0) throw new ReleaseStop('tekst-checks', `het highlightblok '${versie}' staat er niet precies één keer`);
  const rest = tekst.slice(begin);
  const m = /stats: \{[^}]*\},/.exec(rest);
  if (!m) throw new ReleaseStop('tekst-checks', `het highlightblok '${versie}' heeft geen stats-regel`);
  const nieuw = `stats: { daysSincePrevious: ${cijfers.daysSincePrevious}, commitsSincePrevious: ${cijfers.commitsSincePrevious}, addedCodeLines: ${cijfers.addedCodeLines} },`;
  return tekst.slice(0, begin) + rest.slice(0, m.index) + nieuw + rest.slice(m.index + m[0].length);
}

export function tekstAf(ctx, pad, versie) {
  const notes = ctx.fs.readOrNull(join(pad, `docs/release-notes/v${versie}.md`)) ?? '';
  const changelog = ctx.fs.read(join(pad, 'docs/CHANGELOG.md'));
  const highlights = ctx.fs.read(join(pad, HIGHLIGHTS));
  return notes.trim() !== '' && changelog.includes(`## v${versie} — `) && highlights.includes(`'${versie}': {`);
}

export function tekstControles(ctx, pad, versie) {
  const fouten = [];
  const probeer = (wat, cmd, args, extra = () => null) => {
    const res = ctx.run(cmd, args, { cwd: pad });
    const uit = `${res.stdout}\n${res.stderr}`;
    const fout = res.status !== 0 ? `exit ${res.status}` : extra(uit);
    if (fout) fouten.push(`${wat}: ${fout}\n${uit.trim().split('\n').slice(-25).join('\n')}`);
    return res;
  };
  for (const vorm of ['body', 'notes']) {
    probeer(`release-notes --format=${vorm}`, 'node', ['scripts/release-notes.mjs', `v${versie}`, `--format=${vorm}`],
      uit => (/::warning::/.test(uit) ? 'valt terug op de generieke tekst' : null));
  }
  probeer('verify:release-highlights', 'npm', ['run', 'verify:release-highlights', '--', versie]);
  if (fouten.at(-1)?.startsWith('verify:release-highlights')) {
    const xx = fouten.at(-1).split('\n').filter(r => r.startsWith('XX '));
    if (xx.length && xx.every(r => /komt niet overeen met Git-meting/.test(r))) fouten.pop();
  }
  probeer('gen:release-highlights-json', 'npm', ['run', 'gen:release-highlights-json']);
  probeer('verify:release-highlights-json', 'npm', ['run', 'verify:release-highlights-json']);
  probeer('verify:docs', 'npm', ['run', 'verify:docs']);
  probeer('publish:wiki (proef)', 'npm', ['run', 'publish:wiki'], uit => (/warning\(s\):/.test(uit) ? 'waarschuwingen in de proefgeneratie' : null));
  probeer('check-wiki-links', 'node', ['scripts/run-ts.mjs', 'scripts/check-wiki-links.ts']);
  return fouten;
}

export function teksten(ctx, pad, info) {
  const { versie, base } = info;
  const basis = `Release-text-base: v${versie} ${base}`;
  const schrijven = !tekstAf(ctx, pad, versie) || !ctx.git([
    'log', '--first-parent', '-1', '--format=%H', '--fixed-strings', `--grep=${basis}`, `${base}..HEAD`,
  ], { cwd: pad });
  if (schrijven) {
    const commits = ctx.git(['log', '--oneline', '--no-decorate', `${info.prev}..${info.base}`], { cwd: pad });
    const antwoord = ctx.claude(tekstOpdracht({ ...info, commits }), { cwd: pad, ...TEKST_TOOLS });
    if (!antwoord.ok) throw new ReleaseStop('tekst-agent', antwoord.fout);
    info.tekstAntwoord = antwoord.result;
  }
  buitenGrenzen(ctx, pad, TEKST_PADEN(versie), 'tekst');
  if (!tekstAf(ctx, pad, versie)) throw new ReleaseStop('tekst-agent', 'notes, changelogsectie of highlightblok ontbreekt nog na de tekstagent');
  vulCijfers(ctx, pad, info);
  let fouten = tekstControles(ctx, pad, versie);
  if (fouten.length) {
    const antwoord = ctx.claude(herstelOpdracht({ versie, fouten }), { cwd: pad, ...TEKST_TOOLS });
    if (!antwoord.ok) throw new ReleaseStop('tekst-agent', antwoord.fout);
    buitenGrenzen(ctx, pad, TEKST_PADEN(versie), 'tekst');
    vulCijfers(ctx, pad, info);
    fouten = tekstControles(ctx, pad, versie);
    if (fouten.length) throw new ReleaseStop('tekst-checks', fouten.map(f => f.split('\n')[0]).join('; '));
  }
  commitAlles(ctx, pad, `Release v${versie}: teksten en documentatie`, schrijven ? basis : null);
}

export function vulCijfers(ctx, pad, { versie, prev, base }) {
  const cijfers = meetCijfers(ctx, pad, { prev, base });
  const oud = ctx.fs.read(join(pad, HIGHLIGHTS));
  const nieuw = zetCijfers(oud, versie, cijfers);
  if (nieuw === oud) return false;
  ctx.act(`releasecijfers ${JSON.stringify(cijfers)} invullen`, () => {
    ctx.fs.write(join(pad, HIGHLIGHTS), nieuw);
    moet(ctx, 'tekst-checks', 'npm', ['run', 'gen:release-highlights-json'], { cwd: pad });
  });
  return true;
}

function commitAlles(ctx, pad, bericht, tekstBasis = null) {
  const paden = gewijzigdePaden(ctx, pad);
  if (!paden.length && !tekstBasis) return false;
  ctx.log(ctx.git(['status', '-sb'], { cwd: pad }));
  ctx.act(`commit "${bericht}"`, () => {
    if (paden.length) ctx.git(['add', '--', ...paden], { cwd: pad });
    ctx.git(['commit', '--quiet', '-m', `${bericht}\n\nGemaakt door het releasescript, gestart door een AI-assistent.`,
      ...(tekstBasis ? ['--allow-empty', '-m', tekstBasis] : [])], { cwd: pad });
  });
  return true;
}

export function release(ctx) {
  controleerOrigin(ctx);
  return metMergepauze(ctx, () => releaseStappen(ctx));
}

function releaseStappen(ctx) {
  const regels = [];
  haal(ctx);

  wachtOpReparatie(ctx);
  ciCheck(ctx, ctx.git(['rev-parse', 'origin/main']), { alleenBrowser: true });

  const tags = originTags(ctx);
  if (tags.length === 0) throw new ReleaseStop('geen-tag', 'er is geen stabiele origin-tag');
  const vorige = tags[0];
  const prev = vorige.tag;
  const afgeschreven = isAfgeschreven(ctx, prev);
  if (afgeschreven) {
    regels.push(`${prev} is afgeschreven; de opvolger neemt zijn tekst over.`);
  } else {
    const vorigeRegels = [];
    const acties = ctx.acties;
    const meldingen = ctx.meldingen.length;
    const pr = releasePr(ctx, prev)[0];
    const fout = probeer(() => lever(ctx, vorige, vorigeRegels));
    verslagNa(ctx, fout, () => {
      if (pr && (ctx.acties !== acties || ctx.meldingen.length !== meldingen || fout)) {
        schrijfVerslag(ctx, { nummer: pr.number, tag: prev, kop: fout ? `uitlevering niet af: ${stopTekst(fout)}` : 'uitgeleverd (zonder website)', regels: vorigeRegels });
      }
    });
    regels.push(...vorigeRegels.map(r => `${prev}: ${r}`));
  }

  wachtOpNacht(ctx, regels);
  haal(ctx);

  let kandidaat = kiesKandidaat(ctx, { prev, tags });
  let base = ctx.git(['rev-parse', 'origin/main']);
  if (!ctx.gitOk(['merge-base', '--is-ancestor', vorige.sha, base])) throw new ReleaseStop('kandidaat', `${prev} is geen voorouder van origin/main`);
  if (kandidaat.mode === 'nieuw' && Number(ctx.git(['rev-list', '--count', `${prev}..${base}`])) === 0) {
    const site = afgeschreven ? null : website(ctx, { tag: prev, versie: prev.slice(1) });
    return `niets veranderd sinds ${prev}${site?.open ? `; website open: ${site.regel}` : ''}${meldingTekst(ctx)}`;
  }
  pauzeerMerges(ctx);
  haal(ctx);
  const vast = ctx.git(['rev-parse', 'origin/main']);
  if (vast !== base) {
    if (!ctx.gitOk(['merge-base', '--is-ancestor', base, vast])) throw new ReleaseStop('main-beweegt', 'main is herschreven tijdens de mergepauze');
    base = vast;
    kandidaat = kiesKandidaat(ctx, { prev, tags });
  }
  groeneMain(ctx, base);

  let versie;
  let nummer;
  if (kandidaat.mode === 'main') {
    versie = kandidaat.versie;
    nummer = releasePr(ctx, `v${versie}`)[0]?.number;
    if (!nummer) throw new ReleaseStop('inhoud-ontbreekt', `v${versie} staat ongetagd op main zonder gemergde PR "Release v${versie}"`);
  } else {
    ({ versie, nummer } = releasePrKlaarmaken(ctx, { kandidaat, prev, base, afgeschreven: afgeschreven ? prev : null }));
  }
  const tag = `v${versie}`;
  const sha = tagKlaar(ctx, { versie, prev, nummer, regels });

  ctx.act(`tag ${tag} op ${sha} pushen`, () => {
    ctx.git(['tag', '-a', tag, sha, '-m', `Open Planner Studio ${tag}`]);
    ctx.git(['push', 'origin', `refs/tags/${tag}`]);
  });
  const leverRegels = [`Tag ${tag} op \`${sha}\`.`];
  const fout = probeer(() => lever(ctx, { tag, sha }, leverRegels));
  verslagNa(ctx, fout, () => schrijfVerslag(ctx, { nummer, tag, kop: fout ? `getagd; uitlevering stopte: ${stopTekst(fout)}` : 'getagd en uitgeleverd', regels: leverRegels }));
  const site = website(ctx, { tag, versie });
  leverRegels.push(site.regel);
  schrijfVerslag(ctx, { nummer, tag, kop: site.open ? 'uitgebracht; website nog open (volgende maandag opnieuw)' : 'uitgebracht', regels: leverRegels });
  return `${tag} uitgebracht op ${sha}${site.open ? '; website nog open' : ''}${meldingTekst(ctx)}`;
}

const meldingTekst = ctx => (ctx.meldingen.length ? `; meldingen: ${ctx.meldingen.join(', ')}` : '');

function probeer(fn) {
  try { fn(); return null; } catch (err) { return err; }
}

const stopTekst = err => (err instanceof ReleaseStop ? `${err.code}: ${err.reden}` : err.message);

function verslagNa(ctx, fout, schrijf) {
  if (!fout) return schrijf();
  try { schrijf(); } catch (err) { if (!(err instanceof DroogStop)) ctx.log(`verslag niet bijgewerkt: ${err.message}`); }
  throw fout;
}

function haal(ctx) {
  ctx.git(['fetch', '--quiet', '--prune', '--tags', 'origin']);
}

function groeneMain(ctx, sha) {
  const zoek = () => runs(ctx, 'ci.yml', { head_sha: sha, event: 'push', branch: 'main' })
    .find(r => r.head_sha === sha && r.event === 'push' && r.head_branch === 'main') ?? null;
  const label = `main-CI op ${sha.slice(0, 12)}`;
  const eerste = wachtOfNull(ctx, `${label}: CI start`, () => zoek() ?? undefined, { intervalMs: MINUUT, maxMs: 15 * MINUUT });
  const run = eerste && volgRun(ctx, { label, stopcode: 'main-ci-rood', zoek: () => zoek() ?? eerste });
  if (!run) throw new ReleaseStop('main-ci-ontbreekt', `geen ci.yml-pushrun op main voor ${sha}`);
}

function releasePrKlaarmaken(ctx, { kandidaat, prev, base, afgeschreven }) {
  let pad;
  if (kandidaat.mode === 'pr') {
    pad = werkplek(ctx, 'release-werk', { branch: kandidaat.pr.headRefName, ref: `origin/${kandidaat.pr.headRefName}` });
    ctx.act(`werkplek bijwerken met origin/${kandidaat.pr.headRefName} en origin/main`, () => {
      if (!ctx.gitOk(['merge', '--ff-only', '--quiet', `origin/${kandidaat.pr.headRefName}`], { cwd: pad })
        && !ctx.gitOk(['merge-base', '--is-ancestor', `origin/${kandidaat.pr.headRefName}`, 'HEAD'], { cwd: pad })) {
        throw new ReleaseStop('werkplek', `${pad} en origin/${kandidaat.pr.headRefName} zijn uiteengelopen`);
      }
      if (!ctx.gitOk(['merge-base', '--is-ancestor', base, 'HEAD'], { cwd: pad })
        && !ctx.gitOk(['merge', '--no-edit', '--quiet', base], { cwd: pad })) {
        throw new ReleaseStop('merge-conflict', `origin/main in ${kandidaat.pr.headRefName} mergen gaf een conflict; los het op in ${pad} en start opnieuw`);
      }
    });
  } else {
    pad = werkplek(ctx, 'release-werk', { ref: base, nieuweBranch: true });
    let huidig = ctx.git(['branch', '--show-current'], { cwd: pad });
    const oud = /^release\/v(\d+\.\d+\.\d+)$/.exec(huidig);
    if (huidig && !oud) throw new ReleaseStop('werkplek', `${pad} staat op ${huidig}`);
    if (oud && vergelijk(oud[1], prev) <= 0) huidig = '';
    if (!huidig) {
      ctx.act(`werkplek naar ${base}`, () => ctx.git(['switch', '--quiet', '--detach', base], { cwd: pad }));
    } else if (!ctx.gitOk(['merge-base', '--is-ancestor', base, 'HEAD'], { cwd: pad })) {
      ctx.act(`origin/main mergen in ${huidig}`, () => {
        if (!ctx.gitOk(['merge', '--no-edit', '--quiet', base], { cwd: pad })) throw new ReleaseStop('merge-conflict', `origin/main in ${huidig} mergen gaf een conflict; los het op in ${pad}`);
      });
    }
  }
  npmCi(ctx, pad);
  if (kandidaat.mode === 'nieuw' && !ctx.git(['branch', '--show-current'], { cwd: pad })) {
    ctx.act('npm run bump', () => moet(ctx, 'werkplek', 'npm', ['run', 'bump'], { cwd: pad }));
  }
  const versie = JSON.parse(ctx.fs.read(join(pad, 'package.json'))).version;
  if (vergelijk(versie, prev) <= 0) throw new ReleaseStop('kandidaat', `versie ${versie} in de werkplek is niet hoger dan ${prev}`);
  if (kandidaat.mode !== 'nieuw' && versie !== kandidaat.versie) throw new ReleaseStop('kandidaat', `de werkplek heeft ${versie}, de kandidaat is ${kandidaat.versie}`);
  const branch = `release/v${versie}`;
  if (!ctx.git(['branch', '--show-current'], { cwd: pad })) {
    ctx.act(`branch ${branch}`, () => ctx.git(['switch', '--quiet', '-c', branch], { cwd: pad }));
    commitAlles(ctx, pad, `Release v${versie}: versie`);
  }
  const info = { versie, prev, base, afgeschreven, pad };
  const prBranch = ctx.git(['branch', '--show-current'], { cwd: pad });

  for (let ronde = 1; ; ronde++) {
    if (ronde > 4) throw new ReleaseStop('main-beweegt', 'origin/main schoof vier keer op tijdens de PR-CI');
    haal(ctx);
    const nuBase = ctx.git(['rev-parse', 'origin/main']);
    if (!ctx.gitOk(['merge-base', '--is-ancestor', nuBase, 'HEAD'], { cwd: pad })) {
      ctx.act('origin/main mergen in de releasebranch', () => {
        if (!ctx.gitOk(['merge', '--no-edit', '--quiet', nuBase], { cwd: pad })) throw new ReleaseStop('merge-conflict', `origin/main mergen gaf een conflict in ${pad}`);
      });
    }
    if (ronde === 1 || info.base !== nuBase) {
      info.base = nuBase;
      teksten(ctx, pad, info);
    } else if (vulCijfers(ctx, pad, info)) commitAlles(ctx, pad, `Release v${versie}: releasecijfers`);
    const vertaald = ctx.run('npm', ['run', 'verify:translations'], { cwd: pad }).status === 0;
    const { nummer } = pushEnPr(ctx, { pad, branch: prBranch, versie, info, klaar: vertaald });
    if (!vertaald) {
      throw new ReleaseTaak('vertalen', `verify:translations is rood in ${pad} (branch ${prBranch}); vertaal daar, commit en start het script opnieuw`);
    }
    const head = ctx.git(['rev-parse', 'HEAD'], { cwd: pad });
    wachtOpChecks(ctx, { sha: head, event: 'pull_request', label: `PR-CI op ${head.slice(0, 12)}`, stopcode: 'pr-ci-rood' });
    wachtOpReview(ctx, { sha: head, label: `PR #${nummer}` });
    haal(ctx);
    if (ctx.git(['rev-parse', 'origin/main']) !== nuBase) continue;
    if (vergelijkCijfers(ctx, pad, { versie, prev, base: nuBase })) continue;
    schrijfVerslag(ctx, { nummer, tag: `v${versie}`, kop: 'PR groen; squashmerge', regels: [`PR-head \`${head}\` groen en goedgekeurd door de reviewer.`, `Basis \`${nuBase}\`.`, ...(info.tekstAntwoord ? [`Tekstagent: ${info.tekstAntwoord}`] : [])] });
    laatReleaseDoor(ctx, head);
    ctx.act(`PR #${nummer} squashmergen op ${head}`, () =>
      ctx.gh(['pr', 'merge', String(nummer), '--repo', ctx.repo, '--squash', '--match-head-commit', head]));
    return { versie, nummer };
  }
}

function vergelijkCijfers(ctx, pad, info) {
  const nu = meetCijfers(ctx, pad, info, 2 * MINUUT);
  const tekst = ctx.fs.read(join(pad, HIGHLIGHTS));
  return zetCijfers(tekst, info.versie, nu) !== tekst;
}

function pushEnPr(ctx, { pad, branch, versie, klaar }) {
  if (branch === 'main' || (!/^release\//.test(branch) && branch !== releaseBranchVanPr(ctx, versie))) throw new ReleaseStop('werkplek', `weiger te pushen naar ${branch || 'een losse HEAD'}`);
  const head = ctx.git(['rev-parse', 'HEAD'], { cwd: pad });
  const remote = ctx.gitOk(['rev-parse', '--verify', '--quiet', `origin/${branch}`], { cwd: pad }) ? ctx.git(['rev-parse', `origin/${branch}`], { cwd: pad }) : null;
  let pr = openPrVanBranch(ctx, branch);
  if (pr && !klaar && !pr.isDraft) ctx.act(`PR #${pr.number} terug naar concept`, () => ctx.gh(['pr', 'ready', String(pr.number), '--repo', ctx.repo, '--undo']));
  if (remote !== head) ctx.act(`push ${branch}`, () => ctx.git(['push', '--quiet', 'origin', `HEAD:refs/heads/${branch}`], { cwd: pad }));
  if (!pr) {
    const url = ctx.act(`PR "Release v${versie}" maken`, () => ctx.gh(['pr', 'create', '--repo', ctx.repo, '--base', 'main', '--head', branch,
      ...(klaar ? [] : ['--draft']), '--title', `Release v${versie}`, '--body', `De wekelijkse release v${versie}.\n\nGemaakt door het releasescript (\`scripts/release/run.mjs\`), gestart door een AI-assistent. De voortgang staat in de reactie met \`<!-- ops-release:v${versie} -->\`.`]));
    const nummer = Number(/\/pull\/(\d+)/.exec(String(url))?.[1]);
    if (!nummer) throw new ReleaseStop('onverwacht', `gh pr create gaf geen PR-adres terug: ${url}`);
    pr = { number: nummer, isDraft: !klaar };
  }
  if (klaar && pr.isDraft) ctx.act(`PR #${pr.number} klaar voor review`, () => ctx.gh(['pr', 'ready', String(pr.number), '--repo', ctx.repo]));
  return { nummer: pr.number };
}

function openPrVanBranch(ctx, branch) {
  return ctx.ghJson(['pr', 'list', '--repo', ctx.repo, '--base', 'main', '--state', 'open', '--head', branch,
    '--json', 'number,title,isDraft,isCrossRepository'])
    .find(pr => !pr.isCrossRepository);
}

function releaseBranchVanPr(ctx, versie) {
  return releasePr(ctx, `v${versie}`, 'open')[0]?.headRefName ?? null;
}

function tagKlaar(ctx, { versie, prev, nummer, regels }) {
  for (let ronde = 1; ; ronde++) {
    if (ronde > 4) throw new ReleaseStop('main-beweegt', 'origin/main schoof vier keer op vóór de tag');
    haal(ctx);
    const sha = ctx.git(['rev-parse', 'origin/main']);
    if (JSON.parse(ctx.git(['show', `${sha}:package.json`])).version !== versie) {
      throw new ReleaseStop('poort', `origin/main heeft niet versie ${versie}`);
    }
    groeneMain(ctx, sha);
    ciCheck(ctx, sha, { alleenBrowser: false });
    const pad = werkplek(ctx, 'release-werk', { ref: sha });
    npmCi(ctx, pad);
    const poort = (wat, cmd, args) => {
      const res = ctx.run(cmd, args, { cwd: pad });
      if (res.status !== 0) {
        const staart = `${res.stdout}\n${res.stderr}`.trim().split('\n').slice(-8).join(' | ');
        throw new ReleaseStop(/highlights -- /.test(args.join(' ')) && /Git-meting/.test(staart) ? 'cijfers' : 'poort', `${wat}: ${staart}`);
      }
    };
    if (vergelijk(versie, prev) <= 0) throw new ReleaseStop('poort', `${versie} is niet hoger dan ${prev}`);
    poort('bump-version --check', 'node', ['scripts/bump-version.js', '--check', versie]);
    if (!(ctx.fs.readOrNull(join(pad, `docs/release-notes/v${versie}.md`)) ?? '').trim()) throw new ReleaseStop('poort', `docs/release-notes/v${versie}.md ontbreekt of is leeg`);
    poort('verify:translations', 'npm', ['run', 'verify:translations']);
    poort('verify:release-highlights', 'npm', ['run', 'verify:release-highlights', '--', versie]);
    poort('verify:release-highlights-json', 'npm', ['run', 'verify:release-highlights-json']);
    haal(ctx);
    if (ctx.git(['rev-parse', 'origin/main']) !== sha) continue;
    regels.push(`Main \`${sha}\`: CI groen, gate-controle groen, poorten groen.`);
    schrijfVerslag(ctx, { nummer, tag: `v${versie}`, kop: 'klaar voor de tag', regels: [`Te taggen main-SHA \`${sha}\`; CI, browserrun en poorten groen.`] });
    return sha;
  }
}
