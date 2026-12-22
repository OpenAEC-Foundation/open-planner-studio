import type { Project } from '@/types/project';
import { dayOf, diffCalendarDays, getWeekStartFor } from './dateUtils';

export function contractWeekStart(project: Pick<Project, 'showContractWeeks' | 'contractStartDate' | 'startDate'>): string | undefined {
  return project.showContractWeeks ? project.contractStartDate || project.startDate || undefined : undefined;
}

export function contractWeekLabel(week: Date, start: string, weekStartDay: 'monday' | 'sunday'): string {
  const first = getWeekStartFor(new Date(dayOf(start) + 'T00:00:00Z'), weekStartDay);
  const number = Math.floor(diffCalendarDays(first, week) / 7) + 1;
  return number > 0 ? `C${number}` : '';
}
