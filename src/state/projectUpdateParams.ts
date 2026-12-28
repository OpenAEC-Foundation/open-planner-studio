import type { Project, SchedulingProfile } from '@/types/project';
import type { SchedulingSettingsDraft } from './schedulingProfileDraft';

export function profileParams(profile: SchedulingProfile): Record<string, unknown> {
  return { baseId: profile.baseId, id: profile.id, name: profile.name, overrides: { ...profile.overrides } };
}

export function projectUpdateParams(patch: Partial<Project>, scheduling?: SchedulingSettingsDraft): Record<string, unknown> {
  const { showContractWeeks, contractStartDate, anchorsFromOpenDocuments, contact, logo, ifcSchemaUnconfirmed, ...rest } = patch;
  void ifcSchemaUnconfirmed;
  return {
    ...rest,
    ...('showContractWeeks' in patch ? { showContractWeeks: !!showContractWeeks } : {}),
    ...('contractStartDate' in patch ? { contractStartDate: contractStartDate ?? '' } : {}),
    ...('anchorsFromOpenDocuments' in patch ? { anchorsFromOpenDocuments: !!anchorsFromOpenDocuments } : {}),
    ...('contact' in patch ? { contact: contact ?? null } : {}),
    ...('logo' in patch ? { logo: logo ?? null } : {}),
    ...(scheduling ? {
      schedulingProfile: scheduling.profile ? profileParams(scheduling.profile) : null,
      schedulingOptions: scheduling.options ?? null,
    } : {}),
  };
}
