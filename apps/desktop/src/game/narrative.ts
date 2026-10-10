/** Seat-scoped, client-only facts. Views are used at arrival, never archived. */
import type { CardDefinition, GameEvent, ObjectView, PlayerView, Seat, Target, Viewer, Zone } from '@mtg-runner/engine';
import type { ViewStep } from './protocol';
import { describeEvent } from '../ui/format';
import { describeModifier } from '../ui/statusItems';
import { eventSeat } from '../ui/logTurns';
import type { Fall } from './gameSummary';

/** A card the observer could see when the fact was written — enough to open its detail later. */
export interface FactCard {
  name: string;
  oracleId: string;
  printId?: string;
  faceIndex: number;
}

export type FactSpan =
  | { kind: 'text'; text: string }
  | { kind: 'card'; text: string; card: FactCard };

/** What a reveal showed this observer — the gallery (RevealSheet) reads this, not the text. */
export interface FactReveal {
  by: Seat;
  /** only the cards this observer could see, with where each was revealed from */
  cards: (FactCard & { zone: Zone })[];
  /** revealed cards this observer was not shown (a reveal to another seat) */
  hidden: number;
  to: Seat[] | 'all';
  until: 'endOfTurn' | null;
  /** every card in the revealer's hand, as far as this observer can count */
  wholeHand: boolean;
}

export interface Fact {
  id: number;
  seq: number;
  /** Host sequence numbers restart after restore; epochs are client-only. */
  epoch: number;
  turn: number;
  seat: Seat | null;
  kind: GameEvent['type'] | 'gap' | 'rewind';
  text: string;
  /** When set, the UI can link card names; `text` stays the searchable plain form. */
  spans?: readonly FactSpan[];
  /** set on `kind === 'revealed'` */
  reveal?: FactReveal;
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
  /** Oracle defs seen while writing facts — history hover must not depend on today's board. */
  defs: Record<string, CardDefinition>;
}
interface KnownCard {
  name: string;
  controller: Seat;
  oracleId: string;
  printId?: string;
  faceIndex: number;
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
  known: Map<number, KnownCard>;
  defs: Record<string, CardDefinition>;
}
const empty = (): NarrativeSnapshot => ({ turns: [], raw: [], seed: null, defs: {} });

function factCard(o: ObjectView | KnownCard): FactCard {
  return {
    name: o.name,
    oracleId: o.oracleId,
    ...(o.printId ? { printId: o.printId } : {}),
    faceIndex: o.faceIndex,
  };
}

/** Build plain text + spans from interleaved strings and card refs. */
export function factLine(parts: ReadonlyArray<string | FactCard>): { text: string; spans: FactSpan[] } {
  const spans: FactSpan[] = [];
  let text = '';
  for (const part of parts) {
    if (typeof part === 'string') {
      if (!part) continue;
      text += part;
      const last = spans.at(-1);
      if (last?.kind === 'text') last.text += part;
      else spans.push({ kind: 'text', text: part });
    } else {
      text += part.name;
      spans.push({ kind: 'card', text: part.name, card: part });
    }
  }
  return { text, spans };
}

function rememberDefs(into: Record<string, CardDefinition>, view: PlayerView | null): void {
  if (!view) return;
  for (const [id, def] of Object.entries(view.defs)) into[id] = def;
}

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

/** Every card in the revealer's hand, as far as this view can count (placeholders keep their objectId). */
export function revealsWholeHand(e: Extract<GameEvent, { type: 'revealed' }>, view: PlayerView | null): boolean {
  const hand = view?.zones[e.by]?.hand.map((c) => c.objectId) ?? [];
  return hand.length > 0 && hand.length === e.objectIds.length && e.objectIds.every((id) => hand.includes(id));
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
  known: ReadonlyMap<number, KnownCard> = new Map(),
): { text: string; spans: FactSpan[]; seat: Seat | null; reveal?: FactReveal } | null {
  const now = visibleObjects(view);
  const before = visibleObjects(previous?.viewer === view?.viewer ? previous : null);
  const object = (id: number) => now.get(id) ?? before.get(id) ?? known.get(id);
  const cardOf = (id: number): FactCard | null => {
    const o = object(id);
    return o ? factCard(o) : null;
  };
  const named = (label: string, id?: number | null): string | FactCard => {
    if (id != null) {
      const c = cardOf(id);
      if (c) return c;
    }
    for (const o of [...now.values(), ...before.values()]) {
      if (o.name === label) return factCard(o);
    }
    for (const o of known.values()) {
      if (o.name === label) return factCard(o);
    }
    if (view) {
      for (const def of Object.values(view.defs)) {
        for (let i = 0; i < def.faces.length; i++) {
          if (def.faces[i]?.name === label || def.name === label) {
            return { name: label, oracleId: def.oracleId, faceIndex: i };
          }
        }
      }
    }
    return label;
  };
  const labelOf = (id: number): string | FactCard => cardOf(id) ?? object(id)?.name ?? 'uma carta';
  const player = (seat: Seat) => view?.players[seat]?.name ?? previous?.players[seat]?.name ?? `Assento ${seat}`;
  const target = (t: Target): string | FactCard => (t.kind === 'player' ? player(t.seat) : labelOf(t.objectId));
  const targetName = (t: Target) => {
    const part = target(t);
    return typeof part === 'string' ? part : part.name;
  };
  let built: { text: string; spans: FactSpan[] } | null;
  let reveal: FactReveal | undefined;
  let seat = eventSeat(e);
  switch (e.type) {
    case 'turnBegan': case 'stepBegan': case 'priorityPassed': case 'manaPaid':
    case 'manaEmptied': case 'combatEnded': case 'discarded': case 'milled':
      return null;
    case 'tapped':
      if (!e.manual) return null;
      seat = object(e.objectId)?.controller ?? null;
      built = factLine([labelOf(e.objectId), e.tapped ? ' é virada (manual)' : ' é desvirada (manual)']);
      break;
    case 'cardMoved': {
      // These have a named semantic event; don't narrate the same act twice.
      if (e.reason === 'play' || e.reason === 'cast' ||
          (e.from === 'stack' && ['resolve', 'counter', 'fizzle'].includes(e.reason))) return null;
      // A new hidden object must not inherit a name via a physical card ID.
      const card = now.get(e.newObjectId) ?? (e.oldObjectId === null ? undefined : before.get(e.oldObjectId) ?? known.get(e.oldObjectId));
      const label: string | FactCard = card ? factCard(card) : 'uma carta';
      if (e.reason === 'draw') {
        const drawn = now.get(e.newObjectId);
        built = factLine([`${player(e.owner)} compra `, drawn ? factCard(drawn) : 'uma carta']);
        seat = e.owner;
      } else if (e.reason === 'token' && e.from === null) {
        built = factLine([`${player(e.controller)} cria a ficha `, label]);
      } else {
        built = factLine([
          `${player(e.controller)}: `, label, ' ',
          e.ceased
            ? 'deixa o campo e deixa de existir'
            : `${e.from ? `sai de ${zones[e.from]} e ` : ''}vai para ${zones[e.to]}`,
          reasons[e.reason] ? ` (${reasons[e.reason]})` : '',
        ]);
      }
      break;
    }
    case 'landPlayed':
      built = factLine([`${player(e.seat)} joga `, labelOf(e.objectId)]);
      break;
    case 'spellCast':
      built = factLine([
        `${player(e.seat)} conjura `, named(e.name, e.objectId),
        e.modeLabels?.length ? ` (${e.modeLabels.join(' + ')})` : '',
        ...e.targets.flatMap((t, i) => [i === 0 ? ' → ' : ', ', target(t)]),
      ]);
      break;
    case 'abilityActivated':
      built = factLine([
        `${player(e.seat)} ativa `, named(e.name, e.objectId),
        ...e.targets.flatMap((t, i) => [i === 0 ? ' → ' : ', ', target(t)]),
      ]);
      break;
    case 'spellResolved': case 'abilityResolved':
      built = factLine([`${player(e.controller)}: `, named(e.name), ' resolve']);
      break;
    case 'unscriptedResolved':
      built = factLine([`${player(e.controller)}: `, named(e.name), ' resolve como papelão. Resolva manualmente']);
      break;
    case 'spellFizzled':
      built = factLine([named(e.name), ' é anulada (alvo ilegal)']);
      break;
    case 'spellCountered':
      built = factLine([named(e.name), ' é anulada']);
      break;
    case 'triggerPushed':
      built = factLine([
        `${player(e.controller)}: gatilho de `, named(e.name, e.sourceObjectId),
        ` — ${e.description}`,
        ...e.targets.flatMap((t, i) => [i === 0 ? ' → ' : ', ', target(t)]),
      ]);
      break;
    case 'attackersDeclared': {
      if (!e.attackers.length) return null;
      const parts: Array<string | FactCard> = [`${player(e.seat)} ataca: `];
      e.attackers.forEach((a, i) => {
        if (i) parts.push('; ');
        parts.push(labelOf(a.objectId), ' → ', a.planeswalker === undefined ? player(a.defender) : labelOf(a.planeswalker));
      });
      built = factLine(parts);
      break;
    }
    case 'blockersDeclared': {
      if (!e.blockers.length) return null;
      const parts: Array<string | FactCard> = [`${player(e.seat)} bloqueia: `];
      e.blockers.forEach((b, i) => {
        if (i) parts.push('; ');
        parts.push(labelOf(b.blocker), ' → ', labelOf(b.attacker));
      });
      built = factLine(parts);
      break;
    }
    case 'damageDealt': {
      seat = e.source === null ? null : object(e.source)?.controller ?? null;
      built = factLine([
        seat === null ? '' : `${player(seat)}: `,
        e.source === null ? 'Uma fonte' : labelOf(e.source),
        ` causa ${e.amount} de dano${e.combat ? ' de combate' : ''} a `,
        target(e.target),
        e.lifeAfter === undefined ? '' : ` (vida: ${e.lifeAfter})`,
      ]);
      break;
    }
    case 'revealed': {
      const shown = e.objectIds.flatMap((id) => {
        const o = now.get(id);
        return o?.name ? [o] : [];
      });
      const cards = shown.map((o) => ({ ...factCard(o), zone: o.zone as Zone }));
      const wholeHand = revealsWholeHand(e, view);
      reveal = { by: e.by, cards, hidden: e.objectIds.length - cards.length, to: e.to, until: e.until, wholeHand };
      const toWhom = e.to === 'all' ? '' : ` a ${e.to.map((s) => (s === view?.viewer ? 'você' : player(s))).join(', ')}`;
      const count = (n: number) => (n === 1 ? '1 carta' : `${n} cartas`);
      const what = wholeHand
        ? ' a mão'
        : cards.length && cards.every((c) => c.zone === 'library')
          ? cards.length === 1 ? ' o topo do grimório' : ` ${count(cards.length)} do topo do grimório`
          : '';
      const who = `${player(e.by)} revelou`;
      built = cards.length
        ? factLine([`${who}${what}${toWhom}: `, ...shown.flatMap((o, i) => (i ? [', ', factCard(o)] : [factCard(o)]))])
        : factLine([`${who}${wholeHand ? ` a mão (${count(e.objectIds.length)})` : ` ${count(e.objectIds.length)}`}${toWhom}`]);
      break;
    }
    case 'attached':
      built = e.to === null
        ? factLine([labelOf(e.objectId), ' é desanexada'])
        : factLine([labelOf(e.objectId), ' é anexada a ', labelOf(e.to)]);
      break;
    case 'controllerChanged':
      built = factLine([`${player(e.controller)} passa a controlar `, labelOf(e.objectId)]);
      break;
    case 'playPermissionChanged':
      built = e.seat === null
        ? factLine(['Permissão de jogar ', labelOf(e.objectId), ' removida'])
        : factLine([`${player(e.seat)} pode jogar `, labelOf(e.objectId), ' de outra zona']);
      break;
    case 'countersChanged':
      built = factLine([
        labelOf(e.objectId),
        `: ${e.counter} ${e.delta > 0 ? '+' : ''}${e.delta} (total ${e.total})`,
      ]);
      break;
    case 'modifierAdded':
      built = factLine([labelOf(e.objectId), ` ganha ${describeModifier(e.modifier)}`]);
      break;
    case 'transformed':
      built = factLine(['Transforma: ', named(e.name)]);
      break;
    case 'marksAdded': {
      // table arrows: "A marca: Urso → Bia; Lobo bloqueia Urso"
      const parts: Array<string | FactCard> = [`${player(e.by)} marca: `];
      e.marks.forEach((m, i) => {
        if (i) parts.push('; ');
        parts.push(labelOf(m.source), m.kind === 'attack' ? ' ataca ' : ' bloqueia ', target(m.target));
      });
      built = factLine(parts);
      break;
    }
    default: {
      const text = describeEvent(e, player, targetName);
      built = text ? factLine([text]) : null;
    }
  }
  if (!built) return null;
  if (seat === null && 'objectId' in e) seat = object(e.objectId)?.controller ?? null;
  if (seat === null && 'stackId' in e) seat = [...(view?.stack ?? []), ...(previous && previous.viewer === view?.viewer ? previous.stack : [])]
    .find((s) => s.stackId === e.stackId)?.controller ?? null;
  let { text, spans } = built;
  text = text.replace(/^=== /, '');
  if (spans[0]?.kind === 'text' && spans[0].text.startsWith('=== ')) {
    spans = [{ kind: 'text', text: spans[0].text.slice(4) }, ...spans.slice(1)];
  }
  text = text.replace(/^./u, (c) => c.toUpperCase());
  if (spans[0]) {
    const first = spans[0];
    const capped = first.text.replace(/^./u, (c) => c.toUpperCase());
    spans = first.kind === 'text'
      ? [{ kind: 'text', text: capped }, ...spans.slice(1)]
      : [{ kind: 'card', text: capped, card: first.card }, ...spans.slice(1)];
  }
  return reveal ? { text, spans, seat, reveal } : { text, spans, seat };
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
      r = { snapshot: empty(), previous: null, turn: 0, active: null, prepared: new Map(), known: new Map(), defs: {} };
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
    rememberDefs(r.defs, view);
    for (const [id, o] of visibleObjects(view)) {
      r.known.set(id, { name: o.name, controller: o.controller, oracleId: o.oracleId, ...(o.printId ? { printId: o.printId } : {}), faceIndex: o.faceIndex });
    }
    r.turn = view.turn.number;
    r.active = view.turn.active;
    if (gap) this.notice('gap', 'Histórico parcial: este intervalo não foi recebido', view);
    else {
      r.snapshot = { ...r.snapshot, defs: { ...r.defs } };
      this.emit();
    }
  }
  /** Resolves each step's fact at arrival; how long each one plays is pacing.ts's call. */
  prepare(steps: readonly ViewStep[], final: PlayerView): void {
    if (final.viewer !== this.viewer) this.select(final.viewer);
    if (steps.length && steps[0]!.seq <= this.lastSeq) {
      this.epoch++;
      this.lastSeq = -1;
      for (const r of this.records.values()) r.prepared.clear();
    }
    const r = this.record();
    rememberDefs(r.defs, final);
    for (const s of steps) {
      this.lastSeq = Math.max(this.lastSeq, s.seq);
      const e = s.event;
      const view = s.view ?? r.previous;
      rememberDefs(r.defs, view);
      if (e.type === 'turnBegan') { r.turn = e.turn; r.active = e.active; }
      else if (view) { r.turn = view.turn.number; r.active = view.turn.active; }
      const line = resolveFact(e, view, r.previous, r.known);
      for (const [id, o] of visibleObjects(view)) {
        r.known.set(id, { name: o.name, controller: o.controller, oracleId: o.oracleId, ...(o.printId ? { printId: o.printId } : {}), faceIndex: o.faceIndex });
      }
      r.prepared.set(s.seq, {
        event: e, turn: r.turn, active: r.active,
        name: r.active === null ? '' : view?.players[r.active]?.name ?? final.players[r.active]?.name ?? `Assento ${r.active}`,
        fact: line ? { id: this.nextId++, seq: s.seq, epoch: this.epoch, turn: r.turn, kind: e.type, ...line } : null,
      });
      if (s.view) r.previous = s.view;
    }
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
      r.snapshot = { turns, raw: raw.slice(-200), seed, defs: { ...r.defs } };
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
    rememberDefs(r.defs, view);
    const turns = [...r.snapshot.turns];
    let t = turns.at(-1);
    if (!t || (view && t.number !== view.turn.number)) {
      if (t) turns[turns.length - 1] = { ...t, complete: true };
      t = { id: this.nextId++, number: view?.turn.number ?? r.turn, active: view?.turn.active ?? r.active,
        name: view ? view.players[view.turn.active]?.name ?? '' : '', complete: false, facts: [] };
      turns.push(t);
    }
    const fact: Fact = { id: this.nextId++, seq: -1, epoch: this.epoch, turn: t.number, seat: null, kind, text, spans: [{ kind: 'text', text }] };
    turns[turns.length - 1] = { ...t, facts: [...t.facts, fact] };
    r.snapshot = { ...r.snapshot, turns, defs: { ...r.defs } };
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
