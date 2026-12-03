type ParentId = string | null;

export function resolveAcyclicParents(
  tasks: ReadonlyMap<string, { parentId: ParentId }>,
  alternatives?: ReadonlyMap<string, readonly ParentId[]>,
  preferred?: ReadonlyMap<string, string>,
): ReadonlyMap<string, ParentId> | undefined {
  const firstParent = (id: string) => preferred?.get(id) ?? tasks.get(id)?.parentId ?? null;
  const reachesRoot = new Map<string, boolean>();
  const path: string[] = [];
  let cyclic = false;
  for (const id of tasks.keys()) {
    let node: ParentId = id;
    while (node !== null && !reachesRoot.has(node)) {
      reachesRoot.set(node, false);
      path.push(node);
      node = firstParent(node);
    }
    if (node === null || reachesRoot.get(node)) {
      for (const member of path) reachesRoot.set(member, true);
    } else cyclic = true;
    path.length = 0;
  }

  const changed = new Map<string, ParentId>();
  if (!cyclic) return changed;
  if (!alternatives?.size) return undefined;

  const waiting = new Map<ParentId, string[]>();
  const rooted: ParentId[] = [null];
  let remaining = 0;
  const choices = (id: string) => [firstParent(id), ...(alternatives.get(id) ?? [])];
  const isRooted = (id: ParentId) => id === null || reachesRoot.get(id) === true;
  for (const id of tasks.keys()) {
    if (isRooted(id)) {
      rooted.push(id);
      continue;
    }
    remaining++;
    for (const parent of choices(id)) {
      const children = waiting.get(parent);
      if (children) children.push(id);
      else waiting.set(parent, [id]);
    }
  }
  for (let i = 0; i < rooted.length; i++) {
    for (const child of waiting.get(rooted[i]) ?? []) {
      if (isRooted(child)) continue;
      const parent = choices(child).find(isRooted);
      if (parent === undefined) continue;
      if (parent !== firstParent(child)) changed.set(child, parent);
      reachesRoot.set(child, true);
      rooted.push(child);
      remaining--;
    }
  }
  return remaining === 0 ? changed : undefined;
}
