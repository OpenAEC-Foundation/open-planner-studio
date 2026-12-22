import {
  detectJustUpdated,
  pickInstallerAsset,
  findCurrentAndPrevious,
  computeComparison,
  type GhRelease,
} from '@/services/updater/releaseInfo';
import { getReleaseHighlights } from '@/services/updater/releaseHighlights';
import { checkVoltooid } from './checkKit';

let failures = 0;
function check(name: string, cond: boolean): void {
  if (!cond) {
    failures++;
    console.error(`XX ${name}`);
  } else {
    console.log(`ok ${name}`);
  }
}

check('detect: echte eerste start (geen versie, welkomst niet gezien) → null', detectJustUpdated(undefined, '2026.7.13', false) === null);
check('detect: echte eerste start met lege opgeslagen versie → null', detectJustUpdated('', '2026.7.13', false) === null);
check('detect: upgrade zonder lastVersion (welkomst al gezien) → from null, to huidig', JSON.stringify(detectJustUpdated(undefined, '2026.7.13', true)) === JSON.stringify({ from: null, to: '2026.7.13' }));
check('detect: lege opgeslagen versie bij bestaande gebruiker → from null', JSON.stringify(detectJustUpdated('', '2026.7.13', true)) === JSON.stringify({ from: null, to: '2026.7.13' }));
check('detect: gelijk → null', detectJustUpdated('2026.7.13', '2026.7.13', true) === null);
check('detect: sprong → van/naar', JSON.stringify(detectJustUpdated('2026.7.12', '2026.7.13', true)) === JSON.stringify({ from: '2026.7.12', to: '2026.7.13' }));
check('detect: upgrade mét lastVersion toont ook zonder welkomstvlag', JSON.stringify(detectJustUpdated('2026.7.12', '2026.7.13', false)) === JSON.stringify({ from: '2026.7.12', to: '2026.7.13' }));
check('detect: downgrade telt ook', detectJustUpdated('2026.7.11', '2026.7.10', true) !== null);

const assets = [
  { name: 'ops_2026.7.11_amd64.AppImage', size: 90_000_000 },
  { name: 'ops_2026.7.11_amd64.AppImage.sig', size: 200 },
  { name: 'ops_2026.7.11_amd64.deb', size: 45_000_000 },
  { name: 'ops_2026.7.11_x64-setup.exe', size: 12_000_000 },
  { name: 'ops_2026.7.11_universal.dmg', size: 30_000_000 },
];
check('asset: appimage', pickInstallerAsset(assets, 'appimage', 'linux')?.size === 90_000_000);
check('asset: deb', pickInstallerAsset(assets, 'deb', 'linux')?.size === 45_000_000);
check('asset: native windows → -setup.exe', pickInstallerAsset(assets, 'native', 'windows')?.size === 12_000_000);
check('asset: native macos → dmg', pickInstallerAsset(assets, 'native', 'macos')?.size === 30_000_000);
check('asset: snap → null', pickInstallerAsset(assets, 'snap', 'linux') === null);
check('asset: ontbrekend → null', pickInstallerAsset([], 'appimage', 'linux') === null);

const releases: GhRelease[] = [
  { tag_name: 'v2026.7.11', published_at: '2026-07-13T00:00:00Z', body: 'Nieuw in .11', prerelease: false, draft: false, assets: [{ name: 'ops_x64-setup.exe', size: 12_000_000 }] },
  { tag_name: 'v2026.7.10-beta', published_at: '2026-07-05T00:00:00Z', body: 'beta', prerelease: true, draft: false, assets: [] },
  { tag_name: 'v2026.7.10', published_at: '2026-07-01T00:00:00Z', body: 'oud', prerelease: false, draft: false, assets: [{ name: 'ops_x64-setup.exe', size: 15_000_000 }] },
];
const found = findCurrentAndPrevious(releases, '2026.7.11');
check('find: huidige op tag (met v-prefix tolerantie)', found.current?.tag_name === 'v2026.7.11');
check('find: vorige slaat prerelease over', found.previous?.tag_name === 'v2026.7.10');

const cmp = computeComparison(found.current!, found.previous, 'native', 'windows');
check('compare: 12 dagen', cmp.daysBetween === 12);
check('compare: 3 MB kleiner (negatief)', cmp.sizeDeltaBytes === -3_000_000);
check('compare: huidige grootte', cmp.currentSizeBytes === 12_000_000);

const soloCmp = computeComparison(found.current!, null, 'native', 'windows');
check('compare: zonder vorige → daysBetween null', soloCmp.daysBetween === null);
check('compare: zonder vorige → sizeDelta null', soloCmp.sizeDeltaBytes === null);

const highlights = getReleaseHighlights('v2026.8.1');
check('highlights: huidige release heeft primaire highlight', highlights?.primary !== undefined);
check('highlights: onbekende versie valt veilig terug', getReleaseHighlights('1900.1.1') === null);
check('highlights: ook zichtbare rubrieklabels zijn vertaald', getReleaseHighlights('2026.8.1', 'nl')?.secondary[0]?.category === 'RESOURCEBIBLIOTHEKEN' && getReleaseHighlights('2026.8.1', 'ar')?.secondary[0]?.category === 'الموارد');

if (failures > 0) {
  console.error(`\nTOTAAL: ${failures} afwijking(en)`);
  process.exitCode = 1;
} else {
  console.log('\nTOTAAL: alles groen');
}
checkVoltooid();
