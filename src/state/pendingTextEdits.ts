interface PendingTextEditEntry {
  commit?: () => boolean | void;
  release?: () => void;
}

export interface PendingTextEdits {
  register: (entry: PendingTextEditEntry) => () => void;
  finish: () => boolean;
}

export function createPendingTextEdits(): PendingTextEdits {
  const entries = new Set<PendingTextEditEntry>();
  return {
    register: (entry) => {
      entries.add(entry);
      return () => { entries.delete(entry); };
    },
    finish: () => {
      const all = [...entries];
      for (const e of all) if (e.commit?.() === false) return false;
      for (const e of all) e.release?.();
      return true;
    },
  };
}

export const mountedPendingTextEdits = createPendingTextEdits();
