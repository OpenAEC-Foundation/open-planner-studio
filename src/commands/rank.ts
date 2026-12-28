export interface RankEntry {
  id: string;
  description: string;
  keywords: readonly string[];
}

const SKIP = new Set('a an and are as at be by do for from has have how i in into is it its make my of on or our some something that the their this to we what which with'.split(' '));

const SAME = [
  'add new create insert',
  'remove delete clear erase',
  'change edit update modify set adjust',
  'shift move postpone delay reschedule',
  'link connect relationship dependency',
  'unlink disconnect',
  'copy duplicate clone',
  'show display view see',
  'hide conceal',
  'find search look locate',
  'open load',
  'save store write',
  'print export pdf',
  'import read',
  'undo revert',
  'compare difference deviation deviate',
  'late behind delay overrun',
  'finish done complete end',
  'start begin',
  'progress percent status',
  'split divide interrupt interruption',
  'join merge combine union',
  'rename name title',
  'assign allocate assignment',
  'calculate compute recalculate',
  'check validate verify',
  'picture image screenshot',
  'enlarge zoom scale',
  'order sort arrange',
];

const MEANS = 0.6;
const NAME = 3.0;

function stem(word: string): string {
  const cut = (end: string, replacement: string) =>
    word.endsWith(end) && word.length - end.length >= 3 ? word.slice(0, word.length - end.length) + replacement : null;
  const base = cut('ies', 'y') ?? cut('ing', '') ?? cut('ed', '') ?? cut('es', '') ?? cut('s', '') ?? word;
  return base.length > 3 ? base.replace(/e+$/, '') : base;
}

const isSmall = (c: string) => c >= 'a' && c <= 'z';
const isLarge = (c: string) => c >= 'A' && c <= 'Z';

function words(text: string): string[] {
  let split = '';
  let small = false;
  for (const c of text) {
    if (small && isLarge(c)) split += ' ';
    small = isSmall(c);
    split += isLarge(c) ? c.toLowerCase() : c;
  }
  return split.split(/[^\p{Alphabetic}\p{N}]+/u).filter((w) => w !== '' && !SKIP.has(w)).map(stem);
}

const GROUPS = SAME.map((group) => group.split(' ').map(stem));

export function rank(entries: readonly RankEntry[], search: string): number[] {
  const asked = [...new Set(words(search))];
  if (asked.length === 0 || entries.length === 0) return [];
  const read = entries.map((e) => ({
    name: [...words(e.id), ...e.keywords.flatMap(words)],
    text: words(e.description),
  }));
  const spread = new Map<string, number>();
  for (const { name, text } of read) {
    for (const word of new Set([...name, ...text])) spread.set(word, (spread.get(word) ?? 0) + 1);
  }
  const all = entries.length;
  const usual = Math.max(read.reduce((sum, { text }) => sum + text.length, 0) / all, 1);
  const meant = asked.map((word) => {
    const same = new Set(GROUPS.filter((g) => g.includes(word)).flat().filter((w) => w !== word));
    return [[word, 1] as const, ...[...same].map((w) => [w, MEANS] as const)];
  });
  const count = (list: string[], word: string) => list.filter((w) => w === word).length;
  return read
    .map(({ name, text }, i) => {
      const long = 0.4 + (0.6 * text.length) / usual;
      const score = meant.reduce((sum, options) => sum + options.reduce((best, [word, weight]) => {
        const n = spread.get(word);
        if (n === undefined) return best;
        const times = NAME * count(name, word) + count(text, word) / long;
        const rare = Math.log(1 + (all - n + 0.5) / (n + 0.5));
        return Math.max(best, (weight * rare * times * 2.2) / (times + 1.2));
      }, 0), 0);
      return { i, score };
    })
    .filter(({ score }) => score > 0)
    .sort((a, b) => b.score - a.score)
    .map(({ i }) => i);
}
