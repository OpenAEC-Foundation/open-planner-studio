import { useMemo } from 'react';
import { useAppStore } from '@/state/appStore';

export function useReportProject() {
  const project = useAppStore((s) => s.project);
  const id = project.companyId;
  const name = useAppStore((s) => (id ? s.pools[id]?.companyName : undefined));
  const style = useAppStore((s) => (id ? s.companies.find((c) => c.id === id)?.style : undefined));
  return useMemo(
    () => (name && style ? { ...project, company: name, contact: style.contact, logo: style.logo } : project),
    [project, name, style],
  );
}
