import { createHash } from 'node:crypto';
import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { spaceWrittenStep } from '../tests/fixtures/spacedIfc';

const directory = process.argv[2];
const manifestPath = join(directory, 'datasets.json');
const manifest: { datasets: Array<{ file: string; fileBytes: number; ifcBytes: number; fileSha256: string; contentSha256: string }> } =
  JSON.parse(readFileSync(manifestPath, 'utf8'));
for (const dataset of manifest.datasets) {
  const file = join(directory, dataset.file);
  const text = spaceWrittenStep(readFileSync(file, 'utf8'));
  writeFileSync(file, text);
  dataset.fileBytes = dataset.ifcBytes = Buffer.byteLength(text);
  dataset.fileSha256 = dataset.contentSha256 = createHash('sha256').update(text).digest('hex');
}
writeFileSync(manifestPath, JSON.stringify(manifest, null, 2));
