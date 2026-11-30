import { closeSync, existsSync, openSync, readFileSync, readdirSync, unlinkSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

const FAALBESTAND = /^fail-(\d+)\./;

export function hoogsteFaalNummer(map: string): number {
  let hoogste = 0;
  for (const naam of readdirSync(map)) {
    const m = FAALBESTAND.exec(naam);
    if (m) hoogste = Math.max(hoogste, Number(m[1]));
  }
  return hoogste;
}

export interface FaalKopie {
  readonly bron: string;
  readonly extensie: string;
}

function isBestaatAl(err: unknown): boolean {
  return (err as { code?: unknown } | null)?.code === 'EEXIST';
}

export function bewaarFaal(map: string, rapport: (nummer: number) => string, kopieën: readonly FaalKopie[], vanaf = hoogsteFaalNummer(map) + 1): number {
  const aanwezig = kopieën.filter(k => existsSync(k.bron));
  const extensies = ['json', ...aanwezig.map(k => k.extensie)];
  for (let nummer = vanaf; ; nummer++) {
    if (readdirSync(map).some(naam => naam.startsWith(`fail-${nummer}.`))) continue;
    const open: { pad: string; fd: number }[] = [];
    try {
      for (const extensie of extensies) {
        const pad = join(map, `fail-${nummer}.${extensie}`);
        open.push({ pad, fd: openSync(pad, 'wx') });
      }
    } catch (err) {
      for (const { pad, fd } of open) {
        closeSync(fd);
        unlinkSync(pad);
      }
      if (isBestaatAl(err)) continue;
      throw err;
    }
    try {
      writeFileSync(open[0].fd, rapport(nummer));
      aanwezig.forEach((k, i) => writeFileSync(open[i + 1].fd, readFileSync(k.bron)));
    } finally {
      for (const { fd } of open) closeSync(fd);
    }
    return nummer;
  }
}
