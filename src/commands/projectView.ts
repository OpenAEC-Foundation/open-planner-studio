import { resolveConventions } from '@/engine/scheduler/conventions/registry';
import { projectIfcSchema, type Project } from '@/types/project';

export function projectView(p: Project) {
  return {
    id: p.id,
    name: p.name,
    description: p.description,
    startDate: p.startDate,
    endDate: p.endDate,
    author: p.author,
    company: p.company,
    ...(p.statusDate ? { statusDate: p.statusDate } : {}),
    ...(p.progressMode ? { progressMode: p.progressMode } : {}),
    ...(p.defaultWorkRule ? { defaultWorkRule: p.defaultWorkRule } : {}),
    ...(p.contact ? { contact: p.contact } : {}),
    ...(p.logo ? { logo: { mime: p.logo.mime, width: p.logo.width, height: p.logo.height } } : {}),
    showContractWeeks: !!p.showContractWeeks,
    ...(p.contractStartDate ? { contractStartDate: p.contractStartDate } : {}),
    defaultTaskDurationUnit: p.defaultTaskDurationUnit ?? 'days',
    ifcSchema: projectIfcSchema(p),
    anchorsFromOpenDocuments: !!p.anchorsFromOpenDocuments,
    schedulingProfile: {
      id: p.schedulingProfile?.id ?? 'ops',
      baseId: p.schedulingProfile?.baseId ?? 'ops',
      name: p.schedulingProfile?.name ?? '',
      overrides: { ...(p.schedulingProfile?.overrides ?? {}) },
      conventions: resolveConventions(p.schedulingProfile),
    },
    schedulingOptions: {
      ...(p.schedulingOptions ?? {}),
      startToStartLagFrom: p.schedulingOptions?.startToStartLagFrom ?? 'earlyStart',
    },
  };
}
