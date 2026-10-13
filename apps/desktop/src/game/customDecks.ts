/**
 * The workshop's saved decks: a JSON array in this browser's localStorage.
 * Nothing leaves the machine — to take a deck elsewhere, copy its list. A
 * missing, blocked or corrupt store reads as "no decks" instead of throwing.
 */
import type { BuildDeck, BuildEntry } from './deckBuild';

export const CUSTOM_DECKS_KEY = 'mtg-runner.customDecks';

type Store = Pick<Storage, 'getItem' | 'setItem'>;

const defaultStore = (): Store | undefined => {
  try {
    return typeof localStorage === 'undefined' ? undefined : localStorage;
  } catch {
    return undefined;
  }
};

const isEntry = (v: unknown): v is BuildEntry =>
  !!v && typeof v === 'object' && typeof (v as BuildEntry).name === 'string' && typeof (v as BuildEntry).count === 'number';

function isDeck(v: unknown): v is BuildDeck {
  if (!v || typeof v !== 'object') return false;
  const d = v as BuildDeck;
  return (
    typeof d.id === 'string' &&
    typeof d.name === 'string' &&
    Array.isArray(d.commanders) &&
    d.commanders.every(isEntry) &&
    Array.isArray(d.cards) &&
    d.cards.every(isEntry) &&
    !!d.meta &&
    typeof d.meta === 'object'
  );
}

/** Most recently edited first. A deck that doesn't parse is dropped, not the whole store. */
export function loadCustomDecks(store: Store | undefined = defaultStore()): BuildDeck[] {
  try {
    const raw = store?.getItem(CUSTOM_DECKS_KEY);
    if (!raw) return [];
    const parsed: unknown = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    return parsed.filter(isDeck).sort((a, b) => (b.updatedAt ?? 0) - (a.updatedAt ?? 0));
  } catch {
    return [];
  }
}

export function saveCustomDecks(decks: readonly BuildDeck[], store: Store | undefined = defaultStore()): boolean {
  try {
    store?.setItem(CUSTOM_DECKS_KEY, JSON.stringify(decks));
    return !!store;
  } catch {
    // quota or private window — the editor keeps working in memory
    return false;
  }
}

/** Insert or replace by id. */
export function upsertDeck(decks: readonly BuildDeck[], deck: BuildDeck): BuildDeck[] {
  const rest = decks.filter((d) => d.id !== deck.id);
  return [deck, ...rest];
}

/** Card data hydration and edit timestamps do not change the player's decklist. */
export function hasUnsavedDeckChanges(draft: BuildDeck, saved?: BuildDeck): boolean {
  if (!saved) return true;
  const content = (deck: BuildDeck) => JSON.stringify([deck.name, deck.commanders, deck.cards]);
  return content(draft) !== content(saved);
}

export function newDeckId(): string {
  try {
    return crypto.randomUUID();
  } catch {
    return `deck-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`;
  }
}
