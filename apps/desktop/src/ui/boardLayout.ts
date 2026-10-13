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
import type { ObjectView, PlayerView, Seat } from '@mtg-runner/engine';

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

/** Rows whose identical copies collapse into one overlapping pile (never creatures: each one fights). */
const PILED_ROWS: readonly BoardRow[] = ['middle', 'back'];

/** How much of each card under the next one shows in a pile (fraction of a card width). */
export const PILE_STEP = 0.42;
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

/** One or more identical copies drawn overlapping; a single card is a pile of one. */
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
    /** card widths the row needs (a pile counts 1 + PILE_STEP per extra copy) */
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

function pileKey(o: ObjectView): string | null {
  const plain =
    !o.faceDown &&
    !o.mayPlay &&
    o.modifiers.length === 0 &&
    Object.values(o.counters).every((v) => !v) &&
    o.damage === 0 &&
    o.attacking === null &&
    o.blocking.length === 0;
  return plain ? `${o.oracleId}|${o.faceIndex}|${o.isToken ? 't' : 'c'}` : null;
}

/** Everything attached to `hostId`, attachments of attachments flattened depth-first, so an aura on an equipment sits right next to that equipment. */
export function attachmentsOf(battlefield: readonly ObjectView[], hostId: number, seen = new Set<number>()): ObjectView[] {
  const out: ObjectView[] = [];
  for (const a of battlefield) {
    if (a.attachedTo !== hostId || seen.has(a.objectId)) continue;
    seen.add(a.objectId);
    out.push(a, ...attachmentsOf(battlefield, a.objectId, seen));
  }
  return out;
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

export function layoutRow(view: PlayerView, seat: Seat, row: BoardRow): RowLayout {
  const onField = new Set(view.battlefield.map((o) => o.objectId));
  const isHost = (o: ObjectView) => o.attachedTo === null || !onField.has(o.attachedTo);

  const pile = PILED_ROWS.includes(row);
  const groups: BoardGroup[] = [];
  for (const id of ROW_GROUPS[row]) {
    const hosts = view.battlefield.filter((o) => o.controller === seat && isHost(o) && groupOf(o) === id);
    if (hosts.length === 0) continue;
    const piles: BoardPile[] = [];
    const byKey = new Map<string, BoardPile>();
    for (const host of hosts) {
      const attached = attachmentsOf(view.battlefield, host.objectId);
      const { shown, tucked } = splitAttachments(host, attached);
      const slot: BoardSlot = { host, attached, shown, tucked, peek: peekFor(shown.length), openPeek: peekFor(attached.length) };
      const key = pile && attached.length === 0 && id !== 'creature' ? pileKey(host) : null;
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
  const n = groups.reduce((sum, g) => sum + g.piles.reduce((s, p) => s + 1 + (p.slots.length - 1) * PILE_STEP, 0), 0);
  const gutter = Math.max(0, pileCount - groups.length) * CARD_GAP + Math.max(0, groups.length - 1) * GROUP_GAP;
  const stackh = Math.max(1, ...groups.flatMap((g) => g.piles.flatMap((p) => p.slots.map((s) => 1 + s.shown.length * s.peek))));
  return { groups, metrics: { n: Math.max(1, n), gutter, stackh } };
}
