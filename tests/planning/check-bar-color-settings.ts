import './domStub';
import {
  DEFAULT_BAR_COLOR_SELECTION,
  TASK_TYPE_BAR_COLOR_FIELD,
} from '@/types/barColor';
import {
  loadBarColorSelection,
  migrateLegacyBarColorSelection,
  parseBarColorSelection,
  saveBarColorSelection,
} from '@/utils/barColorSettings';
import { checkVoltooid } from './checkKit';

let failures = 0;
const ok = (condition: boolean, message: string) => {
  if (!condition) {
    console.log(`XX  ${message}`);
    failures++;
  }
};
const deepEqual = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b);

const category = {
  mode: 'category',
  field: { src: 'activityCode', typeId: 'discipline' },
} as const;

ok(deepEqual(parseBarColorSelection(category), category), 'geldige categorie blijft behouden');
ok(
  parseBarColorSelection({ mode: 'category', field: { src: 'activityCode' } }) === undefined,
  'categorie zonder typeId wordt geweigerd',
);
ok(
  deepEqual(migrateLegacyBarColorSelection('resource', undefined), {
    mode: 'category', field: { src: 'resource' },
  }),
  'resource migreert naar categorie/resource',
);
ok(
  deepEqual(migrateLegacyBarColorSelection('task', undefined), DEFAULT_BAR_COLOR_SELECTION),
  'eigen taakkleur migreert naar kritiek pad',
);
ok(
  deepEqual(migrateLegacyBarColorSelection('critical', { barColorMode: 'auto' }), { mode: 'auto' }),
  'niet-standaard rapportkeuze wint van standaard schermkeuze',
);
ok(
  deepEqual(migrateLegacyBarColorSelection('auto', { barColorMode: 'resource' }), { mode: 'auto' }),
  'niet-standaard schermkeuze wint bij conflict',
);

const custom = { mode: 'critical', colors: { critical: '#112233', nearCritical: '#445566', normal: '#778899' } } as const;
ok(deepEqual(parseBarColorSelection(custom), custom), 'eigen kleuren blijven behouden bij laden');
localStorage.clear();
await saveBarColorSelection(custom);
ok(deepEqual(await loadBarColorSelection(), custom), 'eigen kleuren overleven opslag');

const levels = { mode: 'wbsLevel', colors: custom.colors, levelColors: { 1: '#005522', 12: '#113399' } } as const;
await saveBarColorSelection(levels);
ok(deepEqual(await loadBarColorSelection(), levels), 'WBS-kleuren op losse niveaus en de eerdere kritieke kleuren overleven opslag');

const partial = { mode: 'critical', colors: { normal: '#005500' } } as const;
localStorage.clear();
await saveBarColorSelection(partial);
ok(deepEqual(await loadBarColorSelection(), partial), 'afzonderlijk gekozen kleur blijft afzonderlijk bij opslag');

localStorage.clear();
await saveBarColorSelection(category);
ok(deepEqual(await loadBarColorSelection(), category), 'canonieke selectie round-tript');

localStorage.clear();
localStorage.setItem('ops-screenBarColorMode', 'resource');
ok(
  deepEqual(await loadBarColorSelection(), { mode: 'category', field: { src: 'resource' } }),
  'legacy instelling wordt geladen en canoniek teruggeschreven',
);
ok(localStorage.getItem('ops-barColorSelection') !== null, 'migratie schrijft de nieuwe sleutel');
ok(
  deepEqual(TASK_TYPE_BAR_COLOR_FIELD, { src: 'builtin', key: 'taskType' }),
  'vaste terugval is taaktype',
);

if (failures > 0) {
  console.log(`bar-color-settings: ${failures} faalregels`);
  process.exit(1);
}
console.log('bar-color-settings: alles groen');
checkVoltooid();
