import { tr } from '../i18n';
/**
 * The hand-played table's pointer gestures, without the pointer: what a drop
 * means, which cards a drag carries, and what to tell the player afterwards.
 * useTableGestures.ts feeds it hit tests and the live view; nothing here
 * decides legality — the engine does, and the arrows have none to decide.
 */
import { markedAttackers, sameMark, type GameEvent, type MarkSpec, type ObjectId, type ObjectView, type PlayerView, type Seat, type Zone } from '@mtg-runner/engine';
import { canOpenCardMenu, menuCard } from './CardMenu';
import { groupOf, GROUP_LABEL, ROW_GROUPS, type BattlefieldSection, type BoardRow, type PermanentGroup } from './boardLayout';

// ---------------------------------------------------------------------------
// Clicks and menus
// ---------------------------------------------------------------------------

/** A second click on a card this soon after the last one is the tail of a double click, not a tap back. */
export const REPEAT_CLICK_MS = 300;

export function isRepeatClick(lastAt: number | null, now: number): boolean {
  return lastAt !== null && now - lastAt < REPEAT_CLICK_MS;
}

/**
 * What "Ações" opens for the selection: a lone card gets its own menu (the
 * batch menu needs two), a larger selection the batch menu.
 */
export function selectionMenu(
  view: PlayerView,
  you: Seat,
  selection: ReadonlySet<ObjectId>,
): { kind: 'card'; objectId: ObjectId } | { kind: 'batch' } | null {
  const cards = [...selection].map((id) => menuCard(view, id)).filter((c): c is ObjectView => !!c);
  if (cards.length >= 2) return { kind: 'batch' };
  const only = cards[0];
  return only && canOpenCardMenu(view, you, only) ? { kind: 'card', objectId: only.objectId } : null;
}

// ---------------------------------------------------------------------------
// Moving cards
// ---------------------------------------------------------------------------

/** One place a drag can land: a zone, with top/bottom and face down kept as separate places. */
export interface ZoneDrop {
  key: string;
  zone: Zone;
  position?: 'top' | 'bottom';
  faceDown?: boolean;
  label: string;
}

export const ZONE_DROPS: readonly ZoneDrop[] = [
  { key: 'battlefield', zone: 'battlefield', get label() { return tr("Campo"); } },
  { key: 'battlefield-down', zone: 'battlefield', faceDown: true, get label() { return tr("Campo, virada para baixo"); } },
  { key: 'hand', zone: 'hand', get label() { return tr("Mão"); } },
  { key: 'graveyard', zone: 'graveyard', get label() { return tr("Cemitério"); } },
  { key: 'exile', zone: 'exile', get label() { return tr("Exílio"); } },
  { key: 'exile-down', zone: 'exile', faceDown: true, get label() { return tr("Exílio, virada para baixo"); } },
  { key: 'command', zone: 'command', get label() { return tr("Comando"); } },
  { key: 'library-top', zone: 'library', position: 'top', get label() { return tr("Topo do grimório"); } },
  { key: 'library-bottom', zone: 'library', position: 'bottom', get label() { return tr("Fundo do grimório"); } },
  { key: 'stack', zone: 'stack', get label() { return tr("Pilha"); } },
];

export function zoneDrop(key: string | undefined | null): ZoneDrop | undefined {
  return ZONE_DROPS.find((d) => d.key === key);
}

/** A sidebar chip (`data-zone`) as a place to drop: the library chip is its top. */
export function zoneDropForChip(zone: string | undefined): ZoneDrop | undefined {
  if (zone === 'library') return zoneDrop('library-top');
  return ZONE_DROPS.find((d) => d.zone === zone && !d.faceDown && !d.position);
}

/** The engine leaves a card already in the destination where it is (`manual.moveCards`). */
export function alreadyThere(card: Pick<ObjectView, 'zone'>, drop: Pick<ZoneDrop, 'zone'>): boolean {
  return card.zone === drop.zone;
}

/** A drop that would move nothing is offered, but greyed out. */
export function dropMovesAny(cards: readonly Pick<ObjectView, 'zone'>[], drop: Pick<ZoneDrop, 'zone'>): boolean {
  return cards.some((c) => !alreadyThere(c, drop));
}

/** Where on your field a card lands: its band, derived from its type — no coordinates are kept. */
export function bandOf(card: Pick<ObjectView, 'types'>): BoardRow {
  const g = groupOf(card);
  return (Object.keys(ROW_GROUPS) as BoardRow[]).find((row) => ROW_GROUPS[row].includes(g)) ?? 'middle';
}

export function bandLabel(card: Pick<ObjectView, 'types'>): string {
  return GROUP_LABEL[groupOf(card)];
}

/** The open-field section (`layoutSections`) each type group is drawn in. */
const OPEN_SECTION: Record<PermanentGroup, BattlefieldSection['id']> = {
  creature: 'combat',
  planeswalker: 'combat',
  battle: 'combat',
  artifact: 'artifact',
  enchantment: 'enchantment',
  other: 'enchantment',
  land: 'land',
};

export function openSectionOf(card: Pick<ObjectView, 'types'>): BattlefieldSection['id'] {
  return OPEN_SECTION[groupOf(card)];
}

/**
 * The open-field section already drawn that a section not drawn yet will push
 * down when it appears (`layoutSections` order, lands first with `landsAbove`),
 * null when it appears last.
 */
export function sectionAfter(target: BattlefieldSection['id'], present: readonly string[], landsAbove: boolean): string | null {
  const order: BattlefieldSection['id'][] = landsAbove ? ['land', 'combat', 'artifact', 'enchantment'] : ['combat', 'artifact', 'enchantment', 'land'];
  return order.slice(order.indexOf(target) + 1).find((s) => present.includes(s)) ?? null;
}

/**
 * Where on your field, in the compact table, the dashed silhouette of a dragged
 * card sits: after the last card of the first of these that is on screen. Its
 * own section, then anything of its band — a band with no card yet is not
 * rendered, so the field is the last resort. The open field goes by
 * `openSectionOf` and `sectionAfter` instead.
 */
export function fieldSlotSelectors(card: Pick<ObjectView, 'types'>): string[] {
  const group = groupOf(card);
  const band = bandOf(card);
  return [
    `.board-group--${group}`,
    `.row--${band}`,
    band === 'back' ? '.zone--back' : '.zone--field',
  ];
}

/**
 * The cards a drag carries: the whole selection when the grabbed card is part
 * of a 2+ selection, only the grabbed card otherwise. Frozen in the table's
 * visual order at the start (`domOrder`: ids as they appear on screen), so
 * the first one ends on top of a library or the stack.
 */
export function dragSources(
  view: PlayerView,
  you: Seat,
  grabbed: ObjectId,
  selection: ReadonlySet<ObjectId>,
  domOrder: readonly ObjectId[],
  keep: (card: ObjectView) => boolean = () => true,
): ObjectId[] {
  const usable = (id: ObjectId) => {
    const c = menuCard(view, id);
    return !!c && canOpenCardMenu(view, you, c) && keep(c);
  };
  if (selection.size < 2 || !selection.has(grabbed)) return usable(grabbed) ? [grabbed] : [];
  const picked = [...selection].filter(usable);
  const at = (id: ObjectId) => {
    const i = domOrder.indexOf(id);
    return i < 0 ? Number.MAX_SAFE_INTEGER : i;
  };
  return picked.map((id, i) => ({ id, i })).sort((a, b) => at(a.id) - at(b.id) || a.i - b.i).map((x) => x.id);
}

function names(view: PlayerView, seats: Map<Seat, number>, you: Seat): string {
  return [...seats]
    .map(([seat, n]) => `${seat === you ? tr("sua") : tr("de {0}", [view.players[seat]?.name ?? tr("assento {0}", [seat])])}${seats.size > 1 ? ` (${n})` : ''}`)
    .join(', ');
}

/**
 * The line under the dragged card: how many, where to, and whose zone each
 * lands in — the battlefield and the stack under your control, every other
 * zone its owner's.
 */
export function transferSummary(view: PlayerView, you: Seat, cards: readonly ObjectView[], drop: ZoneDrop): string {
  const moving = cards.filter((c) => !alreadyThere(c, drop));
  const stay = cards.length - moving.length;
  const what = cards.length === 1 ? cards[0]!.name : tr("{0} carta{1}", [moving.length, moving.length === 1 ? '' : 's']);
  if (moving.length === 0) return cards.length === 1 ? tr("{0} já está aí", [what]) : tr("todas já estão aí");
  let where = drop.label;
  if (drop.zone === 'battlefield') where = cards.length === 1 ? tr("Campo · {0}", [bandLabel(moving[0]!)]) : tr("Campo, sob seu controle");
  else if (drop.zone === 'stack') where = tr("Pilha, sob seu controle");
  else {
    const owners = new Map<Seat, number>();
    for (const c of moving) owners.set(c.owner, (owners.get(c.owner) ?? 0) + 1);
    if (owners.size > 1 || !owners.has(you)) where = `${drop.label}: ${names(view, owners, you)}`;
  }
  return `${what} → ${where}${stay > 0 ? tr(" · {0} já está{1} aí", [stay, stay === 1 ? '' : tr("ão")]) : ''}`;
}

const MOVE_REASON: Record<string, string> = {
  get gone() { return tr("saiu antes"); },
  get alreadyThere() { return tr("já estava lá"); },
};

/** The toast after a batch of yours came back with some cards left behind; null when everything moved. */
export function batchOutcome(e: Extract<GameEvent, { type: 'cardsMovedBatch' }>): string | null {
  if (e.failed.length === 0) return null;
  const why = new Map<string, number>();
  for (const f of e.failed) {
    const r = MOVE_REASON[f.reason] ?? tr("recusada pela mesa");
    why.set(r, (why.get(r) ?? 0) + 1);
  }
  const reasons = [...why].map(([r, n]) => `${n} ${r}`).join(', ');
  return tr("{0} de {1} cartas movidas — {2}", [e.moved.length, e.moved.length + e.failed.length, reasons]);
}

// ---------------------------------------------------------------------------
// Arrows
// ---------------------------------------------------------------------------

/** What an arrow dropped somewhere would mark. */
export type MarkDrop =
  | { kind: 'attack'; target: { kind: 'player'; seat: Seat } | { kind: 'object'; objectId: ObjectId } }
  | { kind: 'block'; attacker: ObjectId }
  | { kind: 'point'; target: { kind: 'object'; objectId: ObjectId } };

export function markDropKey(d: MarkDrop): string {
  if (d.kind === 'block') return `block:${d.attacker}`;
  return d.target.kind === 'player' ? `${d.kind}:seat:${d.target.seat}` : `${d.kind}:obj:${d.target.objectId}`;
}

/**
 * The marks a drop on a permanent offers: attack it when it is a planeswalker,
 * block it when it is marked as attacking — both, and the player picks, for a
 * planeswalker that is itself attacking. Any other permanent takes a plain
 * arrow, to show something. The arrow's own sources offer nothing.
 */
export function markDropsOnObject(view: PlayerView, objectId: ObjectId, sources: readonly ObjectId[]): MarkDrop[] {
  if (sources.includes(objectId)) return [];
  const card = view.battlefield.find((o) => o.objectId === objectId);
  if (!card) return [];
  const out: MarkDrop[] = [];
  if (card.types.includes('Planeswalker')) out.push({ kind: 'attack', target: { kind: 'object', objectId } });
  if (markedAttackers(view.marks).has(objectId)) out.push({ kind: 'block', attacker: objectId });
  if (out.length === 0) out.push({ kind: 'point', target: { kind: 'object', objectId } });
  return out;
}

export function markDropOnSeat(view: PlayerView, seat: Seat): MarkDrop | null {
  const p = view.players[seat];
  return p && !p.lost ? { kind: 'attack', target: { kind: 'player', seat } } : null;
}

/** Whether a drop still makes sense against the latest view — its endpoint may have left meanwhile. */
export function markDropAlive(view: PlayerView, drop: MarkDrop): boolean {
  if (drop.kind === 'block') return view.battlefield.some((o) => o.objectId === drop.attacker) && markedAttackers(view.marks).has(drop.attacker);
  if (drop.target.kind === 'player') return markDropOnSeat(view, drop.target.seat) !== null;
  const id = drop.target.objectId;
  return view.battlefield.some((o) => o.objectId === id);
}

export function markSpecs(sources: readonly ObjectId[], drop: MarkDrop): MarkSpec[] {
  const target = drop.kind === 'block' ? { kind: 'object' as const, objectId: drop.attacker } : drop.target;
  return sources
    .filter((s) => !(target.kind === 'object' && target.objectId === s))
    .map((source) => ({ kind: drop.kind, source, target }));
}

/**
 * Drawing an existing arrow again rubs it out. For several at once: when all
 * of them already exist they all go, otherwise only the missing ones are drawn.
 */
export function markToggle(specs: readonly MarkSpec[], marks: readonly MarkSpec[]): { op: 'add' | 'remove'; marks: MarkSpec[] } | null {
  if (specs.length === 0) return null;
  const missing = specs.filter((s) => !marks.some((m) => sameMark(m, s)));
  return missing.length === 0 ? { op: 'remove', marks: [...specs] } : { op: 'add', marks: missing };
}

export const MARK_DROP_LABEL: Record<MarkDrop['kind'], string> = {
  get attack() { return tr("Atacar"); },
  get block() { return tr("Bloquear"); },
  get point() { return tr("Apontar"); },
};
