import type { AppState } from './appStore';

const VARIANT_RE = /^(.*) \(variant (\d+)\)$/;

function variantBaseName(name: string): string {
  const m = VARIANT_RE.exec(name);
  return m ? m[1] : name;
}

function nextVariantName(sourceName: string, openNames: readonly string[]): string {
  const base = variantBaseName(sourceName);
  const used = new Set<number>();
  for (const nm of openNames) {
    const m = VARIANT_RE.exec(nm);
    if (m && m[1] === base) used.add(parseInt(m[2], 10));
  }
  let n = 2;
  while (used.has(n)) n++;
  return `${base} (variant ${n})`;
}

export function openProjectNames(s: Pick<AppState, 'documents' | 'activeDocumentId' | 'project'>, except?: string): string[] {
  return s.documents.filter(d => d.id !== except)
    .map((d) => (d.id === s.activeDocumentId ? s.project.name : d.payload!.project.name));
}

export function copyTitle(sourceName: string, openNames: readonly string[]): string {
  return sourceName ? nextVariantName(sourceName, openNames) : '';
}
