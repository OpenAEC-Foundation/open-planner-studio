import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import {
  RELEASE_HIGHLIGHT_CATALOG,
  RELEASE_HIGHLIGHT_LOCALES,
  type ReleaseHighlightLocale,
} from '@/services/updater/releaseHighlights';

const OUTPUT = join(process.cwd(), 'public', 'release-highlights.json');

function compareVersionsDescending(a: string, b: string): number {
  const pa = a.split('.').map(Number);
  const pb = b.split('.').map(Number);
  for (let i = 0; i < Math.max(pa.length, pb.length); i += 1) {
    const diff = (pb[i] ?? 0) - (pa[i] ?? 0);
    if (diff !== 0) return diff;
  }
  return 0;
}

interface JsonHighlight {
  category: string;
  title: string;
  description: string;
  icon: string;
  docsId?: string;
}

function buildDocument(generated: string): unknown {
  const releases = Object.keys(RELEASE_HIGHLIGHT_CATALOG)
    .sort(compareVersionsDescending)
    .map(version => {
      const block = RELEASE_HIGHLIGHT_CATALOG[version]!;
      const highlights: Record<string, { primary: JsonHighlight; secondary: JsonHighlight[] }> = {};
      for (const locale of RELEASE_HIGHLIGHT_LOCALES as readonly ReleaseHighlightLocale[]) {
        const copy = block.copy[locale];
        if (!copy) continue;
        const [primaryCopy, ...secondaryCopy] = copy;
        const primary: JsonHighlight = {
          category: primaryCopy.category,
          title: primaryCopy.title,
          description: primaryCopy.description,
          icon: block.primary.icon,
        };
        if (block.primary.docsId !== undefined) primary.docsId = block.primary.docsId;
        highlights[locale] = {
          primary,
          secondary: secondaryCopy.map((item, index) => ({
            category: item.category,
            title: item.title,
            description: item.description,
            icon: block.secondary[index]!.icon,
          })),
        };
      }
      return {
        version,
        tag: `v${version}`,
        stats: {
          daysSincePrevious: block.stats.daysSincePrevious,
          commitsSincePrevious: block.stats.commitsSincePrevious,
          addedCodeLines: block.stats.addedCodeLines,
        },
        highlights,
      };
    });

  return { schema: 1, product: 'open-planner-studio', generated, releases };
}

const serialize = (generated: string): string => `${JSON.stringify(buildDocument(generated), null, 2)}\n`;

const check = process.argv.includes('--check');

function readCurrent(): { text: string; generated: string } | null {
  let text: string;
  try {
    text = readFileSync(OUTPUT, 'utf8');
  } catch {
    return null;
  }
  try {
    const parsed = JSON.parse(text) as { generated?: unknown };
    return { text, generated: typeof parsed.generated === 'string' ? parsed.generated : '' };
  } catch {
    return { text, generated: '' };
  }
}

const current = readCurrent();
const upToDate = current !== null && serialize(current.generated) === current.text;

if (check) {
  if (current === null) {
    console.error('XX public/release-highlights.json ontbreekt — draai `npm run gen:release-highlights-json`');
    process.exit(1);
  }
  if (!upToDate) {
    console.error('XX public/release-highlights.json loopt achter op de catalogus — draai `npm run gen:release-highlights-json` en commit het resultaat');
    process.exit(1);
  }
  console.log('OK public/release-highlights.json is gelijk aan de catalogus');
} else if (upToDate) {
  console.log('OK public/release-highlights.json is al gelijk aan de catalogus');
} else {
  writeFileSync(OUTPUT, serialize(new Date().toISOString()));
  console.log(`OK geschreven: public/release-highlights.json (${Object.keys(RELEASE_HIGHLIGHT_CATALOG).length} releases)`);
}
