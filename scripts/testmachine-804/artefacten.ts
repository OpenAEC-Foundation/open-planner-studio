import { closeSync, existsSync, lstatSync, openSync, readFileSync, readdirSync, realpathSync, statSync, unlinkSync, writeFileSync } from 'node:fs';
import { dirname, join, relative, resolve, sep } from 'node:path';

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

export type BotsingSoort = 'zelfde-pad' | 'zelfde-bestand' | 'symlink' | 'bestaat' | 'invoer-binnen-map';

export class UitvoerBotsing extends Error {
  constructor(readonly soort: BotsingSoort, readonly pad: string, readonly invoer: string | null) {
    super(`uitvoerpad ${pad} geweigerd (${soort}${invoer ? `, invoer ${invoer}` : ''}): de testmachine schrijft alleen nieuwe bestanden en raakt de invoer nooit`);
    this.name = 'UitvoerBotsing';
  }
}

function echtPad(pad: string): string {
  const absoluut = resolve(pad);
  try {
    return realpathSync(absoluut);
  } catch {
    try {
      return join(realpathSync(dirname(absoluut)), absoluut.slice(dirname(absoluut).length + 1));
    } catch {
      return absoluut;
    }
  }
}

function inode(pad: string): string | null {
  try {
    const st = statSync(pad);
    return `${st.dev}:${st.ino}`;
  } catch {
    return null;
  }
}

function bestaatAlsNaam(pad: string): 'symlink' | 'bestaat' | null {
  try {
    return lstatSync(pad).isSymbolicLink() ? 'symlink' : 'bestaat';
  } catch {
    return null;
  }
}

export function controleerUitvoerpad(pad: string, invoer: readonly string[]): void {
  const doel = resolve(pad);
  for (const bron of invoer) {
    const b = resolve(bron);
    if (b === doel || echtPad(b) === echtPad(doel)) throw new UitvoerBotsing('zelfde-pad', doel, b);
    const eigen = inode(b);
    if (eigen !== null && inode(doel) === eigen) throw new UitvoerBotsing('zelfde-bestand', doel, b);
  }
  const naam = bestaatAlsNaam(doel);
  if (naam) throw new UitvoerBotsing(naam, doel, null);
}

export function controleerUitvoermap(map: string, invoer: readonly string[]): void {
  const doel = echtPad(map);
  for (const bron of invoer) {
    const b = echtPad(bron);
    const r = relative(doel, b);
    if (r === '' || (!r.startsWith(`..${sep}`) && r !== '..' && !r.startsWith(sep))) throw new UitvoerBotsing('invoer-binnen-map', resolve(map), resolve(bron));
  }
}

function isBestaatAl(err: unknown): boolean {
  return (err as { code?: unknown } | null)?.code === 'EEXIST';
}

export function reserveerUitvoer(pad: string, invoer: readonly string[]): number {
  controleerUitvoerpad(pad, invoer);
  try {
    return openSync(resolve(pad), 'wx');
  } catch (err) {
    if (isBestaatAl(err)) throw new UitvoerBotsing('bestaat', resolve(pad), null);
    throw err;
  }
}

export function bewaarFaal(map: string, rapport: (nummer: number, bijlagen: readonly string[]) => string, kopieën: readonly FaalKopie[], invoer: readonly string[], vanaf = hoogsteFaalNummer(map) + 1): number {
  const aanwezig = kopieën.filter(k => existsSync(k.bron));
  const extensies = ['json', ...aanwezig.map(k => k.extensie)];
  for (let nummer = vanaf; ; nummer++) {
    if (readdirSync(map).some(naam => naam.startsWith(`fail-${nummer}.`))) continue;
    const open: { pad: string; fd: number }[] = [];
    try {
      for (const extensie of extensies) {
        const pad = join(map, `fail-${nummer}.${extensie}`);
        open.push({ pad, fd: reserveerUitvoer(pad, invoer) });
      }
    } catch (err) {
      for (const { pad, fd } of open) {
        closeSync(fd);
        unlinkSync(pad);
      }
      if (err instanceof UitvoerBotsing || isBestaatAl(err)) continue;
      throw err;
    }
    try {
      writeFileSync(open[0].fd, rapport(nummer, aanwezig.map(k => `fail-${nummer}.${k.extensie}`)));
      aanwezig.forEach((k, i) => writeFileSync(open[i + 1].fd, readFileSync(k.bron)));
    } finally {
      for (const { fd } of open) closeSync(fd);
    }
    return nummer;
  }
}
