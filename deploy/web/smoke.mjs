#!/usr/bin/env node
import { pathToFileURL } from 'node:url';

const IMMUTABLE = 'public, max-age=31536000, immutable';
const ASSET_NAME = /["'`/(]([A-Za-z0-9_.~-]+-[A-Za-z0-9_-]{8}\.(?:js|css|wasm|ttf|otf|woff2?|png|svg))["'`)?#]/g;
const ASSET_TYPES = {
  js: 'application/javascript',
  css: 'text/css',
  wasm: 'application/wasm',
  ttf: 'font/ttf',
  otf: 'font/otf',
  woff: 'font/woff',
  woff2: 'font/woff2',
  png: 'image/png',
  svg: 'image/svg+xml',
};
const REQUIRED_ASSET_KINDS = ['js', 'css', 'wasm', 'ttf', 'woff2'];

const failures = [];
const check = (ok, message) => {
  if (ok) console.log(`ok   ${message}`);
  else {
    console.log(`FAIL ${message}`);
    failures.push(message);
  }
};

const typeOf = response => (response.headers.get('content-type') ?? '').split(';')[0].trim();

async function get(url, { redirect = 'follow' } = {}) {
  const response = await fetch(url, { redirect });
  const body = redirect === 'follow' ? Buffer.from(await response.arrayBuffer()) : Buffer.alloc(0);
  return { response, body, text: () => body.toString('utf8') };
}

async function expectFile(url, type, cache, label) {
  const { response, text } = await get(url);
  const name = label ?? new URL(url).pathname;
  check(response.status === 200, `${name}: status ${response.status}`);
  check(typeOf(response) === type, `${name}: Content-Type ${typeOf(response) || '(none)'} is ${type}`);
  check(response.headers.get('cache-control') === cache, `${name}: Cache-Control ${response.headers.get('cache-control')} is ${cache}`);
  check(response.headers.get('x-content-type-options') === 'nosniff', `${name}: X-Content-Type-Options nosniff`);
  return text();
}

async function httpChecks(base) {
  const html = await expectFile(base.href, 'text/html', 'no-cache', `${base.pathname} (index.html)`);
  check(!html.includes('openaec-analytics-loader'), 'index.html carries no analytics loader');
  check(!/<script[^>]+src="https?:/i.test(html), 'index.html loads no script from another origin');

  const referenced = [...html.matchAll(/(?:src|href)="([^"]+)"/g)].map(match => match[1]);
  for (const reference of referenced) {
    check(reference.startsWith(base.pathname), `index.html reference ${reference} starts with ${base.pathname}`);
  }

  const assetsBase = new URL('assets/', base);
  const seen = new Map();
  const queue = referenced
    .filter(reference => reference.startsWith(assetsBase.pathname))
    .map(reference => reference.slice(assetsBase.pathname.length));
  while (queue.length > 0) {
    const name = queue.shift();
    if (seen.has(name)) continue;
    const kind = name.slice(name.lastIndexOf('.') + 1);
    seen.set(name, kind);
    const text = await expectFile(new URL(name, assetsBase).href, ASSET_TYPES[kind], IMMUTABLE);
    if (kind === 'js' || kind === 'css') {
      for (const match of text.matchAll(ASSET_NAME)) if (!seen.has(match[1])) queue.push(match[1]);
    }
  }
  const kinds = new Set(seen.values());
  console.log(`     ${seen.size} hashed assets checked`);
  for (const kind of REQUIRED_ASSET_KINDS) check(kinds.has(kind), `at least one hashed .${kind} asset was found and checked`);

  await expectFile(new URL('theme-prepaint.js', base).href, 'application/javascript', 'no-cache');
  await expectFile(new URL('manifest.webmanifest', base).href, 'application/manifest+json', 'no-cache');
  await expectFile(new URL('release-highlights.json', base).href, 'application/json', 'no-cache');
  const docs = JSON.parse(await expectFile(new URL('docs/manifest.json', base).href, 'application/json', 'no-cache'));
  check(docs !== null && typeof docs === 'object', 'docs/manifest.json is JSON');
  const examples = JSON.parse(await expectFile(new URL('examples/manifest.json', base).href, 'application/json', 'no-cache'));
  const example = examples.examples?.[0]?.file;
  check(typeof example === 'string' && example.endsWith('.ifc'), `examples/manifest.json names an IFC example (${example})`);
  if (typeof example === 'string') {
    const ifc = await expectFile(new URL(`examples/${example}`, base).href, 'application/x-step', 'no-cache');
    check(ifc.startsWith('ISO-10303-21;'), `examples/${example} is a STEP file`);
  }

  const missing = await get(new URL('assets/does-not-exist-00000000.js', base).href);
  check(missing.response.status === 404, `a missing asset is 404 (got ${missing.response.status})`);
  check(missing.response.headers.get('cache-control') !== IMMUTABLE, 'a missing asset is not cached as immutable');

  const entry = [...seen.keys()].find(name => name.endsWith('.js'));
  const gzip = await fetch(new URL(entry ?? 'index.html', assetsBase), { headers: { 'accept-encoding': 'gzip' } });
  await gzip.arrayBuffer();
  check(gzip.headers.get('content-encoding') === 'gzip', 'JavaScript is served gzip-compressed on request');

  if (base.pathname !== '/') {
    const bare = await get(new URL(base.pathname.replace(/\/$/, ''), base).href, { redirect: 'manual' });
    check(bare.response.status === 301, `${base.pathname.replace(/\/$/, '')} redirects (got ${bare.response.status})`);
    check(bare.response.headers.get('location') === base.pathname, `the redirect goes to ${base.pathname} (got ${bare.response.headers.get('location')})`);
  }
}

async function browserCheck(base) {
  const { chromium } = await import('@playwright/test');
  const browser = await chromium.launch();
  try {
    const page = await browser.newPage();
    const problems = [];
    const requests = [];
    page.on('pageerror', error => problems.push(`page error: ${error.message}`));
    page.on('console', message => { if (message.type() === 'error') problems.push(`console error: ${message.text()}`); });
    page.on('requestfailed', request => problems.push(`request failed: ${request.url()} (${request.failure()?.errorText})`));
    page.on('request', request => requests.push(request.url()));
    page.on('response', response => { if (response.status() >= 400) problems.push(`HTTP ${response.status()}: ${response.url()}`); });
    page.on('worker', worker => requests.push(worker.url()));

    await page.goto(base.href);
    await page.locator('[data-ops-welcome-dialog]').waitFor({ state: 'attached', timeout: 30_000 });
    await page.waitForLoadState('networkidle');

    check(problems.length === 0, `the app starts in Chromium without errors${problems.length ? `:\n       ${problems.join('\n       ')}` : ''}`);
    const fetched = requests.filter(url => /^https?:/.test(url));
    const outside = fetched.filter(url => new URL(url).origin !== base.origin);
    check(outside.length === 0, `the app contacts no other origin at startup${outside.length ? `: ${outside.join(', ')}` : ''}`);
    const offBase = fetched.filter(url => new URL(url).origin === base.origin && !new URL(url).pathname.startsWith(base.pathname));
    check(offBase.length === 0, `every request stays under ${base.pathname}${offBase.length ? `: ${offBase.join(', ')}` : ''}`);
    console.log(`     ${fetched.length} requests at startup`);
  } finally {
    await browser.close();
  }
}

export async function main(argv) {
  const args = argv.filter(arg => !arg.startsWith('--'));
  if (args.length !== 1) {
    console.error('usage: node deploy/web/smoke.mjs <url ending in the base path, e.g. http://127.0.0.1:8080/> [--browser]');
    return 2;
  }
  const base = new URL(args[0]);
  if (!base.pathname.endsWith('/')) base.pathname += '/';
  await httpChecks(base);
  if (argv.includes('--browser')) await browserCheck(base);
  console.log(failures.length === 0 ? 'web image smoke test: passed' : `web image smoke test: ${failures.length} failure(s)`);
  return failures.length === 0 ? 0 : 1;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  process.exitCode = await main(process.argv.slice(2));
}
