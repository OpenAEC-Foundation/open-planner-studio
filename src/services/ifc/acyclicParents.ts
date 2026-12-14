type ParentId = string | null;

export function resolveAcyclicParents(
  tasks: ReadonlyMap<string, { parentId: ParentId }>,
  alternatives?: ReadonlyMap<string, readonly ParentId[]>,
  preferred?: ReadonlyMap<string, string>,
  keepPreferred?: ReadonlySet<string>,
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

  const preferredChildren = new Map<ParentId, string[]>();
  const alternateChildren = new Map<ParentId, string[]>();
  const rooted: ParentId[] = [null];
  let remaining = 0;
  const isRooted = (id: ParentId) => id === null || reachesRoot.get(id) === true;
  const waitFor = (waiting: Map<ParentId, string[]>, parent: ParentId, child: string) => {
    const children = waiting.get(parent);
    if (children) children.push(child);
    else waiting.set(parent, [child]);
  };
  for (const id of tasks.keys()) {
    if (isRooted(id)) {
      rooted.push(id);
      continue;
    }
    remaining++;
    const preferredParent = firstParent(id);
    waitFor(preferredChildren, preferredParent, id);
    for (const parent of alternatives.get(id) ?? []) if (parent !== preferredParent) waitFor(alternateChildren, parent, id);
  }

  const accept = (child: string, parent: ParentId) => {
    if (parent !== firstParent(child)) changed.set(child, parent);
    reachesRoot.set(child, true);
    rooted.push(child);
    remaining--;
  };
  let nextPreferred = rooted.length;
  const moveAway = (mayMove: (child: string) => boolean) => {
    for (let i = 0; i < rooted.length; i++) {
      for (const child of alternateChildren.get(rooted[i]) ?? []) {
        if (isRooted(child) || !mayMove(child)) continue;
        const parent = alternatives.get(child)?.find(isRooted);
        if (parent === undefined) continue;
        accept(child, parent);
        while (nextPreferred < rooted.length) {
          const preferredParent = rooted[nextPreferred++];
          for (const next of preferredChildren.get(preferredParent) ?? []) if (!isRooted(next)) accept(next, preferredParent);
        }
      }
    }
  };
  if (keepPreferred?.size) moveAway(child => !keepPreferred.has(child));
  if (remaining > 0) moveAway(() => true);
  return remaining === 0 ? changed : undefined;
}
