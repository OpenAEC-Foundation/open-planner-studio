import type { AppState } from './appStore';

export function isActivePristine(
  s: Pick<AppState, 'tasks' | 'sequences' | 'resources' | 'filePath' | 'ifcxReferences' | 'siteFileId' | 'isDirty'>,
): boolean {
  return (
    s.tasks.length === 0 &&
    s.sequences.length === 0 &&
    s.resources.length === 0 &&
    s.filePath === null &&
    !s.ifcxReferences &&
    s.siteFileId === null &&
    !s.isDirty
  );
}
