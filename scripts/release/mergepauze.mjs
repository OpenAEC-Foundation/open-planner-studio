import { randomUUID } from 'node:crypto';
import { join } from 'node:path';
import { ReleaseStop, ReleaseTaak } from './uitkomst.mjs';

const pad = ctx => join(ctx.root, '.git/ops-release-mergepauze');
const onbevestigd = ctx => pad(ctx) + '.onbevestigd';
const endpoint = ctx => `repos/${ctx.repo}/branches/main/protection/required_status_checks/contexts`;
const prefix = 'ops-release/';

function eigenPauze(ctx, lijst) {
  const wacht = ctx.fs.readOrNull(onbevestigd(ctx));
  const naam = wacht ?? ctx.fs.readOrNull(pad(ctx));
  if (naam !== null && !/^ops-release\/[0-9a-f-]{36}$/.test(naam)) throw new ReleaseStop('mergepauze', 'onbekend lokaal pauzebestand');
  if (wacht !== null) {
    if (!lijst.includes(naam)) throw new ReleaseStop('mergepauze', `${naam} nog onbevestigd, bewaar de naam en herhaal --vrijgeven`);
    ctx.fs.rename(onbevestigd(ctx), pad(ctx));
  }
  return naam;
}

function controles(ctx, methode, naam) {
  const args = ['api', endpoint(ctx)];
  if (methode) args.push('-X', methode, '-f', `contexts[]=${naam}`);
  const lijst = ctx.ghJson(args);
  if (!Array.isArray(lijst)) throw new Error('onbekend antwoord op de verplichte controles van main');
  return lijst;
}

export function pauzeerMerges(ctx) {
  if (ctx.droog) return;
  const lijst = controles(ctx);
  const naam = eigenPauze(ctx, lijst) ?? prefix + randomUUID();
  if (!lijst.includes('review')) throw new ReleaseStop('mergepauze', 'review is niet verplicht op main');
  if (lijst.some(c => c.startsWith(prefix) && c !== naam)) throw new ReleaseStop('mergepauze', 'andere release actief op main');
  ctx.mergepauze = naam;
  if (!lijst.includes(naam)) {
    ctx.fs.write(onbevestigd(ctx), naam);
    const na = ctx.act(`merges naar main pauzeren (${naam})`, () => controles(ctx, 'POST', naam));
    if (!na.includes(naam) || !lijst.every(c => na.includes(c))) throw new ReleaseStop('mergepauze', 'GitHub bevestigt de mergepauze niet');
    ctx.fs.rename(onbevestigd(ctx), pad(ctx));
  }
}

export function laatReleaseDoor(ctx, head) {
  const naam = ctx.mergepauze;
  const lijst = controles(ctx);
  if (!naam || !lijst.includes(naam) || !lijst.includes('review')) throw new ReleaseStop('mergepauze', 'de verplichte releasecontrole of review ontbreekt');
  ctx.act(`alleen release-head ${head} doorlaten`, () => ctx.gh([
    'api', '-X', 'POST', `repos/${ctx.repo}/statuses/${head}`, '-f', `context=${naam}`,
    '-f', 'state=success', '-f', 'description=Open Planner Studio release',
  ]));
}

export function hervatMerges(ctx) {
  if (ctx.droog || !(ctx.fs.exists(pad(ctx)) || ctx.fs.exists(onbevestigd(ctx)))) return false;
  let naam;
  try {
    const lijst = controles(ctx);
    naam = eigenPauze(ctx, lijst);
    if (lijst.includes(naam)) {
      const na = ctx.act(`mergepauze opheffen (${naam})`, () => controles(ctx, 'DELETE', naam));
      if (na.includes(naam) || !lijst.every(c => c === naam || na.includes(c))) throw new Error('GitHub bevestigt het opheffen niet');
    }
    ctx.fs.rm(pad(ctx));
    ctx.mergepauze = null;
    return true;
  } catch (err) {
    if (err instanceof ReleaseStop) throw err;
    throw new ReleaseStop('mergepauze', `${naam ?? 'Pauze'} mogelijk nog actief, voer --vrijgeven uit. ${err.message}`);
  }
}

export function metMergepauze(ctx, stap) {
  let vertalen = false;
  let fout;
  try {
    return stap();
  } catch (err) {
    fout = err;
    vertalen = err instanceof ReleaseTaak && err.code === 'vertalen';
    throw err;
  } finally {
    if (!vertalen) {
      try { hervatMerges(ctx); } catch (err) {
        if (fout) ctx.meld('release-fout', fout.message);
        throw err;
      }
    }
  }
}
