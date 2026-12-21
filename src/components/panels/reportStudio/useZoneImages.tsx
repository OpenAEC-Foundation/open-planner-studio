import { isFeatureEnabled } from '@/utils/featureFlags';
import { useCompanyWorkspace } from '@/components/companyWorkspace/state';
import { useCallback, useRef, useState } from 'react';
import { useAppStore } from '@/state/appStore';
import { documentContentOf, sameDocumentContent } from '@/state/documentSaveState';
import { importLogoFile, type LogoImportRefusal } from '@/services/houseStyle/logoImport';
import { assignZone, type ReportZones, type ZoneAddress, type ZoneContent } from '@/utils/reportZones';

export type ImageTarget = 'logo' | 'image';
export type ImageFailure = ZoneAddress & { target: ImageTarget; reason: LogoImportRefusal; content: ZoneContent };

export function useZoneImages(zones: ReportZones, change: (next: ReportZones) => void) {
  const input = useRef<HTMLInputElement>(null);
  const [refusal, setRefusal] = useState<ImageFailure | null>(null);
  const [pending, setPending] = useState(false);
  const latest = useRef(zones);
  latest.current = zones;
  const receive = useRef<(file: File) => void>(() => {});

  const pickImage = useCallback((where: ZoneAddress, target: ImageTarget) => {
    const initial = useAppStore.getState();
    const company = initial.project.companyId;
    if (isFeatureEnabled(initial.ui.featureFlags,'companyResources') && target === 'logo' && company && initial.companies.some(c => c.id === company && c.style)) {
      useCompanyWorkspace.setState({company, page:'Bedrijfsgegevens', backTo:'report'});
      initial.setUI({activeRibbonTab:'file', backstageSection:'library'});
      return;
    }
    const ref = documentContentOf(initial, initial.activeDocumentId);
    const previousLogo = initial.project.logo;
    if (!ref || !input.current || pending) return;
    const { band, position } = where;
    const before = latest.current[band][position];
    const fail = (reason: LogoImportRefusal) => setRefusal({ band, position, target, reason, content: before });
    setRefusal(null);
    const importImage = async (file: File) => {
      setPending(true);
      try {
        const result = await importLogoFile(file);
        const state = useAppStore.getState();
        if (!input.current || receive.current !== accept || state.activeDocumentId !== ref.id
          || !sameDocumentContent(state, ref) || latest.current[band][position] !== before) return;
        if ('refusal' in result) {
          fail(result.refusal);
        } else if (target === 'logo') {
          if (previousLogo === state.project.logo) state.setProject({ logo: result.logo });
        } else {
          const size = typeof before !== 'string' && before.kind === 'image' ? before.size : 'medium';
          change(assignZone(latest.current, where, { kind: 'image', image: result.logo, size }));
        }
      } catch {
        if (input.current && receive.current === accept) fail('unreadable');
      } finally {
        if (receive.current === accept) {
          receive.current = () => {};
          if (input.current) setPending(false);
        }
      }
    };
    const accept = (file: File) => { void importImage(file); };
    receive.current = accept;
    input.current.value = '';
    input.current.click();
  }, [change, pending]);

  const picker = (
    <input ref={input} hidden type="file" data-rs-image-input accept="image/png,image/jpeg,image/svg+xml,image/webp,image/gif"
      onChange={event => {
        const file = event.currentTarget.files?.[0];
        if (file) receive.current(file);
      }} />
  );
  return { picker, pickImage, pending, refusal };
}
