/**
 * Table mode arrows (`GameState.marks`): who a player says is attacking whom,
 * who blocks, and plain arrows from any permanent to any other, to show. Pure bookkeeping — no damage, priority, trigger, SBA or tap
 * ever reads them. The host owns the list; clients send explicit add/remove
 * operations, never a copy of the whole list, so two seats drawing at once
 * never overwrite each other.
 */
import type { MarkSpec } from './actions';
import type { GameState, TableMark, Target } from './state';
import type { ObjectId, Seat } from './ids';
import type { Ctx } from './ctx';

function sameTarget(a: Target, b: Target): boolean {
  return a.kind === 'player' ? b.kind === 'player' && a.seat === b.seat : b.kind === 'object' && a.objectId === b.objectId;
}

/** Marks are identified by kind/source/target — the author is not part of it. */
export function sameMark(a: MarkSpec, b: MarkSpec): boolean {
  return a.kind === b.kind && a.source === b.source && sameTarget(a.target, b.target);
}

/** Permanents some attack mark starts from. */
export function markedAttackers(marks: readonly MarkSpec[]): Set<ObjectId> {
  return new Set(marks.filter((m) => m.kind === 'attack').map((m) => m.source));
}

function onBattlefield(state: GameState, id: ObjectId): boolean {
  return state.objects[id]?.zone === 'battlefield';
}

/**
 * Validates and adds `specs` for `by`. The target is the gesture's drop: if it
 * is gone, the whole request is refused. A source that left the table is
 * skipped and reported. A source keeps one attack: marking another replaces it.
 */
export function addMarks(ctx: Ctx, by: Seat, specs: MarkSpec[]): void {
  if (!Array.isArray(specs) || specs.length === 0) throw new Error('no marks to add');
  const state = ctx.state;
  const attackers = markedAttackers(state.marks);
  const fresh: TableMark[] = [];
  const skipped: ObjectId[] = [];
  for (const spec of specs) {
    if (spec.kind !== 'attack' && spec.kind !== 'block' && spec.kind !== 'point') throw new Error(`unknown mark ${String(spec.kind)}`);
    const t = spec.target;
    if (t.kind === 'player') {
      if (spec.kind === 'block') throw new Error('a block does not point at a player');
      const p = state.players[t.seat];
      if (!p || p.lost) throw new Error('that player is not at the table');
    } else if (t.kind === 'object') {
      if (!onBattlefield(state, t.objectId)) throw new Error('the target left the table');
      if (spec.kind === 'block' && !attackers.has(t.objectId)) throw new Error('that permanent is not marked as attacking');
    } else throw new Error('unknown mark target');
    if (!onBattlefield(state, spec.source)) {
      skipped.push(spec.source);
      continue;
    }
    if (t.kind === 'object' && t.objectId === spec.source) continue;
    if (state.marks.some((m) => sameMark(m, spec)) || fresh.some((m) => sameMark(m, spec))) continue;
    // one attack per source: the latest drawn wins, within this request too
    for (let i = fresh.length - 1; i >= 0; i--) if (spec.kind === 'attack' && fresh[i]!.kind === 'attack' && fresh[i]!.source === spec.source) fresh.splice(i, 1);
    fresh.push({ kind: spec.kind, source: spec.source, target: t, by });
  }
  if (fresh.length === 0) {
    if (skipped.length === specs.length) throw new Error('every marked permanent left the table');
    return;
  }
  const replaced = state.marks.filter((m) => m.kind === 'attack' && fresh.some((f) => f.kind === 'attack' && f.source === m.source));
  if (replaced.length) {
    ctx.emit({ type: 'marksRemoved', by, marks: replaced }, (d) => {
      d.marks = d.marks.filter((m) => !replaced.some((r) => sameMark(r, m)));
    });
  }
  ctx.emit({ type: 'marksAdded', by, marks: fresh, ...(skipped.length ? { skipped } : {}) }, (d) => {
    d.marks.push(...fresh);
  });
}

/** Removes the marks in `specs` that exist, plus the blocks left pointing at a source no longer attacking. */
export function removeMarks(ctx: Ctx, by: Seat, specs: MarkSpec[]): void {
  if (!Array.isArray(specs) || specs.length === 0) throw new Error('no marks to remove');
  const gone = ctx.state.marks.filter((m) => specs.some((s) => sameMark(s, m)));
  if (gone.length === 0) return;
  const left = ctx.state.marks.filter((m) => !gone.includes(m));
  const orphans = orphanBlocks(left);
  const removed = [...gone, ...orphans];
  ctx.emit({ type: 'marksRemoved', by, marks: removed }, (d) => {
    d.marks = d.marks.filter((m) => !removed.some((r) => sameMark(r, m)));
  });
}

/**
 * A seat clears only the arrows it drew (plus the blocks left pointing at an
 * attack of its that went), never another seat's. The host (`null`) wipes them all.
 */
export function clearMarks(ctx: Ctx, by: Seat | null): void {
  if (by !== null) {
    const own = ctx.state.marks.filter((m) => m.by === by);
    if (own.length === 0) return;
    const removed = [...own, ...orphanBlocks(ctx.state.marks.filter((m) => !own.includes(m)))];
    ctx.emit({ type: 'marksRemoved', by, marks: removed }, (d) => {
      d.marks = d.marks.filter((m) => !removed.some((r) => sameMark(r, m)));
    });
    return;
  }
  const count = ctx.state.marks.length;
  if (count === 0) return;
  ctx.emit({ type: 'marksCleared', by, count }, (d) => {
    d.marks = [];
  });
}

function orphanBlocks(marks: readonly TableMark[]): TableMark[] {
  const attackers = markedAttackers(marks);
  return marks.filter((m) => m.kind === 'block' && m.target.kind === 'object' && !attackers.has(m.target.objectId));
}

/**
 * Drops marks whose endpoints are gone: a permanent that left the battlefield
 * (a returning card is a new object and gets none back), an attack on a seat
 * that left the game, a block on a permanent no longer marked as attacking.
 * Once the game is over every mark goes, without an event (none fires then).
 */
export function pruneMarks(ctx: Ctx): void {
  const state = ctx.state;
  if (state.marks.length === 0) return;
  if (state.over) {
    ctx.set((d) => {
      d.marks = [];
    });
    return;
  }
  const alive = (m: TableMark) =>
    onBattlefield(state, m.source) &&
    (m.target.kind === 'player' ? !state.players[m.target.seat]?.lost : onBattlefield(state, m.target.objectId));
  const kept = state.marks.filter(alive);
  const orphans = orphanBlocks(kept);
  const left = kept.filter((m) => !orphans.includes(m));
  if (left.length === state.marks.length) return;
  const removed = state.marks.filter((m) => !left.includes(m));
  ctx.emit({ type: 'marksRemoved', by: null, marks: removed }, (d) => {
    d.marks = d.marks.filter((m) => !removed.some((r) => sameMark(r, m)));
  });
}
