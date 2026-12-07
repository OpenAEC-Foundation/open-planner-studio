import { existsSync } from 'node:fs';
import { createRequire } from 'node:module';
import { dirname, join, resolve } from 'node:path';

function missingDependency(root, name, cause) {
  return new Error(`${name} ontbreekt; voer npm ci uit in ${root}.`, { cause });
}

export function nodeBin(root, packageName, cliName = packageName) {
  const require = createRequire(resolve(root, 'package.json'));
  let manifest;
  try {
    manifest = require.resolve(`${packageName}/package.json`);
  } catch (error) {
    if (error?.code !== 'MODULE_NOT_FOUND') throw error;
    throw missingDependency(root, packageName, error);
  }
  const { bin } = require(manifest);
  const entryPoint = typeof bin === 'string' ? bin : bin?.[cliName];
  if (!entryPoint) throw missingDependency(root, `${packageName} (${cliName})`);
  const script = join(dirname(manifest), entryPoint);
  if (!existsSync(script)) throw missingDependency(root, `${packageName}/${entryPoint}`);
  return script;
}

export async function loadPlaywright(root) {
  try {
    return await import('@playwright/test');
  } catch (error) {
    if (error?.code !== 'ERR_MODULE_NOT_FOUND' && error?.code !== 'MODULE_NOT_FOUND') throw error;
    throw missingDependency(root, '@playwright/test', error);
  }
}
