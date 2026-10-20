import { tr } from '../i18n';
/**
 * How one seat's battlefield is organized on the table — pure, no React, so the
 * rules below are tested on their own (test/boardLayout.test.ts).
 *
 * Three rows, by Magic's table convention: lands always closest to their
 * player, the creatures (what attacks, blocks or gets attacked) closest to the
 * middle of the table, and the non-land support in between. On the table the
 * front and middle rows share one band while both fit (styles.css,
 * `.zone--field`); the land row is always its own.
 *
 * One permanent, one place: it goes to the FIRST section whose type it has, in
 * `GROUP_PRIORITY` order. Land comes first so an artifact land, a land creature
 * or an animated manland stays in the land row (and never jumps rows when it
 * animates); then creature, so an artifact/enchantment creature sits where it
 * fights; artifact before enchantment. Types are the computed ones from the
 * view (statics' `addTypes` included). Tapping never changes a section or a
 * position: inside a section the order is the battlefield's (entry) order.
 *
 * Attachments are drawn with their host, whoever controls them — an aura on an
 * opponent's creature belongs to that creature's board. Attachments of
 * attachments are flattened under the same host, and an attachment whose host
 * is not on the battlefield falls back into its own section rather than
 * vanishing.
 *
 * A host shows at most `MAX_SHOWN_ATTACHMENTS` strips, at a readable size:
 * what a decision offers first, then another seat's attachment (that aura is
 * usually why you look), then the newest. The rest are tucked behind them, still mounted (Board.tsx), and the
 * whole list lives in the inspector.
 */
import type { ObjectId, ObjectView, PlayerView, Seat } from '@mtg-runner/engine';
import { manaSourceSymbols } from './format';

export type PermanentGroup = 'land' | 'creature' | 'planeswalker' | 'battle' | 'artifact' | 'enchantment' | 'other';
export type BoardRow = 'front' | 'middle' | 'back';

type TypedGroup = Exclude<PermanentGroup, 'other'>;

export const GROUP_PRIORITY: readonly TypedGroup[] = ['land', 'creature', 'planeswalker', 'battle', 'artifact', 'enchantment'];

const GROUP_TYPE: Record<TypedGroup, string> = {
  land: 'Land',
  creature: 'Creature',
  planeswalker: 'Planeswalker',
  battle: 'Battle',
  artifact: 'Artifact',
  enchantment: 'Enchantment',
};

export const GROUP_LABEL: Record<PermanentGroup, string> = {
  get land() { return tr("Terrenos"); },
  get creature() { return tr("Criaturas"); },
  planeswalker: 'Planeswalkers',
  get battle() { return tr("Batalhas"); },
  get artifact() { return tr("Artefatos"); },
  get enchantment() { return tr("Encantamentos"); },
  get other() { return tr("Outros"); },
};

/** for "1 criatura" in a section's tooltip */
export const GROUP_SINGULAR: Record<PermanentGroup, string> = {
  get land() { return tr("terreno"); },
  get creature() { return tr("criatura"); },
  planeswalker: 'planeswalker',
  get battle() { return tr("batalha"); },
  get artifact() { return tr("artefato"); },
  get enchantment() { return tr("encantamento"); },
  other: 'outro',
};

export const ROW_GROUPS: Record<BoardRow, readonly PermanentGroup[]> = {
  front: ['creature', 'planeswalker', 'battle'],
  middle: ['artifact', 'enchantment', 'other'],
  back: ['land'],
};

/**
 * Rows whose identical cards collapse into one. A token piles in any row,
 * creatures included (polimento §4.3: forty tokens of three kinds are three
 * piles); a nontoken creature never does — each one is its own card that fights.
 */
const PILED_ROWS: readonly BoardRow[] = ['middle', 'back'];

/** px between neighbours in a row, and the extra between two sections (styles.css matches) */
export const CARD_GAP = 7;
export const GROUP_GAP = 14;

export function groupOf(o: Pick<ObjectView, 'types'>): PermanentGroup {
  for (const g of GROUP_PRIORITY) if ((o.types as string[]).includes(GROUP_TYPE[g])) return g;
  return 'other';
}

/** strips a closed stack shows above its host; more and they get too thin to read or point at */
export const MAX_SHOWN_ATTACHMENTS = 3;

/** A host and everything attached to it, drawn behind it and peeking out above. */
export interface BoardSlot {
  host: ObjectView;
  /** every attachment, in board order — what an open stack draws */
  attached: ObjectView[];
  /** the strips a closed stack shows (board order kept) */
  shown: ObjectView[];
  /** the rest, tucked behind `shown` */
  tucked: ObjectView[];
  /** how much of each shown attachment peeks out above the host, as a fraction of the card's height */
  peek: number;
  /** the same, with every attachment drawn — never taller than the closed stack once it holds 3+ */
  openPeek: number;
}

/** One or more identical copies, expanded on hover or during a choice. */
export interface BoardPile {
  key: string;
  slots: BoardSlot[];
}

export interface BoardGroup {
  id: PermanentGroup;
  label: string;
  count: number;
  tapped: number;
  piles: BoardPile[];
}

export interface RowLayout {
  groups: BoardGroup[];
  metrics: {
    /** card widths the closed row needs (one per pile) */
    n: number;
    /** px of gaps between cards and between sections */
    gutter: number;
    /** tallest host + peeking attachments, in card heights */
    stackh: number;
  };
}

/** Spread so a stack never gets taller than ~1.75 cards, however many attachments. */
export function peekFor(attachedCount: number): number {
  return attachedCount === 0 ? 0 : Math.min(0.28, 0.75 / attachedCount);
}

/**
 * What makes two permanents one pile: the same card (for a token, the same
 * spec), face, state, counters, damage and modifiers. A blocker, a face-down
 * card or one someone may play never piles.
 */
export function pileKey(o: ObjectView, row: BoardRow): string | null {
  if (o.faceDown || o.mayPlay || o.blocking.length > 0) return null;
  if (!o.isToken && (!PILED_ROWS.includes(row) || groupOf(o) === 'creature')) return null;
  const counters = Object.entries(o.counters)
    .filter(([, v]) => v)
    .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0));
  const modifiers = o.modifiers.map(({ id: _id, ...m }) => m);
  const spec = o.isToken ? [o.name, o.power, o.toughness, o.types, o.subtypes, o.keywords] : null;
  return JSON.stringify([o.oracleId, o.faceIndex, o.isToken, o.tapped, o.attacking, o.damage, counters, modifiers, spec]);
}

/** The row a permanent is drawn in. */
export function rowOf(o: Pick<ObjectView, 'types'>): BoardRow {
  const g = groupOf(o);
  return (Object.keys(ROW_GROUPS) as BoardRow[]).find((r) => ROW_GROUPS[r].includes(g))!;
}

/**
 * The pile `objectId` sits in right now, every copy in board order (just that
 * card when it stands alone). The card menu acts on it ("Virar todas",
 * "Separar") and a ctrl-click selects it whole.
 */
export function pileOf(view: PlayerView, objectId: ObjectId, apart?: ReadonlySet<ObjectId>): ObjectView[] {
  const o = view.battlefield.find((c) => c.objectId === objectId);
  if (!o) return [];
  for (const g of layoutRow(view, o.controller, rowOf(o), undefined, apart).groups) {
    for (const p of g.piles) if (p.slots.some((s) => s.host.objectId === objectId)) return p.slots.map((s) => s.host);
  }
  return [o];
}

/**
 * The copies that would pile with `objectId` if nothing were split apart —
 * empty unless one of them is in `apart` ("Juntar" puts them back together).
 */
export function apartTwins(view: PlayerView, objectId: ObjectId, apart: ReadonlySet<ObjectId>): ObjectView[] {
  if (apart.size === 0) return [];
  const twins = pileOf(view, objectId);
  return twins.length > 1 && twins.some((c) => apart.has(c.objectId)) ? twins : [];
}

/** Everything attached to `hostId`, attachments of attachments flattened depth-first, so an aura on an equipment sits right next to that equipment. */
export function attachmentsOf(battlefield: readonly ObjectView[], hostId: number, seen = new Set<number>()): ObjectView[] {
  seen.add(hostId);
  const out: ObjectView[] = [];
  for (const a of battlefield) {
    if (a.attachedTo !== hostId || seen.has(a.objectId)) continue;
    seen.add(a.objectId);
    out.push(a, ...attachmentsOf(battlefield, a.objectId, seen));
  }
  return out;
}

/** Recover an older circular state by displaying one cycle member as its root. */
function boardHosts(battlefield: readonly ObjectView[]): Set<ObjectId> {
  const objects = new Map(battlefield.map((o) => [o.objectId, o]));
  const roots = new Set<ObjectId>();
  for (const card of battlefield) {
    const path: ObjectId[] = [];
    let current = card;
    while (true) {
      const cycleStart = path.indexOf(current.objectId);
      if (cycleStart !== -1) {
        roots.add(Math.min(...path.slice(cycleStart)));
        break;
      }
      path.push(current.objectId);
      const parent = current.attachedTo === null ? undefined : objects.get(current.attachedTo);
      if (!parent) {
        roots.add(current.objectId);
        break;
      }
      current = parent;
    }
  }
  return roots;
}

/**
 * Which attachments a closed stack shows: the ones a decision offers right now
 * (`live` — an equip at your priority, a target), then another seat's, then
 * the newest; board order kept.
 */
export function splitAttachments(
  host: ObjectView,
  attached: readonly ObjectView[],
  live: (o: ObjectView) => boolean = () => false,
): { shown: ObjectView[]; tucked: ObjectView[] } {
  if (attached.length <= MAX_SHOWN_ATTACHMENTS) return { shown: [...attached], tucked: [] };
  const rank = (a: ObjectView) => (live(a) ? 2 : 0) + (a.controller !== host.controller ? 1 : 0);
  const ranked = attached.map((a, i) => ({ a, i })).sort((x, y) => rank(y.a) - rank(x.a) || y.i - x.i);
  const keep = new Set(ranked.slice(0, MAX_SHOWN_ATTACHMENTS).map((r) => r.a.objectId));
  return { shown: attached.filter((a) => keep.has(a.objectId)), tucked: attached.filter((a) => !keep.has(a.objectId)) };
}

/** `only` keeps just those sections of the row (an opponent strip's chip shows one part of the middle row); `apart` are the cards the viewer split out of their pile (pileApart.ts), each drawn alone. */
export function layoutRow(view: PlayerView, seat: Seat, row: BoardRow, only?: readonly PermanentGroup[], apart?: ReadonlySet<ObjectId>): RowLayout {
  const hostsOnBoard = boardHosts(view.battlefield);
  const isHost = (o: ObjectView) => hostsOnBoard.has(o.objectId);

  const groups: BoardGroup[] = [];
  for (const id of ROW_GROUPS[row]) {
    if (only && !only.includes(id)) continue;
    const hosts = view.battlefield.filter((o) => o.controller === seat && isHost(o) && groupOf(o) === id);
    if (hosts.length === 0) continue;
    const piles: BoardPile[] = [];
    const byKey = new Map<string, BoardPile>();
    for (const host of hosts) {
      const attached = attachmentsOf(view.battlefield, host.objectId);
      const { shown, tucked } = splitAttachments(host, attached);
      const slot: BoardSlot = { host, attached, shown, tucked, peek: peekFor(shown.length), openPeek: peekFor(attached.length) };
      const key = attached.length === 0 && !apart?.has(host.objectId) ? pileKey(host, row) : null;
      const existing = key !== null ? byKey.get(key) : undefined;
      if (existing) {
        existing.slots.push(slot);
        continue;
      }
      const p: BoardPile = { key: key ?? `o${host.objectId}`, slots: [slot] };
      if (key !== null) byKey.set(key, p);
      piles.push(p);
    }
    groups.push({
      id,
      label: GROUP_LABEL[id],
      count: hosts.length,
      tapped: hosts.filter((o) => o.tapped).length,
      piles,
    });
  }

  const pileCount = groups.reduce((n, g) => n + g.piles.length, 0);
  const n = pileCount;
  const gutter = Math.max(0, pileCount - groups.length) * CARD_GAP + Math.max(0, groups.length - 1) * GROUP_GAP;
  const stackh = Math.max(1, ...groups.flatMap((g) => g.piles.flatMap((p) => p.slots.map((s) => 1 + s.shown.length * s.peek))));
  return { groups, metrics: { n: Math.max(1, n), gutter, stackh } };
}

/**
 * An opponent's strip (OpponentStrip.tsx, polimento §4.1) draws the front row
 * as cards and folds the rest into three chips: artifacts, enchantments with
 * everything else that is not a land, and lands. Each chip counts hosts like
 * a section does (an attachment is drawn with its host, so an aura on a
 * creature lives on the creature, not in a chip) and keeps every object it
 * holds, attachments included, so the chip can light up when one of them is
 * a choice.
 */
export type StripChip = 'artifact' | 'enchantment' | 'land';

export const STRIP_CHIP_GROUPS: Record<StripChip, { row: BoardRow; groups: readonly PermanentGroup[] }> = {
  artifact: { row: 'middle', groups: ['artifact'] },
  enchantment: { row: 'middle', groups: ['enchantment', 'other'] },
  land: { row: 'back', groups: ['land'] },
};

export interface StripChipSummary {
  id: StripChip;
  count: number;
  tapped: number;
  objects: ObjectView[];
}

export function stripChips(view: PlayerView, seat: Seat): StripChipSummary[] {
  const hostsOnBoard = boardHosts(view.battlefield);
  const isHost = (o: ObjectView) => hostsOnBoard.has(o.objectId);
  return (Object.keys(STRIP_CHIP_GROUPS) as StripChip[]).map((id) => {
    const { groups } = STRIP_CHIP_GROUPS[id];
    const hosts = view.battlefield.filter((o) => o.controller === seat && isHost(o) && groups.includes(groupOf(o)));
    return {
      id,
      count: hosts.length,
      tapped: hosts.filter((o) => o.tapped).length,
      objects: hosts.flatMap((h) => [h, ...attachmentsOf(view.battlefield, h.objectId)]),
    };
  });
}

/** Cards the front line of a strip holds: one per creature, planeswalker or battle (attachments ride on it), plus the hand cards shown to you. */
export function stripFrontCount(view: PlayerView, seat: Seat, apart?: ReadonlySet<ObjectId>): number {
  const front = layoutRow(view, seat, 'front', undefined, apart).groups.reduce((n, g) => n + g.piles.length, 0);
  return front + revealedHand(view, seat).length;
}

/**
 * The "permanentes sempre visíveis" presentation (settings `permanentsDisplay`):
 * every seat, in every vista, opens the same four sections — combat,
 * artifacts, enchantments/other, lands — with no chip folding anything away.
 * Built from the three logical rows, so classification, piles and
 * attachments follow the same rules as above.
 */
export interface BattlefieldSection {
  id: 'combat' | 'artifact' | 'enchantment' | 'land';
  row: BoardRow;
  label: string;
  count: number;
  tapped: number;
  piles: BoardPile[];
}

/** The open sections of one seat, empty ones left out; `landsAbove` moves only the lands to the top. */
export function layoutSections(view: PlayerView, seat: Seat, apart?: ReadonlySet<ObjectId>, landsAbove = false): BattlefieldSection[] {
  const rows = {
    front: layoutRow(view, seat, 'front', undefined, apart).groups,
    middle: layoutRow(view, seat, 'middle', undefined, apart).groups,
    back: layoutRow(view, seat, 'back', undefined, apart).groups,
  };
  const definitions: { id: BattlefieldSection['id']; row: BoardRow; label: string; groups: readonly PermanentGroup[] }[] = [
    { id: 'combat', row: 'front', label: tr("Criaturas, planeswalkers e batalhas"), groups: ROW_GROUPS.front },
    { id: 'artifact', row: 'middle', label: GROUP_LABEL.artifact, groups: STRIP_CHIP_GROUPS.artifact.groups },
    { id: 'enchantment', row: 'middle', label: tr("Encantamentos e outros"), groups: STRIP_CHIP_GROUPS.enchantment.groups },
    { id: 'land', row: 'back', label: GROUP_LABEL.land, groups: STRIP_CHIP_GROUPS.land.groups },
  ];
  if (landsAbove) definitions.unshift(definitions.pop()!);
  return definitions.flatMap(({ id, row, label, groups: only }) => {
    const groups = rows[row].filter((g) => only.includes(g.id));
    if (groups.length === 0) return [];
    return [{ id, row, label,
      count: groups.reduce((n, g) => n + g.count, 0),
      tapped: groups.reduce((n, g) => n + g.tapped, 0),
      piles: groups.flatMap((g) => g.piles),
    }];
  });
}

/** The cards of an opponent's hand you can see (revealed to you); the rest is only a count. */
export function revealedHand(view: PlayerView, seat: Seat): ObjectView[] {
  if (seat === view.viewer) return [];
  return (view.zones[seat]?.hand ?? []).filter((c): c is ObjectView => !('hidden' in c));
}

/**
 * The colours untapped lands can still make, for the land chip and the land section's header:
 * what their mana abilities yield (`manaSources`, ADR-022), and for an
 * untapped land the engine has no mana ability for — an unscripted card from a
 * pasted deck — its colour identity from the card data (D4). A land with
 * neither shows no pip. Symbol → how many lands.
 */
export function landPips(view: PlayerView, seat: Seat): [string, number][] {
  const out = new Map<string, number>();
  const add = (symbol: string) => out.set(symbol, (out.get(symbol) ?? 0) + 1);
  const sources = (view.players[seat]?.manaSources ?? []).filter((s) => s.land);
  for (const s of sources) for (const symbol of new Set(manaSourceSymbols(s))) add(symbol);
  const known = new Set(sources.map((s) => s.objectId));
  for (const o of view.battlefield) {
    if (o.controller !== seat || o.tapped || known.has(o.objectId) || groupOf(o) !== 'land') continue;
    for (const c of view.defs[o.oracleId]?.colorIdentity ?? []) add(c);
  }
  return [...out];
}

/** A pile's place on screen, for a drag inside its section. */
export interface PileRect {
  left: number;
  right: number;
  top: number;
  bottom: number;
}

/**
 * Your permanents dragged inside their section: the pile `key` moves before
 * the first other pile of its own type group that the pointer is ahead of, in
 * reading order — an earlier line, or the same line left of its center (a
 * wrapped open field has several lines). Other groups of the section keep
 * their place: the type still decides which part a card sits in. `before` is
 * what `manual.reorderPermanents` takes: the first copy of the pile that
 * follows inside the group, `null` at the group's end. Null when nothing moves.
 */
export function reorderPiles(
  piles: readonly BoardPile[],
  key: string,
  at: { x: number; y: number },
  rectOf: (key: string) => PileRect | undefined,
): { keys: string[]; objectIds: ObjectId[]; before: ObjectId | null } | null {
  const moving = piles.find((p) => p.key === key);
  if (!moving) return null;
  const group = groupOf(moving.slots[0]!.host);
  const peers = piles.filter((p) => groupOf(p.slots[0]!.host) === group);
  const rest = peers.filter((p) => p !== moving);
  let to = rest.length;
  for (let i = 0; i < rest.length; i++) {
    const r = rectOf(rest[i]!.key);
    if (!r) continue;
    if (at.y < r.top || (at.y <= r.bottom && at.x < (r.left + r.right) / 2)) {
      to = i;
      break;
    }
  }
  const next = [...rest.slice(0, to), moving, ...rest.slice(to)];
  if (next.every((p, i) => p === peers[i])) return null;
  let k = 0;
  const keys = piles.map((p) => (groupOf(p.slots[0]!.host) === group ? next[k++]!.key : p.key));
  const after = rest[to];
  return { keys, objectIds: moving.slots.map((s) => s.host.objectId), before: after ? after.slots[0]!.host.objectId : null };
}
