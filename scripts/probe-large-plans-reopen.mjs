import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { chromium } from '@playwright/test';
import { preview } from 'vite';
import { reopenSaved } from './measure-large-plans-file.mjs';

const work = mkdtempSync(join(tmpdir(), 'ops-teruglezen-'));
const server = await preview({ configFile: false, build: { outDir: resolve(process.argv[2]) },
  preview: { host: '127.0.0.1', port: 0 } });
const browser = await chromium.launch();
try {
  const page = await browser.newPage();
  await page.goto(`http://127.0.0.1:${server.httpServer.address().port}/`);
  const fixtures = [
    ['public/examples/showcase-verbouwing-eengezinswoning.ifc', 'task-mvp6eel2x2ge26', 'Start of refurbishment', 'Set up site', 20, []],
    ['tests/fixtures/ifcx/eigen/datumgevallen.ifcx', 'binnen-een-dag', 'Taak binnen-een-dag', 'Taak handmatig', 4, ['ifcForeignContent', 'ifcx']],
  ];
  for (const [fixture, taskId, original, other, tasks, flags] of fixtures) {
    const format = fixture.split('.').at(-1);
    const file = 'opgeslagen.' + format;
    const path = join(work, file);
    const dataset = { file, format, tasks };
    const marker = 'Meting-Opslaan';
    const source = readFileSync(fixture, 'utf8');
    const saved = source.replaceAll(original, marker);
    writeFileSync(path, saved);
    const open = (expected = {}) => reopenSaved(page, { dataset, flags, marker, taskId, target: file, path, timeout: 30_000, ...expected });
    assert.equal((await open()).editedTask, marker);
    await assert.rejects(() => open({ marker: original }), /Bewerkte taak ontbreekt/);
    await assert.rejects(() => open({ dataset: { ...dataset, tasks: tasks + 1 } }), /Verkeerd aantal taken/);
    writeFileSync(path, source.replaceAll(other, marker));
    await assert.rejects(open, /Bewerkte taak ontbreekt/);
    writeFileSync(path, saved.trimEnd().slice(0, -1));
    await assert.rejects(open, /Opnieuw openen mislukt:/);
    console.log(`${format}: ${tasks} taken met de bewerking op ${taskId} heropend, verwisselde taak en afgeknot bestand geweigerd`);
  }
} finally {
  await browser.close();
  await server.close();
}
