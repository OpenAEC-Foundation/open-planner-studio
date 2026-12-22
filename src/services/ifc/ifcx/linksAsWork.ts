import { linkedElements } from './linkedElements';
import type { IfcxModelReferences } from './modelReferences';
import { uuidOfSourcePath } from './pathUuid';

export function linksAsWork<T>(
  input: T & IfcxModelReferences, tasks: readonly { readonly id: string; readonly name: string }[], globalIdOfTask: (id: string) => string,
): Omit<T, 'elementLinks'> & IfcxModelReferences {
  const { elementLinks, ...withoutLinks } = input;
  if (!elementLinks?.size) return input;
  const viaWork = linkedElements(withoutLinks);
  const work = new Map(input.work);
  const workReferences = new Map(input.workReferences);
  for (const { id, name } of tasks) {
    const known = new Set(viaWork?.get(id)?.map(link => link.target));
    const elements = [...new Set(elementLinks.get(id)?.map(link => link.target))].filter(target => !known.has(target));
    if (!elements.length) continue;
    const seed = `${globalIdOfTask(id)}#work`;
    let path = uuidOfSourcePath(seed);
    for (let n = 2; work.has(path); n++) path = uuidOfSourcePath(`${seed}-${n}`);
    work.set(path, { name, elements });
    workReferences.set(id, [...workReferences.get(id) ?? [], { work: path }]);
  }
  return { ...withoutLinks, work, workReferences };
}
