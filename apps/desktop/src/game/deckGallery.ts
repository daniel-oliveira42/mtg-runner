import { tr } from '../i18n';
/**
 * What the front door (deck gallery, deck viewer, waiting-room plinths) reads
 * out of a deck bundle. Pure: everything comes from the bundle JSON, nothing
 * from the engine or the network.
 */
import { isScripted, type CardDefinition, type Color, type OracleId, type PrintId } from '@mtg-runner/engine';
import { resolveArtSrc, type DeckBundle } from './deck';
import { BUNDLES } from './setup';

const WUBRG: Color[] = ['W', 'U', 'B', 'R', 'G'];

/**
 * Scryfall's `normal` image is the whole card; `art_crop` is just the
 * illustration, which is what a hero banner wants. Same CDN path otherwise.
 */
export function artCrop(url: string | undefined): string | undefined {
  if (!url) return undefined;
  return /^https:\/\/cards\.scryfall\.io\/normal\//.test(url) ? url.replace('/normal/', '/art_crop/') : url;
}

export interface DeckCard {
  name: string;
  commanderNames: string[];
  /** the first commander's illustration (`art_crop`), for banners and backdrops */
  heroArt?: string;
  /** the first commander's full card image */
  commanderCard?: string;
  colorIdentity: Color[];
  stats: DeckBundle['stats'];
}

function defsById(bundle: DeckBundle): Map<OracleId, CardDefinition> {
  return new Map(bundle.defs.map((d) => [d.oracleId, d]));
}

export function deckCard(bundle: DeckBundle): DeckCard {
  const defs = defsById(bundle);
  const commanders = (bundle.list.commanders ?? []).map((id) => defs.get(id)).filter((d): d is CardDefinition => !!d);
  const identity = new Set(commanders.flatMap((d) => d.colorIdentity));
  const first = bundle.list.commanders?.[0];
  const card = first ? resolveArtSrc(bundle.art[first]) : undefined;
  return {
    name: bundle.name,
    commanderNames: commanders.map((d) => d.name),
    heroArt: artCrop(card),
    commanderCard: card,
    colorIdentity: WUBRG.filter((c) => identity.has(c)),
    stats: bundle.stats,
  };
}

/** A catalog entry or lobby label → the local bundle with that name (the catalog is the same JSON on both sides). */
export function bundleByName(name: string | undefined, pool: readonly DeckBundle[] = BUNDLES): DeckBundle | undefined {
  if (!name) return undefined;
  return pool.find((b) => b.name === name);
}

export type SectionKey =
  | 'commander'
  | 'creature'
  | 'planeswalker'
  | 'instant'
  | 'sorcery'
  | 'artifact'
  | 'enchantment'
  | 'land'
  | 'other';

export const SECTION_LABEL: Record<SectionKey, string> = {
  get commander() { return tr("Comandante"); },
  get creature() { return tr("Criaturas"); },
  planeswalker: 'Planeswalkers',
  get instant() { return tr("Instantâneas"); },
  get sorcery() { return tr("Feitiços"); },
  get artifact() { return tr("Artefatos"); },
  get enchantment() { return tr("Encantamentos"); },
  get land() { return tr("Terrenos"); },
  get other() { return tr("Outros"); },
};

const SECTION_ORDER: SectionKey[] = ['commander', 'creature', 'planeswalker', 'instant', 'sorcery', 'artifact', 'enchantment', 'land', 'other'];

/** A card's group in the viewer — the first match wins, so an artifact creature is a creature and an artifact land a land. */
export function primarySection(def: CardDefinition): Exclude<SectionKey, 'commander'> {
  const types = def.faces[0]?.types ?? [];
  if (types.includes('Land')) return 'land';
  if (types.includes('Creature')) return 'creature';
  if (types.includes('Planeswalker')) return 'planeswalker';
  if (types.includes('Instant')) return 'instant';
  if (types.includes('Sorcery')) return 'sorcery';
  if (types.includes('Artifact')) return 'artifact';
  if (types.includes('Enchantment')) return 'enchantment';
  return 'other';
}

export interface DeckEntry {
  def: CardDefinition;
  count: number;
  printId?: PrintId;
  /** no script: the table plays it by hand (papelão, ADR-021) */
  manual: boolean;
}

export interface DeckSection {
  key: SectionKey;
  label: string;
  count: number;
  entries: DeckEntry[];
}

/** The mana value printed on a cost string: generic digits plus one per coloured/hybrid symbol; X counts as zero. */
export function manaValue(cost: string | undefined): number {
  if (!cost) return 0;
  let total = 0;
  for (const [, sym] of cost.matchAll(/\{([^}]+)\}/g)) {
    if (/^\d+$/.test(sym!)) total += Number(sym);
    else if (sym === 'X' || sym === 'Y' || sym === 'Z') continue;
    else total += 1;
  }
  return total;
}

const byCostThenName = (a: DeckEntry, b: DeckEntry) =>
  manaValue(a.def.faces[0]?.manaCost) - manaValue(b.def.faces[0]?.manaCost) || a.def.name.localeCompare(b.def.name);

export function deckSections(bundle: DeckBundle): DeckSection[] {
  const defs = defsById(bundle);
  const groups = new Map<SectionKey, DeckEntry[]>();
  const push = (key: SectionKey, entry: DeckEntry) => groups.set(key, [...(groups.get(key) ?? []), entry]);
  for (const id of bundle.list.commanders ?? []) {
    const def = defs.get(id);
    if (def) push('commander', { def, count: 1, manual: !isScripted(def) });
  }
  for (const card of bundle.list.cards) {
    const def = defs.get(card.oracleId);
    if (!def) continue;
    const section = primarySection(def);
    push(section, { def, count: card.count, printId: card.printId, manual: section !== 'land' && !isScripted(def) });
  }
  return SECTION_ORDER.flatMap((key) => {
    const entries = groups.get(key);
    if (!entries) return [];
    entries.sort(byCostThenName);
    return [{ key, get label() { return SECTION_LABEL[key]; }, count: entries.reduce((n, e) => n + e.count, 0), entries }];
  });
}

/** Nonland cards by mana value: index 0..6, and index 7 for "7 or more". Commanders are not in the 99. */
export function manaCurve(bundle: DeckBundle): number[] {
  const defs = defsById(bundle);
  const curve = Array.from({ length: 8 }, () => 0);
  for (const card of bundle.list.cards) {
    const def = defs.get(card.oracleId);
    if (!def || primarySection(def) === 'land') continue;
    curve[Math.min(7, manaValue(def.faces[0]?.manaCost))]! += card.count;
  }
  return curve;
}
