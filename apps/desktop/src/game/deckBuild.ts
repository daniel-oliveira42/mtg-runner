import { tr } from '../i18n';
/**
 * The deck workshop's model (Oficina). A deck being built is a decklist by
 * NAME plus whatever Scryfall told us about each card — not a `DeckBundle`:
 * the bundle needs `CardDefinition`s, and those only exist where the card
 * database is (D1 on the edge). The list reaches the table as decklist text,
 * resolved by the same edge path a pasted decklist takes.
 *
 * Pure: no React, no network, no storage. Commander rules are reported as
 * warnings and never enforced — the table runs on the honor system.
 */
import type { Color } from '@mtg-runner/engine';
import { parseDecklist, type PrintHint } from '@mtg-runner/cards/decklist';
import { resolveArtSrc, type DeckBundle } from './deck';
import { artCrop, manaValue, SECTION_LABEL, type DeckCard, type SectionKey } from './deckGallery';

/** What the workshop knows about a card, cached from Scryfall (or from a catalog bundle). */
export interface CardMeta {
  name: string;
  /** front face cost, e.g. "{1}{W}{U}"; absent for lands */
  manaCost?: string;
  cmc: number;
  /** front face type line */
  typeLine: string;
  colorIdentity: Color[];
  oracleText?: string;
  /** full card image */
  image?: string;
  /** the printing `image` shows, when Scryfall said which */
  print?: PrintHint;
}

export interface BuildEntry {
  name: string;
  count: number;
  /** the printing a pasted list named — kept so the resolver can dress the card in it */
  print?: PrintHint;
}

export interface BuildDeck {
  id: string;
  name: string;
  commanders: BuildEntry[];
  cards: BuildEntry[];
  /** lowercased card name → meta */
  meta: Record<string, CardMeta>;
  updatedAt: number;
}

export const COMMANDER_DECK_SIZE = 100;
export const MAX_COMMANDERS = 2;
/** names a deck has before anyone named it — the first commander takes their place */
export const PLACEHOLDER_NAMES = ['Deck novo', 'Lista colada', 'New deck', 'Pasted list'];
const WUBRG: Color[] = ['W', 'U', 'B', 'R', 'G'];

export const keyOf = (name: string): string => name.trim().toLowerCase();

export function emptyDeck(id: string, now: number, name = tr("Deck novo")): BuildDeck {
  return { id, name, commanders: [], cards: [], meta: {}, updatedAt: now };
}

export const metaOf = (deck: BuildDeck, name: string): CardMeta | undefined => deck.meta[keyOf(name)];

/** Whether `shown` is the printing a line asked for; a line naming only the set takes any number in it. */
export function samePrint(shown: PrintHint | undefined, asked: PrintHint): boolean {
  if (!shown || shown.set.toLowerCase() !== asked.set.toLowerCase()) return false;
  return !asked.number || shown.number?.toLowerCase() === asked.number.toLowerCase();
}

/** Cards still waiting on Scryfall: no data at all, or data showing another printing than the line names. */
export function needsMeta(deck: BuildDeck, entry: BuildEntry): boolean {
  const meta = metaOf(deck, entry.name);
  return !meta || (!!entry.print && !samePrint(meta.print, entry.print));
}

// ---------------------------------------------------------------- card facts

const frontType = (typeLine: string): string => typeLine.split('//')[0]!.trim();

export const isLand = (m: CardMeta): boolean => /\bLand\b/.test(frontType(m.typeLine));
export const isLegendary = (m: CardMeta): boolean => /\bLegendary\b/.test(frontType(m.typeLine));

const BASIC_NAMES = /^(snow-covered )?(plains|island|swamp|mountain|forest)$|^wastes$/i;

/**
 * Basic lands, and the cards whose own text lifts the singleton rule. A basic
 * is known by name too, so a pasted list doesn't flag its Islands while
 * Scryfall is still being asked (or can't be).
 */
export const ignoresSingleton = (m: Pick<CardMeta, 'name'> & Partial<CardMeta>): boolean =>
  BASIC_NAMES.test(m.name.trim()) || /\bBasic\b/.test(frontType(m.typeLine ?? '')) || /any number of cards named/i.test(m.oracleText ?? '');

export const canBeCommander = (m: CardMeta): boolean =>
  (isLegendary(m) && /\bCreature\b/.test(frontType(m.typeLine))) || /can be your commander/i.test(m.oracleText ?? '');

/** Same grouping as the deck viewer (`primarySection`), read off a type line. */
export function sectionOf(m: CardMeta | undefined): Exclude<SectionKey, 'commander'> {
  if (!m) return 'other';
  const t = frontType(m.typeLine);
  if (/\bLand\b/.test(t)) return 'land';
  if (/\bCreature\b/.test(t)) return 'creature';
  if (/\bPlaneswalker\b/.test(t)) return 'planeswalker';
  if (/\bInstant\b/.test(t)) return 'instant';
  if (/\bSorcery\b/.test(t)) return 'sorcery';
  if (/\bArtifact\b/.test(t)) return 'artifact';
  if (/\bEnchantment\b/.test(t)) return 'enchantment';
  return 'other';
}

// ---------------------------------------------------------------- editing

const touch = (deck: BuildDeck, patch: Partial<BuildDeck>, now: number): BuildDeck => ({ ...deck, ...patch, updatedAt: now });

const withMeta = (deck: BuildDeck, meta: CardMeta): BuildDeck['meta'] => ({ ...deck.meta, [keyOf(meta.name)]: meta });

/** Remember what Scryfall said about cards already in the list (a pasted list arrives with names only). */
export function mergeMeta(deck: BuildDeck, metas: readonly CardMeta[], now: number): BuildDeck {
  const meta = { ...deck.meta };
  for (const m of metas) meta[keyOf(m.name)] = m;
  return touch(deck, { meta }, now);
}

/**
 * Dress a card in another printing. Its decklist line names the printing, so
 * the table shows the same art the workshop does.
 */
export function setPrint(deck: BuildDeck, name: string, printing: { set: string; number: string; image: string }, now: number): BuildDeck {
  const key = keyOf(name);
  const print = { set: printing.set, number: printing.number };
  const dress = (e: BuildEntry): BuildEntry => (keyOf(e.name) === key ? { ...e, print } : e);
  const meta = deck.meta[key];
  return touch(
    deck,
    {
      cards: deck.cards.map(dress),
      commanders: deck.commanders.map(dress),
      ...(meta ? { meta: { ...deck.meta, [key]: { ...meta, image: printing.image, print } } } : {}),
    },
    now,
  );
}

/** One more copy in the 99. A second copy of a nonbasic is allowed — `deckWarnings` says so. */
export function addCard(deck: BuildDeck, meta: CardMeta, now: number): BuildDeck {
  const key = keyOf(meta.name);
  const has = deck.cards.some((c) => keyOf(c.name) === key);
  const cards = has
    ? deck.cards.map((c) => (keyOf(c.name) === key ? { ...c, count: c.count + 1 } : c))
    : [...deck.cards, { name: meta.name, count: 1 }];
  return touch(deck, { cards, meta: withMeta(deck, meta) }, now);
}

/** Set a card's copies in the 99; zero or less takes it out. */
export function setCount(deck: BuildDeck, name: string, count: number, now: number): BuildDeck {
  const key = keyOf(name);
  const cards =
    count <= 0
      ? deck.cards.filter((c) => keyOf(c.name) !== key)
      : deck.cards.map((c) => (keyOf(c.name) === key ? { ...c, count } : c));
  return touch(deck, { cards }, now);
}

/** Out of the deck entirely — from the 99 or from the command zone. */
export function removeCard(deck: BuildDeck, name: string, now: number): BuildDeck {
  const key = keyOf(name);
  return touch(
    deck,
    {
      cards: deck.cards.filter((c) => keyOf(c.name) !== key),
      commanders: deck.commanders.filter((c) => keyOf(c.name) !== key),
    },
    now,
  );
}

/**
 * Into the command zone. A card already in the 99 moves rather than
 * duplicates. Once the command zone is full, adding another is a no-op.
 * A deck without a commander is named after its first one.
 * Any card can go there — one that can't lead gets a warning, not a refusal.
 */
export function setCommander(deck: BuildDeck, card: CardMeta | { name: string }, now: number): BuildDeck {
  const meta = 'typeLine' in card ? card : undefined;
  const key = keyOf(card.name);
  if (deck.commanders.some((c) => keyOf(c.name) === key)) return deck;
  if (deck.commanders.length >= MAX_COMMANDERS) return deck;
  const entry = deck.cards.find((c) => keyOf(c.name) === key);
  const commanders = [...deck.commanders, { name: entry?.name ?? card.name, count: 1, ...(entry?.print ? { print: entry.print } : {}) }];
  const cards = entry
    ? entry.count > 1
      ? deck.cards.map((c) => (c === entry ? { ...c, count: c.count - 1 } : c))
      : deck.cards.filter((c) => c !== entry)
    : deck.cards;
  const name = deck.commanders.length === 0 && PLACEHOLDER_NAMES.includes(deck.name) ? card.name : deck.name;
  return touch(deck, { commanders, cards, name, meta: meta ? withMeta(deck, meta) : deck.meta }, now);
}

/** Back from the command zone into the 99. */
export function unsetCommander(deck: BuildDeck, name: string, now: number): BuildDeck {
  const key = keyOf(name);
  const entry = deck.commanders.find((c) => keyOf(c.name) === key);
  if (!entry) return deck;
  const commanders = deck.commanders.filter((c) => c !== entry);
  const inDeck = deck.cards.some((c) => keyOf(c.name) === key);
  const cards = inDeck
    ? deck.cards.map((c) => (keyOf(c.name) === key ? { ...c, count: c.count + 1 } : c))
    : [...deck.cards, { ...entry, count: 1 }];
  return touch(deck, { commanders, cards }, now);
}

// ---------------------------------------------------------------- text

const lineOf = (e: BuildEntry, count = e.count): string =>
  `${count} ${e.name}${e.print ? ` (${e.print.set})${e.print.number ? ` ${e.print.number}` : ''}` : ''}`;

/** The `// commander` / `// deck` format `decks/*.txt` and the online import read. */
export function toDecklistText(deck: Pick<BuildDeck, 'commanders' | 'cards'>): string {
  const out: string[] = [];
  if (deck.commanders.length) out.push('// commander', ...deck.commanders.map((c) => lineOf(c, 1)));
  out.push('// deck', ...deck.cards.map((c) => lineOf(c)));
  return out.join('\n') + '\n';
}

/**
 * A pasted list (Moxfield, Archidekt, `decks/*.txt`) → entries. Repeated
 * lines merge; a list without a `// commander` section has no commander.
 */
export function fromDecklistText(text: string): Pick<BuildDeck, 'commanders' | 'cards'> {
  const commanders: BuildEntry[] = [];
  const cards: BuildEntry[] = [];
  for (const line of parseDecklist(text)) {
    const into = line.commander ? commanders : cards;
    const same = into.find((e) => keyOf(e.name) === keyOf(line.name));
    if (same) {
      if (!line.commander) same.count += line.count;
      continue;
    }
    into.push({ name: line.name, count: line.commander ? 1 : line.count, ...(line.print ? { print: line.print } : {}) });
  }
  return { commanders, cards };
}

/** Start from a catalog deck: same list, metadata read off its definitions. */
export function fromBundle(bundle: DeckBundle, id: string, now: number): BuildDeck {
  const defs = new Map(bundle.defs.map((d) => [d.oracleId, d]));
  const meta: Record<string, CardMeta> = {};
  const nameOf = (oracleId: string): string | undefined => {
    const def = defs.get(oracleId as never);
    if (!def) return undefined;
    const face = def.faces[0];
    meta[keyOf(def.name)] = {
      name: def.name,
      ...(face?.manaCost ? { manaCost: face.manaCost } : {}),
      cmc: manaValue(face?.manaCost),
      typeLine: face?.typeLine ?? '',
      colorIdentity: [...def.colorIdentity],
      ...(face?.oracleText ? { oracleText: face.oracleText } : {}),
      ...(bundle.art[def.oracleId] ? { image: resolveArtSrc(bundle.art[def.oracleId]) } : {}),
    };
    return def.name;
  };
  const commanders = (bundle.list.commanders ?? []).flatMap((id) => {
    const name = nameOf(id);
    return name ? [{ name, count: 1 }] : [];
  });
  const counts = new Map<string, number>();
  for (const c of bundle.list.cards) {
    const name = nameOf(c.oracleId);
    if (name) counts.set(name, (counts.get(name) ?? 0) + c.count);
  }
  const cards = [...counts].map(([name, count]) => ({ name, count }));
  return { id, name: tr("{0} (cópia)", [bundle.name]), commanders, cards, meta, updatedAt: now };
}

// ---------------------------------------------------------------- analysis

export const deckSize = (deck: Pick<BuildDeck, 'commanders' | 'cards'>): number =>
  deck.commanders.length + deck.cards.reduce((n, c) => n + c.count, 0);

/** The commanders' combined color identity; null while there is no commander to read it from. */
export function commanderIdentity(deck: BuildDeck): Color[] | null {
  if (deck.commanders.length === 0) return null;
  const set = new Set(deck.commanders.flatMap((c) => metaOf(deck, c.name)?.colorIdentity ?? []));
  return WUBRG.filter((c) => set.has(c));
}

/**
 * A workshop deck as the gallery tile reads it. The art is the first
 * commander's Scryfall image cropped to the illustration; the scripted count
 * is unknown here (that needs the card database), so only `total` is real.
 */
export function buildDeckCard(deck: BuildDeck): DeckCard {
  const first = deck.commanders[0];
  const card = first ? metaOf(deck, first.name)?.image : undefined;
  const total = deckSize(deck);
  return {
    name: deck.name,
    commanderNames: deck.commanders.map((c) => c.name),
    heroArt: artCrop(card),
    commanderCard: card,
    colorIdentity: commanderIdentity(deck) ?? [],
    stats: { total, distinct: deck.commanders.length + deck.cards.length, scripted: 0, unscripted: total },
  };
}

export interface BuildCurve {
  /** nonland cards of the 99 by mana value, index 7 = "7 or more" — the deck viewer's shape */
  curve: number[];
  /** mean mana value of those cards; 0 when there are none */
  average: number;
  /** cards whose metadata hasn't arrived yet, left out of the curve */
  unknown: number;
}

export function buildCurve(deck: BuildDeck): BuildCurve {
  const curve = Array.from({ length: 8 }, () => 0);
  let sum = 0;
  let n = 0;
  let unknown = 0;
  for (const c of deck.cards) {
    const m = metaOf(deck, c.name);
    if (!m) {
      unknown += c.count;
      continue;
    }
    if (isLand(m)) continue;
    curve[Math.min(7, Math.floor(m.cmc))]! += c.count;
    sum += m.cmc * c.count;
    n += c.count;
  }
  return { curve, average: n ? sum / n : 0, unknown };
}

export type PipKey = Color | 'C';
export const PIP_KEYS: PipKey[] = ['W', 'U', 'B', 'R', 'G', 'C'];

export interface ColorPips {
  /** colored and `{C}` symbols, a hybrid split evenly between its colors */
  pips: Record<PipKey, number>;
  /** share of each key over all colored and `{C}` symbols, 0..1 */
  share: Record<PipKey, number>;
  /** generic mana (the digits), reported apart: it asks for no color */
  generic: number;
  total: number;
}

/**
 * Mana symbols in one cost. `{W/U}` is half W, half U; `{2/W}` and `{W/P}`
 * count as one W (the alternative isn't a color); `{X}` and snow ask for
 * nothing in particular and are left out.
 */
export function costPips(cost: string | undefined): { pips: Record<PipKey, number>; generic: number } {
  const pips: Record<PipKey, number> = { W: 0, U: 0, B: 0, R: 0, G: 0, C: 0 };
  let generic = 0;
  for (const [, raw] of (cost ?? '').matchAll(/\{([^}]+)\}/g)) {
    const sym = raw!.toUpperCase();
    if (/^\d+$/.test(sym)) {
      generic += Number(sym);
      continue;
    }
    const parts = sym.split('/').filter((p): p is PipKey => (PIP_KEYS as string[]).includes(p));
    for (const p of parts) pips[p] += 1 / parts.length;
  }
  return { pips, generic };
}

/** Every mana symbol the deck's nonland spells ask for, commanders included. */
export function colorPips(deck: BuildDeck): ColorPips {
  const pips: Record<PipKey, number> = { W: 0, U: 0, B: 0, R: 0, G: 0, C: 0 };
  let generic = 0;
  const entries = [...deck.commanders.map((c) => ({ ...c, count: 1 })), ...deck.cards];
  for (const e of entries) {
    const m = metaOf(deck, e.name);
    if (!m || isLand(m)) continue;
    const one = costPips(m.manaCost);
    for (const k of PIP_KEYS) pips[k] += one.pips[k] * e.count;
    generic += one.generic * e.count;
  }
  const total = PIP_KEYS.reduce((n, k) => n + pips[k], 0);
  const share = Object.fromEntries(PIP_KEYS.map((k) => [k, total ? pips[k] / total : 0])) as Record<PipKey, number>;
  return { pips, share, generic, total };
}

export interface BuildRow {
  name: string;
  count: number;
  meta?: CardMeta;
  /** the printing the line names */
  print?: PrintHint;
  /** fora da identidade de cor do comandante */
  offIdentity: boolean;
}

export interface BuildSection {
  key: SectionKey;
  label: string;
  count: number;
  rows: BuildRow[];
}

const SECTION_ORDER: SectionKey[] = ['commander', 'creature', 'planeswalker', 'instant', 'sorcery', 'artifact', 'enchantment', 'land', 'other'];

/** The list as the workshop shows it: by type, then mana value, then name. */
export function buildSections(deck: BuildDeck): BuildSection[] {
  const identity = commanderIdentity(deck);
  const off = (m: CardMeta | undefined) => !!identity && !!m && m.colorIdentity.some((c) => !identity.includes(c));
  const groups = new Map<SectionKey, BuildRow[]>();
  const push = (key: SectionKey, row: BuildRow) => groups.set(key, [...(groups.get(key) ?? []), row]);
  for (const c of deck.commanders) {
    const meta = metaOf(deck, c.name);
    push('commander', { name: c.name, count: 1, ...(meta ? { meta } : {}), ...(c.print ? { print: c.print } : {}), offIdentity: false });
  }
  for (const c of deck.cards) {
    const meta = metaOf(deck, c.name);
    push(sectionOf(meta), { name: c.name, count: c.count, ...(meta ? { meta } : {}), ...(c.print ? { print: c.print } : {}), offIdentity: off(meta) });
  }
  return SECTION_ORDER.flatMap((key) => {
    const rows = groups.get(key);
    if (!rows) return [];
    rows.sort((a, b) => (a.meta?.cmc ?? 0) - (b.meta?.cmc ?? 0) || a.name.localeCompare(b.name));
    return [{ key, get label() { return SECTION_LABEL[key]; }, count: rows.reduce((n, r) => n + r.count, 0), rows }];
  });
}

export type WarningKind = 'size' | 'no-commander' | 'not-commander' | 'singleton' | 'identity' | 'unknown';

export interface DeckWarning {
  kind: WarningKind;
  text: string;
  /** the cards the warning is about, when it is about particular cards */
  cards?: string[];
}

const plural = <T extends string>(n: number, one: T, many: T) => (n === 1 ? one : many);

/** What a Commander table would object to. Nothing here stops the deck from being saved or played. */
export function deckWarnings(deck: BuildDeck): DeckWarning[] {
  const out: DeckWarning[] = [];
  const size = deckSize(deck);
  if (size !== COMMANDER_DECK_SIZE) {
    const diff = COMMANDER_DECK_SIZE - size;
    out.push({
      kind: 'size',
      get text() { return diff > 0
          ? tr("{0} {1} {2} para 100.", [tr(plural(diff, 'Falta', 'Faltam')), diff, plural(diff, tr("carta"), tr("cartas"))])
          : tr("{0} {1} {2} além de 100.", [tr(plural(-diff, 'Sobra', 'Sobram')), -diff, plural(-diff, tr("carta"), tr("cartas"))]); },
    });
  }
  if (deck.commanders.length === 0) out.push({ kind: 'no-commander', get text() { return tr("Sem comandante."); } });

  const notCommander = deck.commanders.filter((c) => {
    const m = metaOf(deck, c.name);
    return m && !canBeCommander(m);
  });
  if (notCommander.length) {
    out.push({ kind: 'not-commander', get text() { return tr("{0} não pode ser comandante.", [notCommander.map((c) => c.name).join(', ')]); }, cards: notCommander.map((c) => c.name) });
  }

  const commanderKeys = new Set(deck.commanders.map((c) => keyOf(c.name)));
  const repeated = deck.cards.filter((c) => {
    if (ignoresSingleton(metaOf(deck, c.name) ?? { name: c.name })) return false;
    return c.count > 1 || commanderKeys.has(keyOf(c.name));
  });
  if (repeated.length) {
    out.push({ kind: 'singleton', get text() { return tr("Mais de uma cópia: {0}.", [repeated.map((c) => c.name).join(', ')]); }, cards: repeated.map((c) => c.name) });
  }

  const identity = commanderIdentity(deck);
  if (identity) {
    const off = deck.cards.filter((c) => metaOf(deck, c.name)?.colorIdentity.some((col) => !identity.includes(col)));
    if (off.length) {
      out.push({
        kind: 'identity',
        get text() { return tr("{0} {1} da identidade do comandante.", [off.length, plural(off.length, tr("carta fora"), tr("cartas fora"))]); },
        cards: off.map((c) => c.name),
      });
    }
  }

  const unknown = [...deck.commanders, ...deck.cards].filter((c) => !metaOf(deck, c.name));
  if (unknown.length) {
    out.push({
      kind: 'unknown',
      get text() { return tr("{0} {1} do Scryfall: curva e avisos não contam com {2}.", [unknown.length, plural(unknown.length, tr("carta sem dados"), tr("cartas sem dados")), tr(plural(unknown.length, 'ela', 'elas'))]); },
      cards: unknown.map((c) => c.name),
    });
  }
  return out;
}
