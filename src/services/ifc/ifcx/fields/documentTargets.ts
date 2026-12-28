import type { Project } from '@/types/project';
import type { ActivityCodeType, CustomFieldDef } from '@/types/structure';
import type { CustomTaskType } from '@/types/task';
import type { RecordedSourceFormat } from '@/engine/scheduler/recordedDates';
import type { CompanyPool } from '@/types/library';
import type { BaselineSetReadTarget, BaselineSetWriteSource } from './baselineFields';

export interface PlanningStructure {
  activityCodeTypes: ActivityCodeType[];
  customFieldDefs: CustomFieldDef[];
  customTaskTypes: CustomTaskType[];
}

export interface EmbeddedP6Source {
  readonly data: string;
  readonly byteLength: number;
  readonly sha256: string;
  readonly project: string;
}

export type LibraryHead = Omit<CompanyPool, 'calendars' | 'resources'> & { readonly items: readonly { readonly node: string; readonly id: string }[] };

export interface DocumentWriteSource extends BaselineSetWriteSource {
  readonly formatVersion: string;
  readonly project: Project;
  readonly projectPath: string;
  readonly projectCalendarPath: string;
  readonly workplanPath: string;
  readonly timeModel?: string;
  readonly minuteModelPending: boolean;
  readonly importPristine: boolean;
  readonly literalCalendarPaths: readonly string[];
  readonly structure: Readonly<PlanningStructure>;
  readonly recordedSourceFormat?: RecordedSourceFormat;
  readonly p6Source?: EmbeddedP6Source;
  readonly library?: LibraryHead;
}

export interface DocumentReadTarget extends BaselineSetReadTarget {
  readonly project: Project;
  readonly projectPath: string;
  calendarPath: string;
  timeModel?: string;
  minuteModelPending: boolean;
  importPristine: boolean;
  literalCalendarPaths: string[];
  structure: PlanningStructure;
  recordedSourceFormat?: RecordedSourceFormat;
  p6Source: { -readonly [K in keyof EmbeddedP6Source]?: EmbeddedP6Source[K] };
  library?: LibraryHead;
}
