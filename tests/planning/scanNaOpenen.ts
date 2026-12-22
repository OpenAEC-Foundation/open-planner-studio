import type { SourceScan } from '@/state/documentSource';
import type { IfcSource } from '@/services/ifc/foreign/ifcSource';

interface OpenedStore {
  getState(): {
    readonly documents: readonly { readonly id: string; readonly sourceScan?: SourceScan }[];
    ifcSourceOf(documentId: string): Promise<IfcSource | null>;
  };
}

export async function settledLikeWaitingOpen(store: OpenedStore): Promise<void> {
  for (let entry = store.getState().documents.find(d => d.sourceScan); entry; entry = store.getState().documents.find(d => d.sourceScan)) {
    const settlement = await entry.sourceScan!.pending.settle();
    if (settlement.kind === 'refused') throw settlement.error;
    await store.getState().ifcSourceOf(entry.id);
  }
}

export async function settledAfterOpen(store: OpenedStore): Promise<void> {
  for (let entry = store.getState().documents.find(d => d.sourceScan); entry; entry = store.getState().documents.find(d => d.sourceScan)) {
    await store.getState().ifcSourceOf(entry.id);
  }
}

export async function until(holds: () => boolean, what: string, limitMs = 15_000): Promise<void> {
  const end = Date.now() + limitMs;
  while (!holds()) {
    if (Date.now() > end) throw new Error(`Niet binnen ${limitMs} ms: ${what}`);
    await new Promise(resolve => setTimeout(resolve, 10));
  }
}
