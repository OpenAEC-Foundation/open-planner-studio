import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';

const REPORT_NAMESPACES = ['common', 'task', 'report'];

export function headlessAssetFiles(root) {
  const files = new Map();
  const add = (name, file) => {
    if (!existsSync(file)) throw new Error(`ingebed bestand ontbreekt: ${file}`);
    files.set(name, file);
  };
  add('agent/planning-guide.md', join(root, 'public/agent/planning-guide.md'));
  for (const skill of readdirSync(join(root, 'public/skills')).sort()) {
    const file = join(root, 'public/skills', skill, 'SKILL.md');
    if (existsSync(file)) add(`skills/${skill}/SKILL.md`, file);
  }
  const pdf = join(root, 'src/services/pdf');
  add('report/hb-subset.wasm', join(pdf, 'vendor/hb-subset.wasm'));
  add('report/resvg.wasm', join(root, 'node_modules/@resvg/resvg-wasm/index_bg.wasm'));
  for (const font of readdirSync(join(pdf, 'fonts')).sort()) {
    if (font.endsWith('.ttf')) add(`report/${font}`, join(pdf, 'fonts', font));
  }
  const locales = join(root, 'src/i18n/locales');
  for (const language of readdirSync(locales).sort()) {
    for (const namespace of REPORT_NAMESPACES) add(`locales/${language}/${namespace}.json`, join(locales, language, `${namespace}.json`));
  }
  add('ifcx/ifcx-save.wasm', join(root, 'src/services/ifc/ifcx/vendor/ifcx-save.wasm'));
  return files;
}

export const isTextAsset = (name) => name.endsWith('.md') || name.endsWith('.json');

export function headlessAssetBytes(file) {
  const bytes = readFileSync(file);
  return file.endsWith('.json') ? Buffer.from(JSON.stringify(JSON.parse(bytes.toString('utf8')))) : bytes;
}
