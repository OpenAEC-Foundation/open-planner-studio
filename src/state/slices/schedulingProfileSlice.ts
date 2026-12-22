import type { AppSliceFactory } from './types';
import { PROJECT_INFO_HELP_ARTICLE_ID } from '@/state/helpArticles';
import type { Project } from '@/types/project';
import { splitIfcSchemaPatch } from '@/state/ifcSchemaChoice';
import { countShiftedTasks, type RecordedTime } from '@/engine/scheduler/recordedDates';
import { solveInputFor } from '@/engine/scheduler/solveInput';
import { planHasProgress, provisionalStart, setProvisionalTaskStarts } from '@/state/finishAdvice';
import { applyProjectPatch } from '@/state/projectPatch';
import { applySchedulingProfileToProject } from '@/state/schedulingProfileDraft';
import { isLeafTask } from '@/utils/taskHierarchy';
import {
  hasValidProfileName, normalizeOptions, normalizeProfile, sameSettings, type SchedulingSettingsDraft,
} from '@/state/schedulingProfileDraft';
import { recordById } from '@/utils/collections';

type SchedulingSettings = SchedulingSettingsDraft;
type ApplyResult = { changed: boolean; shifted: number | null };

export interface SchedulingProfileSlice {
  applySchedulingSettings: (next: SchedulingSettings) => ApplyResult;
  applyProjectInfo: (metadata: Partial<Project>, scheduling: SchedulingSettings | undefined) => ApplyResult;
}

export const createSchedulingProfileSlice: AppSliceFactory<SchedulingProfileSlice> = (runtime) => (set, get) => ({
  applySchedulingSettings: (next) => get().applyProjectInfo({}, next),

  applyProjectInfo: (patch, next) => {
    if (next && !hasValidProfileName(next.profile)) return { changed: false, shifted: null };
    const { schema, rest: metadata } = splitIfcSchemaPatch(patch, get().project);
    const schemaChanged = schema ? get().setIfcSchema(schema) : false;
    const before = get();
    const hasMetadata = Object.keys(metadata).length > 0;
    const profileChanges = !!next
      && !sameSettings({ profile: before.project.schedulingProfile, options: before.project.schedulingOptions }, next);
    const initial = metadata.startDate && provisionalStart(before);
    const seed = initial && !planHasProgress(before.tasks) ? initial : undefined;
    if (!profileChanges && !seed) {
      if (!hasMetadata) return { changed: schemaChanged, shifted: null };
      get().setProject(metadata);
      return { changed: true, shifted: null };
    }

    const times: Record<string, RecordedTime> = recordById();
    for (const task of before.tasks) {
      if (isLeafTask(task) && task.time.earlyStart && task.time.earlyFinish) {
        times[task.id] = { start: task.time.earlyStart, finish: task.time.earlyFinish };
      }
    }
    let clampedAnchors = 0;
    runtime.mutate(set, (s) => {
      if (hasMetadata) clampedAnchors = applyProjectPatch(s, metadata).clampedAnchors;
      if (profileChanges) applySchedulingProfileToProject(s, normalizeProfile(next.profile), normalizeOptions(next.options));
      if (seed && metadata.startDate) {
        setProvisionalTaskStarts(solveInputFor(s.project, s.tasks, s.sequences, s.calendar, s.calendars), seed, metadata.startDate);
      }
    }, { label: hasMetadata ? 'Projectinfo' : 'Rekenprofiel', stale: true });
    get().runCPM({ withinEvent: true });
    if (seed) get().requestFitToProject('automatic');
    const after = get();
    if (clampedAnchors > 0) {
      after.notify({
        severity: 'info',
        messageKey: 'notifications.projectStartAnchorsClamped',
        params: { count: clampedAnchors },
        dedupeKey: 'project-start-anchors-clamped',
        helpArticleId: PROJECT_INFO_HELP_ARTICLE_ID,
      });
    }
    if (after.cpmResult?.error) return { changed: true, shifted: null };
    const shifted = countShiftedTasks(after.tasks, times);
    if (profileChanges && shifted > 0) {
      after.notify({
        severity: 'info',
        messageKey: 'notifications.schedulingProfileShifted',
        params: { count: shifted },
        dedupeKey: `scheduling-profile-shifted:${after.activeDocumentId}`,
      });
    }
    return { changed: true, shifted };
  },
});
