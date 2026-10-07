/** Seat-scoped, client-only facts. Views are used at arrival, never archived. */
import type { GameEvent, ObjectView, PlayerView, Seat, Target, Viewer } from '@mtg-runner/engine';
import type { ViewStep } from './protocol';
import type { PlaybackStep } from './animationQueue';
import { describeEvent } from '../ui/format';
import { eventSeat } from '../ui/logTurns';
import type { Fall } from './gameSummary';

export interface Fact {
  id: number;
  seq: number;
  /** Host sequence numbers restart after restore; epochs are client-only. */
  epoch: number;
  turn: number;
  seat: Seat | null;
  kind: GameEvent['type'] | 'gap' | 'rewind';
  text: string;
  undone?: boolean;
}
export interface FactTurn {
  id: number;
  number: number;
  active: Seat | null;
  name: string;
  complete: boolean;
  facts: readonly Fact[];
}
export interface NarrativeSnapshot {
  turns: readonly FactTurn[];
  raw: GameEvent[];
  seed: number | null;
}
interface Prepared {
  event: GameEvent;
  turn: number;
  active: Seat | null;
  name: string;
  fact: Fact | null;
}
interface RecordForViewer {
  snapshot: NarrativeSnapshot;
  previous: PlayerView | null;
  turn: number;
  active: Seat | null;
  prepared: Map<number, Prepared>;
  damageBeat: boolean;
  known: Map<number, { name: string; controller: Seat }>;
}
const empty = (): NarrativeSnapshot => ({ turns: [], raw: [], seed: null });

/** Never join a hidden object to a previously known cardId. */
export function visibleObjects(view: PlayerView | null): Map<number, ObjectView> {
  const objects = new Map<number, ObjectView>();
  if (!view) return objects;
  const add = (o: ObjectView | { hidden: true } | null) => {
    if (o && !('hidden' in o)) objects.set(o.objectId, o);
  };
  view.battlefield.forEach(add);
  view.stack.forEach((s) => add(s.spell));
  view.zones.forEach((z) => {
    [...z.hand, ...z.graveyard, ...z.exile, ...z.command].forEach(add);
    z.libraryRevealed.forEach(({ card }) => add(card));
  });
  return objects;
}

const zones: Record<string, string> = {
  library: 'biblioteca', hand: 'mão', battlefield: 'campo', graveyard: 'cemitério',
  exile: 'exílio', command: 'comando', stack: 'pilha',
};
const reasons: Record<string, string> = {
  destroy: 'destruída', sba: 'ação baseada no estado', exile: 'exilada', bounce: 'devolvida',
  sacrifice: 'sacrificada', commanderReturn: 'retorno do comandante', manual: 'manual',
  discard: 'descartada', mill: 'moída', search: 'busca', mulligan: 'mulligan',
};

/** Text is fixed to exactly what this observer knew at this step. */
export function resolveFact(e: GameEvent, view: PlayerView | null, previous: PlayerView | null,
  known: ReadonlyMap<number, { name: string; controller: Seat }> = new Map(),
): { text: string; seat: Seat | null } | null {
  const now = visibleObjects(view);
  const before = visibleObjects(previous?.viewer === view?.viewer ? previous : null);
  const object = (id: number) => now.get(id) ?? before.get(id) ?? known.get(id);
  const name = (id: number) => object(id)?.name ?? 'uma carta';
  const player = (seat: Seat) => view?.players[seat]?.name ?? previous?.players[seat]?.name ?? `Assento ${seat}`;
  const target = (t: Target) => t.kind === 'player' ? player(t.seat) : name(t.objectId);
  let text: string | null;
  let seat = eventSeat(e);
  switch (e.type) {
    case 'turnBegan': case 'stepBegan': case 'priorityPassed': case 'manaPaid':
    case 'manaEmptied': case 'combatEnded': case 'discarded': case 'milled':
      return null;
    case 'tapped':
      if (!e.manual) return null;
      seat = object(e.objectId)?.controller ?? null;
      text = `${name(e.objectId)} ${e.tapped ? 'é virada' : 'é desvirada'} (manual)`;
      break;
    case 'cardMoved': {
      // These have a named semantic event; don't narrate the same act twice.
      if (e.reason === 'play' || e.reason === 'cast' ||
          (e.from === 'stack' && ['resolve', 'counter', 'fizzle'].includes(e.reason))) return null;
      // A new hidden object must not inherit a name via a physical card ID.
      const card = now.get(e.newObjectId) ?? (e.oldObjectId === null ? undefined : before.get(e.oldObjectId) ?? known.get(e.oldObjectId));
      const label = card?.name ?? 'uma carta';
      if (e.reason === 'draw') {
        text = `${player(e.owner)} compra ${now.get(e.newObjectId)?.name ?? 'uma carta'}`;
        seat = e.owner;
      } else if (e.reason === 'token' && e.from === null) {
        text = `${player(e.controller)} cria a ficha ${label}`;
      } else {
        text = `${player(e.controller)}: ${label} ${e.ceased ? 'deixa o campo e deixa de existir' : `${e.from ? `sai de ${zones[e.from]} e ` : ''}vai para ${zones[e.to]}`}${reasons[e.reason] ? ` (${reasons[e.reason]})` : ''}`;
      }
      break;
    }
    case 'landPlayed': text = `${player(e.seat)} joga ${name(e.objectId)}`; break;
    case 'spellResolved': case 'abilityResolved':
      text = `${player(e.controller)}: ${e.name} resolve`; break;
    case 'unscriptedResolved':
      text = `${player(e.controller)}: ${e.name} resolve como papelão. Resolva manualmente`; break;
    case 'triggerPushed':
      text = `${player(e.controller)}: gatilho de ${e.name} — ${e.description}${e.targets.length ? ` → ${e.targets.map(target).join(', ')}` : ''}`; break;
    case 'attackersDeclared':
      if (!e.attackers.length) return null;
      text = `${player(e.seat)} ataca: ${e.attackers.map((a) => `${name(a.objectId)} → ${a.planeswalker === undefined ? player(a.defender) : name(a.planeswalker)}`).join('; ')}`; break;
    case 'blockersDeclared':
      if (!e.blockers.length) return null;
      text = `${player(e.seat)} bloqueia: ${e.blockers.map((b) => `${name(b.blocker)} → ${name(b.attacker)}`).join('; ')}`; break;
    case 'damageDealt':
      seat = e.source === null ? null : object(e.source)?.controller ?? null;
      text = `${seat === null ? '' : `${player(seat)}: `}${e.source === null ? 'Uma fonte' : name(e.source)} causa ${e.amount} de dano${e.combat ? ' de combate' : ''} a ${target(e.target)}${e.lifeAfter === undefined ? '' : ` (vida: ${e.lifeAfter})`}`; break;
    case 'revealed': {
      const visible = e.objectIds.flatMap((id) => now.get(id)?.name ? [now.get(id)!.name] : []);
      text = visible.length ? `Cartas reveladas: ${visible.join(', ')}` : `${e.objectIds.length} carta(s) reveladas`; break;
    }
    case 'attached': text = `${name(e.objectId)} ${e.to === null ? 'é desanexada' : `é anexada a ${name(e.to)}`}`; break;
    case 'controllerChanged': text = `${player(e.controller)} passa a controlar ${name(e.objectId)}`; break;
    case 'playPermissionChanged': text = e.seat === null ? `Permissão de jogar ${name(e.objectId)} removida` : `${player(e.seat)} pode jogar ${name(e.objectId)} de outra zona`; break;
    default: text = describeEvent(e, player, target);
  }
  if (!text) return null;
  if (seat === null && 'objectId' in e) seat = object(e.objectId)?.controller ?? null;
  if (seat === null && 'stackId' in e) seat = [...(view?.stack ?? []), ...(previous && previous.viewer === view?.viewer ? previous.stack : [])]
    .find((s) => s.stackId === e.stackId)?.controller ?? null;
  return { text: text.replace(/^=== /, '').replace(/^./u, (c) => c.toUpperCase()), seat };
}

export class NarrativeStore {
  private records = new Map<Viewer, RecordForViewer>();
  private viewer: Viewer = 0;
  private nextId = 1;
  private listeners = new Set<() => void>();
  private epoch = 0;
  private lastSeq = -1;
  private fallEvents = new Map<string, { epoch: number; seq: number; fall: Fall }>();
  private record(viewer = this.viewer): RecordForViewer {
    let r = this.records.get(viewer);
    if (!r) {
      r = { snapshot: empty(), previous: null, turn: 0, active: null, prepared: new Map(), damageBeat: false, known: new Map() };
      this.records.set(viewer, r);
    }
    return r;
  }
  subscribe = (fn: () => void) => { this.listeners.add(fn); return () => { this.listeners.delete(fn); }; };
  getSnapshot = () => this.record().snapshot;
  snapshotFor(viewer: Viewer) { return this.record(viewer).snapshot; }
  private emit() { for (const fn of this.listeners) fn(); }
  reset(viewer: Viewer) {
    this.records.clear(); this.fallEvents.clear(); this.epoch = 0; this.lastSeq = -1;
    this.viewer = viewer; this.record(); this.emit();
  }
  getFalls(): readonly Fall[] {
    const latest = new Map<Seat, Fall>();
    for (const { fall } of [...this.fallEvents.values()].sort((a, b) => a.epoch - b.epoch || a.seq - b.seq)) latest.set(fall.seat, fall);
    return [...latest.values()];
  }
  select(viewer: Viewer) {
    this.record().prepared.clear();
    this.record().previous = null;
    this.record().known.clear();
    this.viewer = viewer;
    this.record().previous = null;
    this.record().known.clear();
    this.emit();
  }
  /** Reprojection cancels unplayed steps; only the current safe view is retained. */
  replace(view: PlayerView, gap = false) {
    if (view.viewer !== this.viewer) this.select(view.viewer);
    // Resync catches the board up; already received, valid facts still count.
    if (gap) this.consume(this.pendingBefore(Infinity));
    const r = this.record();
    r.prepared.clear();
    r.previous = view;
    r.known.clear();
    for (const [id, o] of visibleObjects(view)) r.known.set(id, { name: o.name, controller: o.controller });
    r.turn = view.turn.number;
    r.active = view.turn.active;
    r.damageBeat = false;
    if (gap) this.notice('gap', 'Histórico parcial: este intervalo não foi recebido', view);
  }
  prepare(steps: readonly ViewStep[], final: PlayerView, soloSeat?: Seat): PlaybackStep[] {
    if (final.viewer !== this.viewer) this.select(final.viewer);
    if (steps.length && steps[0]!.seq <= this.lastSeq) {
      this.epoch++;
      this.lastSeq = -1;
      for (const r of this.records.values()) r.prepared.clear();
    }
    const r = this.record();
    return steps.map((s) => {
      this.lastSeq = Math.max(this.lastSeq, s.seq);
      const e = s.event;
      const view = s.view ?? r.previous;
      if (e.type === 'turnBegan') { r.turn = e.turn; r.active = e.active; }
      else if (view) { r.turn = view.turn.number; r.active = view.turn.active; }
      if (e.type === 'stepBegan' || e.type === 'spellResolved' || e.type === 'abilityResolved' || e.type === 'spellCast') r.damageBeat = false;
      const line = resolveFact(e, view, r.previous, r.known);
      for (const [id, o] of visibleObjects(view)) r.known.set(id, { name: o.name, controller: o.controller });
      r.prepared.set(s.seq, {
        event: e, turn: r.turn, active: r.active,
        name: r.active === null ? '' : view?.players[r.active]?.name ?? final.players[r.active]?.name ?? `Assento ${r.active}`,
        fact: line ? { id: this.nextId++, seq: s.seq, epoch: this.epoch, turn: r.turn, kind: e.type, ...line } : null,
      });
      let holdMs: number | undefined;
      if (soloSeat !== undefined && r.turn > 0 && r.active !== soloSeat) {
        if (e.type === 'spellCast' || (e.type === 'attackersDeclared' && e.attackers.length)) holdMs = 800;
        if (e.type === 'damageDealt' && !r.damageBeat) { holdMs = 800; r.damageBeat = true; }
      }
      if (s.view) r.previous = s.view;
      return holdMs === undefined ? s : { ...s, holdMs };
    });
  }
  consume(steps: readonly ViewStep[]): { event: GameEvent; turn: number }[] {
    const r = this.record();
    const turns = [...r.snapshot.turns];
    const raw = [...r.snapshot.raw];
    let seed = r.snapshot.seed;
    const consumed: { event: GameEvent; turn: number }[] = [];
    for (const s of steps) {
      const p = r.prepared.get(s.seq);
      if (!p) continue;
      r.prepared.delete(s.seq);
      consumed.push({ event: p.event, turn: p.turn });
      raw.push(p.event);
      if (p.event.type === 'playerLost') this.fallEvents.set(`${this.epoch}:${s.seq}`, {
        epoch: this.epoch, seq: s.seq, fall: { seat: p.event.seat, turn: p.turn, reason: p.event.reason },
      });
      if (p.event.type === 'gameStarted') seed = p.event.seed;
      let t = turns.at(-1);
      if (!t || t.number !== p.turn) {
        if (t) turns[turns.length - 1] = { ...t, complete: true };
        t = { id: this.nextId++, number: p.turn, active: p.active, name: p.name, complete: false, facts: [] };
        turns.push(t);
      }
      if (p.fact || p.event.type === 'gameEnded') turns[turns.length - 1] = {
        ...t, facts: p.fact ? [...t.facts, p.fact] : t.facts, complete: t.complete || p.event.type === 'gameEnded',
      };
    }
    if (consumed.length) {
      r.snapshot = { turns, raw: raw.slice(-200), seed };
      this.emit();
    }
    return consumed;
  }
  rewind(to: number, by: Seat) {
    const actor = this.record().previous?.players[by]?.name ?? `Assento ${by}`;
    // The board may still be behind the host's rewind anchor. Preserve the
    // unpainted prefix that remains true, and discard only the invalid suffix.
    this.consume(this.pendingBefore(to));
    for (const [key, e] of this.fallEvents) if (e.epoch === this.epoch && e.seq >= to) this.fallEvents.delete(key);
    // All observer archives reflect the same undo, with their own safe text.
    for (const r of this.records.values()) {
      r.prepared.clear();
      r.previous = null;
      r.known.clear();
      r.snapshot = { ...r.snapshot, turns: r.snapshot.turns.map((t) => ({
        ...t, facts: t.facts.map((f) => f.epoch === this.epoch && f.seq >= to ? { ...f, undone: true } : f),
      })) };
    }
    this.notice('rewind', `${actor} voltou a fita`, null);
  }
  private pendingBefore(seq: number): ViewStep[] {
    return [...this.record().prepared.entries()].filter(([n]) => n < seq)
      .sort(([a], [b]) => a - b).map(([n, p]) => ({ seq: n, event: p.event }));
  }
  private notice(kind: 'gap' | 'rewind', text: string, view: PlayerView | null) {
    const r = this.record();
    const turns = [...r.snapshot.turns];
    let t = turns.at(-1);
    if (!t || (view && t.number !== view.turn.number)) {
      if (t) turns[turns.length - 1] = { ...t, complete: true };
      t = { id: this.nextId++, number: view?.turn.number ?? r.turn, active: view?.turn.active ?? r.active,
        name: view ? view.players[view.turn.active]?.name ?? '' : '', complete: false, facts: [] };
      turns.push(t);
    }
    const fact: Fact = { id: this.nextId++, seq: -1, epoch: this.epoch, turn: t.number, seat: null, kind, text };
    turns[turns.length - 1] = { ...t, facts: [...t.facts, fact] };
    r.snapshot = { ...r.snapshot, turns };
    this.emit();
  }
}

/** Bounded annex, never a replay or a copy of the entire game. */
export function narrativeDiagnostics(snapshot: NarrativeSnapshot): string[] {
  const lines: string[] = [];
  for (let t = snapshot.turns.length - 1; t >= 0 && lines.length < 40; t--) {
    const turn = snapshot.turns[t]!;
    for (let i = turn.facts.length - 1; i >= 0 && lines.length < 40; i--) {
      const f = turn.facts[i]!;
      lines.push(`Turno ${f.turn}: ${f.undone ? '[Desfeito] ' : ''}${f.text}`);
    }
  }
  return lines.reverse();
}
