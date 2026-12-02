import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { bytesReadFrom } from '@/services/fileAccess/fileStamps';
import { precomputeSha256 } from '@/services/xerSourceArchive';
import { prepareFileDigest, setFileDigestWorkerForTests, type FileDigestWorker } from '@/services/fileDigest/fileDigest';
import type { FileDigestRequest, FileDigestResponse } from '@/services/fileDigest/fileDigest.worker';
import { checkVoltooid } from './checkKit';

let passed = 0;
let failed = 0;
async function check(name: string, run: () => Promise<void>) {
  try { await run(); passed++; console.log(`OK ${name}`); }
  catch (error) { failed++; console.error(`XX ${name}`, error); }
}

const subtle = globalThis.crypto.subtle;
const realDigest = subtle.digest.bind(subtle);
let mainDigests = 0;
Object.defineProperty(subtle, 'digest', {
  configurable: true,
  value: (algorithm: AlgorithmIdentifier, data: BufferSource) => { mainDigests++; return realDigest(algorithm, data); },
});

const nodeHex = (bytes: Uint8Array) => createHash('sha256').update(bytes).digest('hex');
const contentOf = (size: number, seed: number) => Uint8Array.from({ length: size }, (_, i) => (i * 31 + seed) % 251);

class FakeWorker implements FileDigestWorker {
  onmessage: ((event: MessageEvent<FileDigestResponse>) => void) | null = null;
  onerror: ((event: Event) => void) | null = null;
  readonly requests: FileDigestRequest[] = [];
  terminated = false;
  constructor(private readonly mode: 'answer' | 'error' | 'silent' | 'refuse') {
    if (mode !== 'silent') setTimeout(() => this.emit({ ready: true }), 0);
  }
  postMessage(message: FileDigestRequest): void {
    this.requests.push(message);
    if (this.mode === 'error') { setTimeout(() => this.onerror?.(new Event('error')), 0); return; }
    if (this.mode !== 'answer' && this.mode !== 'refuse') return;
    void message.file.arrayBuffer().then(buffer => this.emit({
      id: message.id, hex: this.mode === 'refuse' ? null : nodeHex(new Uint8Array(buffer)),
    }));
  }
  terminate(): void { this.terminated = true; }
  private emit(data: FileDigestResponse): void { this.onmessage?.({ data } as MessageEvent<FileDigestResponse>); }
}

async function main() {
  await check('een gelezen bestand: de hash komt uit de worker, het hoofdspoor rekent niets', async () => {
    const workers: FakeWorker[] = [];
    setFileDigestWorkerForTests(() => { const w = new FakeWorker('answer'); workers.push(w); return w; });
    const content = contentOf(200_000, 1);
    const bytes = bytesReadFrom(new File([content], 'plan.ifc'), new Uint8Array(content));
    mainDigests = 0;
    assert.equal(await precomputeSha256(bytes), nodeHex(content), 'dezelfde hash');
    assert.equal(mainDigests, 0, 'geen digest op het hoofdspoor');
    assert.equal(workers.length, 1, 'één worker');
    assert.equal(workers[0]!.requests.length, 1, 'één verzoek');
    assert.equal(await precomputeSha256(bytes), nodeHex(content), 'opnieuw dezelfde hash');
    assert.equal(workers[0]!.requests.length, 1, 'het tweede antwoord komt uit wat al bekend is');
    const other = contentOf(50_000, 7);
    const second = bytesReadFrom(new File([other], 'ander.ifc'), new Uint8Array(other));
    const both = await Promise.all([precomputeSha256(second), precomputeSha256(second)]);
    assert.deepEqual(both, [nodeHex(other), nodeHex(other)], 'twee gelijktijdige vragen');
    assert.equal(workers[0]!.requests.length, 2, 'samen één verzoek, en dezelfde worker');
    assert.equal(mainDigests, 0, 'nog steeds geen digest op het hoofdspoor');
  });

  await check('vooraf gestart (in rust na het opstarten): het openen gebruikt die worker, er komt er geen bij', async () => {
    const workers: FakeWorker[] = [];
    setFileDigestWorkerForTests(() => { const w = new FakeWorker('answer'); workers.push(w); return w; });
    prepareFileDigest();
    prepareFileDigest();
    assert.equal(workers.length, 1, 'één worker vooraf');
    const content = contentOf(40_000, 13);
    const bytes = bytesReadFrom(new File([content], 'plan.ifc'), new Uint8Array(content));
    mainDigests = 0;
    assert.equal(await precomputeSha256(bytes), nodeHex(content), 'dezelfde hash');
    assert.equal(workers.length, 1, 'dezelfde worker');
    assert.equal(workers[0]!.requests.length, 1, 'één verzoek');
    assert.equal(mainDigests, 0, 'geen digest op het hoofdspoor');
  });

  await check('bytes zonder bestand of met een andere grootte: de hash op het hoofdspoor, zoals altijd', async () => {
    const workers: FakeWorker[] = [];
    setFileDigestWorkerForTests(() => { const w = new FakeWorker('answer'); workers.push(w); return w; });
    const content = contentOf(10_000, 3);
    mainDigests = 0;
    assert.equal(await precomputeSha256(new Uint8Array(content)), nodeHex(content), 'zonder bestand');
    const shorter = bytesReadFrom(new File([content.subarray(1)], 'kort.ifc'), new Uint8Array(content));
    assert.equal(await precomputeSha256(shorter), nodeHex(content), 'een bestand met een andere grootte telt niet');
    assert.equal(mainDigests, 2, 'twee keer op het hoofdspoor');
    assert.equal(workers.length, 0, 'geen worker nodig');
  });

  for (const mode of ['error', 'refuse', 'none'] as const) {
    await check(`de worker ${mode === 'error' ? 'faalt' : mode === 'refuse' ? 'kan het bestand niet lezen' : 'bestaat niet'}: de hash komt van het hoofdspoor`, async () => {
      const workers: FakeWorker[] = [];
      setFileDigestWorkerForTests(() => {
        if (mode === 'none') return null;
        const w = new FakeWorker(mode);
        workers.push(w);
        return w;
      });
      const content = contentOf(30_000, 5);
      const bytes = bytesReadFrom(new File([content], 'plan.ifc'), new Uint8Array(content));
      mainDigests = 0;
      assert.equal(await precomputeSha256(bytes), nodeHex(content), 'de juiste hash');
      assert.equal(mainDigests, 1, 'één digest op het hoofdspoor');
      if (mode === 'error') assert.equal(workers[0]!.terminated, true, 'de kapotte worker is gestopt');
    });
  }

  await check('een worker die niet start: na de startgrens de hash van het hoofdspoor', async () => {
    const workers: FakeWorker[] = [];
    const realSetTimeout = globalThis.setTimeout;
    const timers: (() => void)[] = [];
    globalThis.setTimeout = ((run: () => void, ms?: number) => {
      if (ms === 3_000) { timers.push(run); return 0; }
      return realSetTimeout(run, ms);
    }) as typeof setTimeout;
    try {
      setFileDigestWorkerForTests(() => { const w = new FakeWorker('silent'); workers.push(w); return w; });
      const content = contentOf(20_000, 9);
      const bytes = bytesReadFrom(new File([content], 'plan.ifc'), new Uint8Array(content));
      mainDigests = 0;
      const hashing = precomputeSha256(bytes);
      assert.equal(timers.length, 1, 'een startgrens');
      timers[0]!();
      assert.equal(await hashing, nodeHex(content), 'de juiste hash');
      assert.equal(mainDigests, 1, 'één digest op het hoofdspoor');
      assert.equal(workers[0]!.terminated, true, 'de worker is gestopt');
    } finally {
      globalThis.setTimeout = realSetTimeout;
    }
  });

  await check('een vervangen Worker-constructor (zoals in tests): geen hashworker, de hash op het hoofdspoor', async () => {
    const g = globalThis as unknown as { Worker?: unknown };
    let constructed = 0;
    g.Worker = class { constructor() { constructed++; } };
    try {
      setFileDigestWorkerForTests(null);
      const content = contentOf(8_000, 11);
      const bytes = bytesReadFrom(new File([content], 'plan.ifc'), new Uint8Array(content));
      mainDigests = 0;
      assert.equal(await precomputeSha256(bytes), nodeHex(content), 'de juiste hash');
      assert.equal(mainDigests, 1, 'één digest op het hoofdspoor');
      assert.equal(constructed, 0, 'de vervangen constructor is niet gebruikt');
    } finally {
      delete g.Worker;
    }
  });

  setFileDigestWorkerForTests(null);
  console.log(`Bestandshash: ${passed} geslaagd, ${failed} mislukt.`);
  if (failed) process.exitCode = 1;
  checkVoltooid();
}
await main().catch(error => { console.error(error); process.exitCode = 1; });
