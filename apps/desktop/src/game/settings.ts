/**
 * Client-only presentation and alert preferences (SettingsPanel.tsx). Same shape
 * as useTable.ts's yieldPolicy persistence: a JSON object in localStorage,
 * read once and written on change. Purely cosmetic — the engine and the
 * network never see any of this, except `nickname`, which the waiting room
 * sends with the seat claim (polimento §4.2).
 */

export type AnimationSpeed = 0.5 | 1 | 2 | 4;
export type EffectIntensity = 'full' | 'reduced' | 'off';
export type Playmat = 'padrao' | 'verde-floresta' | 'azul-gelo' | 'roxo-arcano' | 'carvao';
/** The whole-table vista: opponents in strips over your board, or the classic grid of equal seats. */
export type TableLayout = 'faixas' | 'classica';
/** How the battlefields show permanents: the compact table (strips fold artifacts, enchantments and lands into chips; cards shrink to fit) or every permanent always in view, one size for all. */
export type PermanentsDisplay = 'reduzido' | 'visiveis';
/** Size of the cards: your field in the compact table, every permanent when they are always in view. */
export type CardSize = 'p' | 'm' | 'g';
/** Your lands above or below your other permanents, on your field only. */
export type LandsPosition = 'abaixo' | 'acima';
/** Height of your hand under the strips. */
export type HandHeight = 'compacta' | 'normal' | 'grande';

export interface Settings {
  language: 'pt-BR' | 'en';
  /** how you show at an online table ("Jean"); empty uses the login name, then the deck's name */
  nickname: string;
  animationSpeed: AnimationSpeed;
  effectIntensity: EffectIntensity;
  showCardNameOverlay: boolean;
  playmat: Playmat;
  tableLayout: TableLayout;
  followActivePlayer: boolean;
  cardSize: CardSize;
  permanentsDisplay: PermanentsDisplay;
  landsPosition: LandsPosition;
  handHeight: HandHeight;
  turnAlertSound: boolean;
  turnAlertNotification: boolean;
  turnAlertVolume: number;
  turnAlertBackgroundOnly: boolean;
  turnAlertTitle: boolean;
  /** learner mode: turn tips by the phase strip and the turn tutorial (RulesHint.tsx); off for veterans */
  rulesAssistant: boolean;
}

export const DEFAULT_SETTINGS: Settings = {
  language: 'pt-BR',
  nickname: '',
  animationSpeed: 1,
  effectIntensity: 'full',
  showCardNameOverlay: false,
  playmat: 'padrao',
  tableLayout: 'faixas',
  followActivePlayer: false,
  cardSize: 'm',
  permanentsDisplay: 'visiveis',
  landsPosition: 'abaixo',
  handHeight: 'normal',
  turnAlertSound: true,
  turnAlertNotification: false,
  turnAlertVolume: 50,
  turnAlertBackgroundOnly: true,
  turnAlertTitle: true,
  rulesAssistant: false,
};

const SETTINGS_KEY = 'mtg-runner:settings';

/** The room keeps at most this many characters (apps/edge/src/lobby.ts `NICKNAME_MAX`). */
export const NICKNAME_MAX = 24;

/** A nickname as typed, tidied the way the room will keep it: one space between words, no longer than NICKNAME_MAX. */
export function cleanNickname(raw: string): string {
  return [...raw.replace(/[\p{Cc}\p{Cf}]/gu, '').replace(/\s+/g, ' ').trim()].slice(0, NICKNAME_MAX).join('').trim();
}

const ANIMATION_SPEEDS: AnimationSpeed[] = [0.5, 1, 2, 4];
const EFFECT_INTENSITIES: EffectIntensity[] = ['full', 'reduced', 'off'];
const PLAYMATS: Playmat[] = ['padrao', 'verde-floresta', 'azul-gelo', 'roxo-arcano', 'carvao'];
const TABLE_LAYOUTS: TableLayout[] = ['faixas', 'classica'];
const PERMANENTS_DISPLAYS: PermanentsDisplay[] = ['reduzido', 'visiveis'];
export const CARD_SIZES: CardSize[] = ['p', 'm', 'g'];
const LANDS_POSITIONS: LandsPosition[] = ['abaixo', 'acima'];
const HAND_HEIGHTS: HandHeight[] = ['compacta', 'normal', 'grande'];

/** = / − step the card size one notch, stopping at the ends. */
export function stepCardSize(size: CardSize, step: 1 | -1): CardSize {
  const i = CARD_SIZES.indexOf(size) + step;
  return CARD_SIZES[Math.max(0, Math.min(CARD_SIZES.length - 1, i))]!;
}

export function loadSettings(): Settings {
  try {
    const raw = localStorage.getItem(SETTINGS_KEY);
    if (!raw) return DEFAULT_SETTINGS;
    const parsed = JSON.parse(raw) as Partial<Settings>;
    return {
      language: parsed.language === 'en' ? 'en' : 'pt-BR',
      nickname: typeof parsed.nickname === 'string' ? cleanNickname(parsed.nickname) : DEFAULT_SETTINGS.nickname,
      animationSpeed: ANIMATION_SPEEDS.includes(parsed.animationSpeed as AnimationSpeed)
        ? (parsed.animationSpeed as AnimationSpeed)
        : DEFAULT_SETTINGS.animationSpeed,
      effectIntensity: EFFECT_INTENSITIES.includes(parsed.effectIntensity as EffectIntensity)
        ? (parsed.effectIntensity as EffectIntensity)
        : DEFAULT_SETTINGS.effectIntensity,
      showCardNameOverlay: typeof parsed.showCardNameOverlay === 'boolean' ? parsed.showCardNameOverlay : DEFAULT_SETTINGS.showCardNameOverlay,
      playmat: PLAYMATS.includes(parsed.playmat as Playmat) ? (parsed.playmat as Playmat) : DEFAULT_SETTINGS.playmat,
      tableLayout: TABLE_LAYOUTS.includes(parsed.tableLayout as TableLayout) ? (parsed.tableLayout as TableLayout) : DEFAULT_SETTINGS.tableLayout,
      followActivePlayer: typeof parsed.followActivePlayer === 'boolean' ? parsed.followActivePlayer : DEFAULT_SETTINGS.followActivePlayer,
      cardSize: CARD_SIZES.includes(parsed.cardSize as CardSize) ? (parsed.cardSize as CardSize) : DEFAULT_SETTINGS.cardSize,
      permanentsDisplay: PERMANENTS_DISPLAYS.includes(parsed.permanentsDisplay as PermanentsDisplay)
        ? (parsed.permanentsDisplay as PermanentsDisplay) : DEFAULT_SETTINGS.permanentsDisplay,
      landsPosition: LANDS_POSITIONS.includes(parsed.landsPosition as LandsPosition) ? (parsed.landsPosition as LandsPosition) : DEFAULT_SETTINGS.landsPosition,
      handHeight: HAND_HEIGHTS.includes(parsed.handHeight as HandHeight) ? (parsed.handHeight as HandHeight) : DEFAULT_SETTINGS.handHeight,
      turnAlertSound: typeof parsed.turnAlertSound === 'boolean' ? parsed.turnAlertSound : DEFAULT_SETTINGS.turnAlertSound,
      turnAlertNotification: typeof parsed.turnAlertNotification === 'boolean' ? parsed.turnAlertNotification : DEFAULT_SETTINGS.turnAlertNotification,
      turnAlertVolume: typeof parsed.turnAlertVolume === 'number' && Number.isFinite(parsed.turnAlertVolume)
        ? Math.max(0, Math.min(100, parsed.turnAlertVolume)) : DEFAULT_SETTINGS.turnAlertVolume,
      turnAlertBackgroundOnly: typeof parsed.turnAlertBackgroundOnly === 'boolean' ? parsed.turnAlertBackgroundOnly : DEFAULT_SETTINGS.turnAlertBackgroundOnly,
      turnAlertTitle: typeof parsed.turnAlertTitle === 'boolean' ? parsed.turnAlertTitle : DEFAULT_SETTINGS.turnAlertTitle,
      rulesAssistant: typeof parsed.rulesAssistant === 'boolean' ? parsed.rulesAssistant : DEFAULT_SETTINGS.rulesAssistant,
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
