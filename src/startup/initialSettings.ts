import { useAppStore } from '@/state/appStore';
import { loadAllSettings } from '@/utils/settingsRegistry';

export async function loadSettingsBeforeFirstRender(): Promise<void> {
  try {
    const settings = await loadAllSettings();
    const state = useAppStore.getState();
    state.setUI(settings);
    if (settings.autoSaveByDefault) state.setAutoSaveToFile(true);
  } catch (error) {
    console.error('Instellingen laden mislukt; de app draait op de standaardwaarden:', error);
  }
}
