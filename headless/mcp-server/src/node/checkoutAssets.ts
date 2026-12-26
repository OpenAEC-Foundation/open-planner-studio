import { readFile } from 'node:fs/promises';
import { headlessAssetFiles } from '../../../../scripts/lib/headless-assets.mjs';
import type { HeadlessPlatform } from '../platform';

export function checkoutAssets(repo: string): HeadlessPlatform['asset'] {
  const files = headlessAssetFiles(repo);
  return async (name) => {
    const file = files.get(name);
    return file === undefined ? null : new Uint8Array(await readFile(file));
  };
}
