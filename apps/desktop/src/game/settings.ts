/**
 * Client-only presentation and alert preferences (SettingsPanel.tsx). Same shape
 * as useTable.ts's yieldPolicy persistence: a JSON object in localStorage,
 * read once and written on change. Purely cosmetic — the engine and the
 * network never see any of this.
 */

export type AnimationSpeed = 0.5 | 1 | 2 | 4;
export type EffectIntensity = 'full' | 'reduced' | 'off';
export type Playmat = 'padrao' | 'verde-floresta' | 'azul-gelo' | 'roxo-arcano' | 'carvao';
/** Multiplayer table layout. The legacy name preserves saved preferences. */
export type ThreeSeatLayout = 'colunas' | 'triptych';

export interface Settings {
  language: 'pt-BR' | 'en';
  animationSpeed: AnimationSpeed;
  effectIntensity: EffectIntensity;
  showCardNameOverlay: boolean;
  playmat: Playmat;
  threeSeatLayout: ThreeSeatLayout;
  turnAlertSound: boolean;
  turnAlertNotification: boolean;
  turnAlertVolume: number;
  turnAlertBackgroundOnly: boolean;
  turnAlertTitle: boolean;
}

export const DEFAULT_SETTINGS: Settings = {
  language: 'pt-BR',
  animationSpeed: 1,
  effectIntensity: 'full',
  showCardNameOverlay: false,
  playmat: 'padrao',
  threeSeatLayout: 'colunas',
  turnAlertSound: true,
  turnAlertNotification: false,
  turnAlertVolume: 50,
  turnAlertBackgroundOnly: true,
  turnAlertTitle: true,
};

const SETTINGS_KEY = 'mtg-runner:settings';

const ANIMATION_SPEEDS: AnimationSpeed[] = [0.5, 1, 2, 4];
const EFFECT_INTENSITIES: EffectIntensity[] = ['full', 'reduced', 'off'];
const PLAYMATS: Playmat[] = ['padrao', 'verde-floresta', 'azul-gelo', 'roxo-arcano', 'carvao'];
const THREE_SEAT_LAYOUTS: ThreeSeatLayout[] = ['colunas', 'triptych'];

export function loadSettings(): Settings {
  try {
    const raw = localStorage.getItem(SETTINGS_KEY);
    if (!raw) return DEFAULT_SETTINGS;
    const parsed = JSON.parse(raw) as Partial<Settings>;
    return {
      language: parsed.language === 'en' ? 'en' : 'pt-BR',
      animationSpeed: ANIMATION_SPEEDS.includes(parsed.animationSpeed as AnimationSpeed)
        ? (parsed.animationSpeed as AnimationSpeed)
        : DEFAULT_SETTINGS.animationSpeed,
      effectIntensity: EFFECT_INTENSITIES.includes(parsed.effectIntensity as EffectIntensity)
        ? (parsed.effectIntensity as EffectIntensity)
        : DEFAULT_SETTINGS.effectIntensity,
      showCardNameOverlay: typeof parsed.showCardNameOverlay === 'boolean' ? parsed.showCardNameOverlay : DEFAULT_SETTINGS.showCardNameOverlay,
      playmat: PLAYMATS.includes(parsed.playmat as Playmat) ? (parsed.playmat as Playmat) : DEFAULT_SETTINGS.playmat,
      threeSeatLayout: THREE_SEAT_LAYOUTS.includes(parsed.threeSeatLayout as ThreeSeatLayout)
        ? (parsed.threeSeatLayout as ThreeSeatLayout)
        : DEFAULT_SETTINGS.threeSeatLayout,
      turnAlertSound: typeof parsed.turnAlertSound === 'boolean' ? parsed.turnAlertSound : DEFAULT_SETTINGS.turnAlertSound,
      turnAlertNotification: typeof parsed.turnAlertNotification === 'boolean' ? parsed.turnAlertNotification : DEFAULT_SETTINGS.turnAlertNotification,
      turnAlertVolume: typeof parsed.turnAlertVolume === 'number' && Number.isFinite(parsed.turnAlertVolume)
        ? Math.max(0, Math.min(100, parsed.turnAlertVolume)) : DEFAULT_SETTINGS.turnAlertVolume,
      turnAlertBackgroundOnly: typeof parsed.turnAlertBackgroundOnly === 'boolean' ? parsed.turnAlertBackgroundOnly : DEFAULT_SETTINGS.turnAlertBackgroundOnly,
      turnAlertTitle: typeof parsed.turnAlertTitle === 'boolean' ? parsed.turnAlertTitle : DEFAULT_SETTINGS.turnAlertTitle,
    };
  } catch {
    return DEFAULT_SETTINGS;
  }
}

export function saveSettings(settings: Settings): void {
  try {
    localStorage.setItem(SETTINGS_KEY, JSON.stringify(settings));
  } catch {
    // private window / storage disabled — the settings just won't survive a reload
  }
}

/**
 * Small shared store so SettingsPanel's toggles reach every reader
 * (PhaseBar, CardBox, SeatPanel...) without a context provider — same
 * subscribe/snapshot shape as artRegistry.ts's `subscribeArt`/`artVersion`.
 */
let current: Settings = loadSettings();
const listeners = new Set<() => void>();

export function subscribeSettings(listener: () => void): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

export function getSettings(): Settings {
  return current;
}

export function updateSettings(patch: Partial<Settings>): void {
  current = { ...current, ...patch };
  saveSettings(current);
  for (const l of listeners) l();
}
