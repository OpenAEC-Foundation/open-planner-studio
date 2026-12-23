import type { ParseKeys } from 'i18next';

export interface FeatureFlag {
  id: string;
  nameKey: ParseKeys<'common'>;
  descriptionKey?: ParseKeys<'common'>;
  /** Technische markering voor nieuwe IFC-data; beïnvloedt de schakelaar of activering niet. */
  writesNewIfcData: boolean;
  /**
   * De eigen UI-teksten van de functie: `ns:pad` of een voorvoegsel `ns:pad.*`. `nameKey` en
   * `descriptionKey` tellen vanzelf mee. De nachtvertaling slaat ze over tot de flag weg is; de release
   * vertaalt ze wel. Leeg alleen als de functie geen eigen tekst heeft. Getoetst in check-translate-night.ts.
   */
  texts: readonly string[];
}

/** Voeg hier tijdelijke functies toe; de demo maakt de verborgen bediening zichtbaar toetsbaar. */
export const FEATURE_FLAGS: FeatureFlag[] = [
  // Demo-flag: alleen titelbalkdecoratie, zonder nieuwe documentgegevens.
  {
    id: 'demo-topbar-animation',
    nameKey: 'settings.demoTopbarAnimation',
    descriptionKey: 'settings.demoTopbarAnimationHint',
    writesNewIfcData: false,
    texts: [], // alleen naam en uitleg
  },
  {
    id: 'feedback-project-file',
    nameKey: 'settings.feedbackProjectFile',
    descriptionKey: 'settings.feedbackProjectFileHint',
    writesNewIfcData: false,
    texts: ['common:feedback.project.*'],
  },
];

export type FeatureFlagValues = Record<string, boolean>;

/** Onbekende ids blijven uit; elke geregistreerde flag volgt de expliciet bewaarde keuze. */
export function isFeatureEnabled(values: Readonly<FeatureFlagValues>, id: string): boolean {
  return FEATURE_FLAGS.some(flag => flag.id === id)
    && Object.prototype.hasOwnProperty.call(values, id) && values[id] === true;
}

/** Alleen booleans overnemen. Bewaarde ids zonder register-entry zijn inert. */
export function parseFeatureFlagValues(raw: unknown): FeatureFlagValues | undefined {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return undefined;
  return Object.fromEntries(Object.entries(raw).filter(([, value]) => typeof value === 'boolean'));
}
