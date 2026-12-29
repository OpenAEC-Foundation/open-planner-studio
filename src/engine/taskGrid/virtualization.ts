interface VirtualWindowInput {
  totalRows: number;
  rowHeight: number;
  viewportHeight: number;
  scrollTop: number;
  overscan?: number;
  headerRowCount?: number;
  retainedIndex?: number;
}

interface VirtualMountedRow {
  index: number;
  ariaRowIndex: number;
  gapBefore?: number;
}

interface VirtualWindow {
  startIndex: number;
  endIndexExclusive: number;
  topSpacerHeight: number;
  bottomSpacerHeight: number;
  mountedRows: VirtualMountedRow[];
}

export function computeVirtualWindow(input: VirtualWindowInput): VirtualWindow {
  const totalRows = Math.max(0, Math.floor(input.totalRows));
  if (totalRows === 0) {
    return { startIndex: 0, endIndexExclusive: 0, topSpacerHeight: 0, bottomSpacerHeight: 0, mountedRows: [] };
  }
  if (!(input.rowHeight > 0) || !(input.viewportHeight >= 0)) {
    throw new RangeError('rowHeight moet positief zijn en viewportHeight mag niet negatief zijn');
  }
  const overscan = Math.max(0, Math.floor(input.overscan ?? 8));
  const maxScrollTop = Math.max(0, totalRows * input.rowHeight - input.viewportHeight);
  const scrollTop = Math.max(0, Math.min(maxScrollTop, input.scrollTop));
  const firstVisible = Math.min(totalRows - 1, Math.floor(scrollTop / input.rowHeight));
  const lastVisibleExclusive = input.viewportHeight === 0
    ? firstVisible
    : Math.min(totalRows, Math.ceil((scrollTop + input.viewportHeight) / input.rowHeight));
  const startIndex = Math.max(0, firstVisible - overscan);
  let endIndexExclusive = Math.min(totalRows, lastVisibleExclusive + overscan);
  const mountedBudget = Math.ceil(input.viewportHeight / input.rowHeight) + 2 * overscan;
  endIndexExclusive = Math.min(endIndexExclusive, startIndex + mountedBudget);
  const headerRows = Math.max(0, Math.floor(input.headerRowCount ?? 1));
  const mountedRows: VirtualMountedRow[] = [];
  const retained = input.retainedIndex;
  const add = (index: number) => {
    const row: VirtualMountedRow = { index, ariaRowIndex: index + headerRows + 1 };
    const previous = mountedRows[mountedRows.length - 1];
    if (previous && previous.index + 1 < index) row.gapBefore = (index - previous.index - 1) * input.rowHeight;
    mountedRows.push(row);
  };
  if (retained !== undefined && retained >= 0 && retained < startIndex) add(retained);
  for (let index = startIndex; index < endIndexExclusive; index++) add(index);
  if (retained !== undefined && retained >= endIndexExclusive && retained < totalRows) add(retained);
  const first = mountedRows[0]?.index ?? startIndex;
  const last = mountedRows[mountedRows.length - 1]?.index ?? endIndexExclusive - 1;
  return {
    startIndex,
    endIndexExclusive,
    topSpacerHeight: first * input.rowHeight,
    bottomSpacerHeight: (totalRows - last - 1) * input.rowHeight,
    mountedRows,
  };
}

export function minimalScrollTopForRow(
  rowIndex: number,
  currentScrollTop: number,
  viewportHeight: number,
  rowHeight: number,
  totalRows: number,
  bottomInset: number,
): number {
  if (totalRows <= 0 || rowHeight <= 0 || viewportHeight < 0) return 0;
  const inset = Math.max(0, bottomInset);
  const index = Math.max(0, Math.min(totalRows - 1, Math.floor(rowIndex)));
  const maxScrollTop = Math.max(0, totalRows * rowHeight + inset - viewportHeight);
  const current = Math.max(0, Math.min(maxScrollTop, currentScrollTop));
  const visibleHeight = Math.max(0, viewportHeight - inset);
  const rowTop = index * rowHeight;
  const rowBottom = rowTop + rowHeight;
  if (rowTop < current) return rowTop;
  if (rowBottom > current + visibleHeight) return Math.min(maxScrollTop, rowBottom - visibleHeight);
  return current;
}
