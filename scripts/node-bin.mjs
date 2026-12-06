import { existsSync } from 'node:fs';
import { join } from 'node:path';

export function nodeBin(root, entryPoint) {
  const script = join(root, 'node_modules', entryPoint);
  if (!existsSync(script)) throw new Error(`${entryPoint} ontbreekt; voer npm ci uit in ${root}.`);
  return script;
}
