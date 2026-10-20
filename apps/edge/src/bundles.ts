/**
 * Commander deck bundles for cloud rooms — same JSON the desktop ships
 * (ADR-011). Explicit imports so Wrangler bundles them without Vite glob.
 */
import type { CardDefinition, DeckList, EmblemSpec, GameConfig, GameState, OracleId, PlayMode, Seat, StartingPlayerRule, TokenSpec } from '@mtg-runner/engine';
import { copiedOracleId, deckCounterKinds, project, tokenArtIdOf, seedRng, shuffleInPlace, visibleObjects } from '@mtg-runner/engine';
import aragorn from '../../desktop/src/decks/aragorn.json';
import cloud from '../../desktop/src/decks/cloud.json';
import giada from '../../desktop/src/decks/giada.json';
import grist from '../../desktop/src/decks/grist.json';
import hearthhull from '../../desktop/src/decks/hearthhull.json';
import prosper from '../../desktop/src/decks/prosper.json';
import sephiroth from '../../desktop/src/decks/sephiroth.json';

export interface DeckBundle {
  name: string;
  list: DeckList;
  defs: CardDefinition[];
  art: Record<string, string>;
  artBack?: Record<string, string>;
  /** printId → art, for a list that named its printings (ADR-055) */
  printArt?: Record<string, string>;
  printArtBack?: Record<string, string>;
  /** the tokens the deck's cards make; art in `art` under `tokenOracleId(spec)` */
  tokens?: TokenSpec[];
  emblems?: EmblemSpec[];
  stats: { total: number; distinct: number; scripted: number; unscripted: number };
}

export interface ArtPayload {
  art: Record<string, string>;
  artBack: Record<string, string>;
  printArt: Record<string, string>;
  printArtBack: Record<string, string>;
}

/**
 * The art a client cannot already have: the catalog bundles are the same JSON
 * on both sides (imported above from `apps/desktop/src/decks`), so only pasted
 * decks (ADR-054) need to travel — and only what `seat` may see. Its own deck
 * comes whole; another seat's only for the oracle and print ids in `visible`,
 * the cards its projection already shows. Art keyed by card would otherwise
 * tell a seat what is in a deck it has not seen. Empty when nobody pasted
 * anything.
 */
export function seatArtPayload(
  customBySeat: Readonly<Record<string, DeckBundle>>,
  seat: number,
  visible: ReadonlySet<string>,
): ArtPayload {
  const payload: ArtPayload = { art: {}, artBack: {}, printArt: {}, printArtBack: {} };
  for (const [owner, deck] of Object.entries(customBySeat)) {
    const keep = owner === String(seat) ? () => true : (id: string) => visible.has(id);
    const copy = (target: Record<string, string>, source: Record<string, string> | undefined) => {
      for (const [id, src] of Object.entries(source ?? {})) if (keep(id)) target[id] = src;
    };
    copy(payload.art, deck.art);
    copy(payload.artBack, deck.artBack);
    copy(payload.printArt, deck.printArt);
    copy(payload.printArtBack, deck.printArtBack);
  }
  return payload;
}

/**
 * The tokens `seat`'s own deck makes (polimento 1.4b), for the token window's
 * "Do seu deck" row: a pasted deck's from its resolved bundle, a catalog pick's
 * from the shared JSON. Only ever the asker's own deck — another seat's tokens
 * would tell what is in it.
 */
export function seatDeckTokens(
  deckBySeat: Readonly<Record<string, number>>,
  customBySeat: Readonly<Record<string, DeckBundle>>,
  seat: number,
): TokenSpec[] {
  const custom = customBySeat[String(seat)];
  if (custom) return custom.tokens ?? [];
  const idx = deckBySeat[String(seat)];
  return isBundleIndex(idx) ? (BUNDLES[idx]!.tokens ?? []) : [];
}

/**
 * The counter kinds `seat`'s own deck names in its oracle text (polimento 2.2),
 * for the card menu's "Outro marcador…". Like the tokens, only ever the asker's
 * own deck: another seat's would tell what is in it.
 */
export function seatDeckCounters(
  deckBySeat: Readonly<Record<string, number>>,
  customBySeat: Readonly<Record<string, DeckBundle>>,
  seat: number,
): string[] {
  const custom = customBySeat[String(seat)];
  if (custom) return deckCounterKinds(custom.defs);
  const idx = deckBySeat[String(seat)];
  return isBundleIndex(idx) ? deckCounterKinds(BUNDLES[idx]!.defs) : [];
}

/** Oracle and print ids of every card `seat` sees in `state` — a copy token counts the card it copies, a plain token its art key. */
export function visibleCardIds(state: GameState | null, seat: Seat): Set<string> {
  const ids = new Set<string>();
  if (!state?.players[seat]) return ids;
  for (const o of visibleObjects(project(state, seat))) {
    ids.add(o.oracleId);
    const artId = copiedOracleId(o.oracleId) ?? tokenArtIdOf(o.oracleId);
    if (artId) ids.add(artId);
    const sourceArt = artId && tokenArtIdOf(artId);
    if (sourceArt) ids.add(sourceArt);
    if (o.printId) ids.add(o.printId);
  }
  for (const emblem of state.emblems) if (emblem.artId) ids.add(emblem.artId);
  return ids;
}

/** Suggestions belong only to their deck's owner; created emblems are public. */
export function seatDeckEmblems(
  deckBySeat: Readonly<Record<string, number>>,
  customBySeat: Readonly<Record<string, DeckBundle>>,
  seat: number,
): EmblemSpec[] {
  const custom = customBySeat[String(seat)];
  if (custom) return custom.emblems ?? [];
  const idx = deckBySeat[String(seat)];
  return isBundleIndex(idx) ? (BUNDLES[idx]!.emblems ?? []) : [];
}

const BUNDLES: DeckBundle[] = [aragorn, cloud, giada, grist, hearthhull, prosper, sephiroth] as DeckBundle[];

const LOBBY_SEATS: Seat[] = [0, 1, 2, 3];

export type BundleOption = {
  index: number;
  name: string;
  stats: DeckBundle['stats'];
};

/** Mini-picker catalog — the seven scripted Commander lists, fixed order. */
export function bundleCatalog(): BundleOption[] {
  return BUNDLES.map((b, index) => ({ index, name: b.name, stats: b.stats }));
}

export function isBundleIndex(n: unknown): n is number {
  return typeof n === 'number' && Number.isInteger(n) && n >= 0 && n < BUNDLES.length;
}

/**
 * Labels shown in the waiting room from live picks (empty → placeholder). A
 * custom (pasted-decklist, ADR-054) pick for a seat wins over a catalog index.
 */
export function labelsFromPicks(
  deckBySeat: Readonly<Record<string, number>>,
  customBySeat: Readonly<Record<string, DeckBundle>> = {},
): string[] {
  return LOBBY_SEATS.map((seat) => {
    const custom = customBySeat[String(seat)];
    if (custom) return custom.name;
    const idx = deckBySeat[String(seat)];
    return isBundleIndex(idx) ? BUNDLES[idx]!.name : '—';
  });
}

/**
 * Build the game for `playerCount` dense seats (0..n-1). Human seats use
 * `deckBySeat`/`customBySeat` when set — a custom pick (ADR-054) wins over a
 * catalog index for the same seat; bots and humans without a pick get
 * seed-shuffled leftovers from the catalog.
 */
export function roomConfig(
  seed: number,
  playerCount: number,
  botSeats: readonly Seat[],
  deckBySeat: Readonly<Record<string, number>> = {},
  customBySeat: Readonly<Record<string, DeckBundle>> = {},
  /** ADR-051: undefined keeps the pre-existing default (seat 0 starts) — never assume 'd20' for an old client/body. */
  firstPlayer?: StartingPlayerRule,
  /** undefined or 'scripted' is today's game; 'table' is the hand-played table, humans only */
  play?: PlayMode,
  /** game seat → nickname from the claim; a seat without one plays under its deck's name */
  names: Readonly<Record<string, string>> = {},
): GameConfig {
  if (play === 'table' && botSeats.length > 0) throw new Error('table mode has no bots');
  const seats = Array.from({ length: playerCount }, (_, i) => i as Seat);
  const used = new Set<number>();
  const seatBundle = new Map<Seat, DeckBundle>();

  for (const seat of seats) {
    if (botSeats.includes(seat)) continue;
    const custom = customBySeat[String(seat)];
    if (custom) {
      seatBundle.set(seat, custom);
      continue;
    }
    const idx = deckBySeat[String(seat)];
    if (!isBundleIndex(idx) || used.has(idx)) continue;
    used.add(idx);
    seatBundle.set(seat, BUNDLES[idx]!);
  }

  const remaining = BUNDLES.map((_, i) => i).filter((i) => !used.has(i));
  shuffleInPlace(seedRng(seed), remaining);
  let ri = 0;
  for (const seat of seats) {
    if (seatBundle.has(seat)) continue;
    const idx = remaining.length > 0 ? remaining[ri % remaining.length]! : ri % BUNDLES.length;
    ri++;
    seatBundle.set(seat, BUNDLES[idx]!);
  }

  const defs = new Map<OracleId, CardDefinition>();
  for (const b of BUNDLES) for (const d of b.defs) defs.set(d.oracleId, d);
  for (const custom of Object.values(customBySeat)) for (const d of custom.defs) defs.set(d.oracleId, d);

  return {
    seed,
    format: 'commander',
    defs: [...defs.values()],
    players: seats.map((seat) => ({
      name: botSeats.includes(seat) ? `LinearBot ${seat}` : (names[String(seat)] ?? seatBundle.get(seat)?.name ?? `Assento ${seat}`),
      deck: seatBundle.get(seat)!.list,
      manualAllowed: !botSeats.includes(seat),
    })),
    ...(firstPlayer ? { startingPlayer: firstPlayer } : {}),
    ...(play === 'table' ? { play } : {}),
  };
}

/** @deprecated prefer labelsFromPicks in lobby; kept for tests of seed shuffle */
export function deckLabels(seed: number): string[] {
  const shuffled = [...BUNDLES];
  shuffleInPlace(seedRng(seed), shuffled);
  return LOBBY_SEATS.map((_, i) => shuffled[i % shuffled.length]!.name);
}
