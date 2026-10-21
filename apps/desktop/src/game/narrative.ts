import { tr } from '../i18n';
import { withLanguage, type Language, type MessageDescriptor } from '../i18n';
/** Seat-scoped, client-only facts. Views are used at arrival, never archived. */
import { FACE_DOWN_ORACLE, type CardDefinition, type GameEvent, type ObjectView, type PlayerView, type Seat, type Target, type Viewer, type Zone } from '@mtg-runner/engine';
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
  translations?: Record<Language, { text: string; spans?: readonly FactSpan[] }>;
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
  /** a grouped line ("Ana compra 12 cartas"): the cards this observer saw, behind "ver" */
  cards?: readonly FactCard[];
  undone?: boolean;
}
/** One seat while this observer was away from the tab. */
export interface AwaySeat {
  seat: Seat;
  name: string;
  lifeBefore: number;
  lifeAfter: number;
  /** put onto the battlefield, as far as this observer could see */
  played: FactCard[];
  /** put onto the battlefield without a name this observer could see */
  hidden: number;
}
/** "Enquanto você estava fora": what changed while the tab was in the background. */
export interface AwaySummary {
  id: number;
  awayMs: number;
  /** turns that began meanwhile, in order */
  turns: { number: number; name: string }[];
  seats: AwaySeat[];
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
  /** Oracle defs seen while writing facts — history hover must not depend on today's board. */
  defs: Record<string, CardDefinition>;
  /** set on return to the tab after `AWAY_MS` or more, until dismissed */
  away?: AwaySummary;
}
/** Shorter absences are a glance at Discord: nothing to sum up. */
export const AWAY_MS = 30_000;
interface Absence {
  since: number;
  before: PlayerView | null;
  turns: { number: number; name: string }[];
  played: Map<Seat, { cards: FactCard[]; hidden: number }>;
}
/** A run of steps folded into one line while `prepare` walks a burst. */
type Group =
  | { kind: 'draw'; head: number; owner: Seat; count: number; cards: FactCard[] }
  | { kind: 'search'; head: number; seat: Seat; player: Seat; found: number; moved: { to: Zone; card: FactCard | null }[]; shuffled: boolean;
    /** found cards put back on top or at the bottom, after the shuffle */
    top: number; bottom: number };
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
const empty = (): NarrativeSnapshot => ({ turns: [], raw: [], defs: {} });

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
  get library() { return tr("biblioteca"); }, get hand() { return tr("mão"); }, get battlefield() { return tr("campo"); }, get graveyard() { return tr("cemitério"); },
  get exile() { return tr("exílio"); }, get command() { return tr("comando"); }, get stack() { return tr("pilha"); },
};
const reasons: Record<string, string> = {
  get destroy() { return tr("destruída"); }, get sba() { return tr("ação baseada no estado"); }, get exile() { return tr("exilada"); }, get bounce() { return tr("devolvida"); },
  get sacrifice() { return tr("sacrificada"); }, get commanderReturn() { return tr("retorno do comandante"); },
  get discard() { return tr("descartada"); }, get mill() { return tr("moída"); }, get search() { return tr("busca"); }, mulligan: 'mulligan',
};

/** Text is fixed to exactly what this observer knew at this step. */
export function resolveFact(e: GameEvent, view: PlayerView | null, previous: PlayerView | null,
  known: ReadonlyMap<number, KnownCard> = new Map(), language: Language = 'pt-BR',
): { text: string; spans: FactSpan[]; seat: Seat | null; reveal?: FactReveal } | null {
  return withLanguage(language, () => resolveFactInLanguage(e, view, previous, known));
}

function resolveFactInLanguage(e: GameEvent, view: PlayerView | null, previous: PlayerView | null,
  known: ReadonlyMap<number, KnownCard> = new Map(),
): { text: string; spans: FactSpan[]; seat: Seat | null; reveal?: FactReveal } | null {
  const now = visibleObjects(view);
  const before = visibleObjects(previous?.viewer === view?.viewer ? previous : null);
  const object = (id: number) => now.get(id) ?? before.get(id) ?? known.get(id);
  // a face-down permanent this seat may not look at: no card to link, only what it is
  const faceHidden = (o: ObjectView | KnownCard | undefined) => o?.oracleId === FACE_DOWN_ORACLE;
  const cardOf = (id: number): FactCard | null => {
    const o = object(id);
    return o && !faceHidden(o) ? factCard(o) : null;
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
  const labelOf = (id: number): string | FactCard =>
    cardOf(id) ?? (faceHidden(object(id)) ? tr("uma carta virada para baixo") : object(id)?.name) ?? tr("uma carta");
  const player = (seat: Seat) => view?.players[seat]?.name ?? previous?.players[seat]?.name ?? tr("Assento {0}", [seat]);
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
      built = factLine([labelOf(e.objectId), e.tapped ? tr(" é virada") : tr(" é desvirada")]);
      break;
    case 'cardMoved': {
      // These have a named semantic event; don't narrate the same act twice.
      if (e.reason === 'play' || e.reason === 'cast' ||
          (e.from === 'stack' && ['resolve', 'counter', 'fizzle'].includes(e.reason))) return null;
      // A new hidden object must not inherit a name via a physical card ID.
      const card = now.get(e.newObjectId) ?? (e.oldObjectId === null ? undefined : before.get(e.oldObjectId) ?? known.get(e.oldObjectId));
      const label: string | FactCard = !card ? tr("uma carta") : faceHidden(card) ? tr("uma carta virada para baixo") : factCard(card);
      if (e.reason === 'draw') {
        const drawn = now.get(e.newObjectId);
        built = factLine([tr("{0} compra ", [player(e.owner)]), drawn ? factCard(drawn) : tr("uma carta")]);
        seat = e.owner;
      } else if (e.reason === 'token' && e.from === null) {
        built = factLine([tr("{0} cria a ficha ", [player(e.controller)]), label]);
      } else {
        built = factLine([
          `${player(e.controller)}: `, label, ' ',
          e.ceased
            ? tr("deixa o campo e deixa de existir")
            : tr("{0}vai para {1}", [e.from ? tr("sai de {0} e ", [zones[e.from]]) : '', zones[e.to]]),
          e.faceDown && e.to === 'battlefield' && !faceHidden(card) ? tr(" virada para baixo") : '',
          reasons[e.reason] ? ` (${reasons[e.reason]})` : '',
        ]);
      }
      break;
    }
    case 'landPlayed':
      built = factLine([tr("{0} joga ", [player(e.seat)]), labelOf(e.objectId)]);
      break;
    case 'spellCast':
      built = factLine([
        tr("{0} conjura ", [player(e.seat)]), named(e.name, e.objectId),
        e.modeLabels?.length ? ` (${e.modeLabels.join(' + ')})` : '',
        ...e.targets.flatMap((t, i) => [i === 0 ? ' → ' : ', ', target(t)]),
      ]);
      break;
    case 'abilityActivated':
      built = factLine([
        tr("{0} ativa ", [player(e.seat)]), named(e.name, e.objectId),
        ...e.targets.flatMap((t, i) => [i === 0 ? ' → ' : ', ', target(t)]),
      ]);
      break;
    case 'spellResolved': case 'abilityResolved':
      built = factLine([`${player(e.controller)}: `, named(e.name), tr(" resolve")]);
      break;
    case 'unscriptedResolved':
      built = factLine([`${player(e.controller)}: `, named(e.name), tr(" resolve como papelão. Resolva manualmente")]);
      break;
    case 'spellFizzled':
      built = factLine([named(e.name), tr(" é anulada (alvo ilegal)")]);
      break;
    case 'spellCountered':
      built = factLine([named(e.name), tr(" é anulada")]);
      break;
    case 'triggerPushed':
      built = factLine([
        tr("{0}: gatilho de ", [player(e.controller)]), named(e.name, e.sourceObjectId),
        `: ${e.description}`,
        ...e.targets.flatMap((t, i) => [i === 0 ? ' → ' : ', ', target(t)]),
      ]);
      break;
    case 'attackersDeclared': {
      if (!e.attackers.length) return null;
      const parts: Array<string | FactCard> = [tr("{0} ataca: ", [player(e.seat)])];
      e.attackers.forEach((a, i) => {
        if (i) parts.push('; ');
        parts.push(labelOf(a.objectId), ' → ', a.planeswalker === undefined ? player(a.defender) : labelOf(a.planeswalker));
      });
      built = factLine(parts);
      break;
    }
    case 'blockersDeclared': {
      if (!e.blockers.length) return null;
      const parts: Array<string | FactCard> = [tr("{0} bloqueia: ", [player(e.seat)])];
      e.blockers.forEach((b, i) => {
        if (i) parts.push('; ');
        parts.push(labelOf(b.blocker), ' → ', labelOf(b.attacker));
      });
      built = factLine(parts);
      break;
    }
    case 'commanderCastsChanged': {
      if (!e.reason) {
        built = factLine([describeEvent(e, player, targetName) ?? '']);
        break;
      }
      // left the command zone at the table: "taxa de comandante de Aragorn: +2"
      const cmd = [...now.values(), ...before.values()].find((o) => o.cardId === e.cardId);
      built = factLine([tr("taxa de comandante de "), cmd ? factCard(cmd) : tr("um comandante"), `: +${2 * e.count}`]);
      break;
    }
    case 'commanderDamageChanged': {
      // "Aragorn causa 7 de dano de comandante a Ana (38 → 31)"
      const cmd = [...now.values(), ...before.values()].find((o) => o.cardId === e.cardId);
      const owner = (view ?? previous)?.players.find((q) => q.commanders.includes(e.cardId))?.seat ?? null;
      seat = owner;
      const who = cmd ? factCard(cmd) : tr("Um comandante");
      const after = e.life ? ` (${e.life.before} → ${e.life.after})` : tr(" (total {0}, sem mexer na vida)", [e.total]);
      built = e.delta > 0
        ? factLine([who, tr(" causa {0} de dano de comandante a {1}", [e.delta, player(e.seat)]), after])
        : factLine([tr("{0} tira {1} do dano de comandante de ", [player(e.seat), -e.delta]), who, after]);
      break;
    }
    case 'damageDealt': {
      seat = e.source === null ? null : object(e.source)?.controller ?? null;
      built = factLine([
        seat === null ? '' : `${player(seat)}: `,
        e.source === null ? tr("Uma fonte") : labelOf(e.source),
        tr(" causa {0} de dano{1} a ", [e.amount, e.combat ? tr(" de combate") : '']),
        target(e.target),
        e.lifeAfter === undefined ? '' : tr(" (vida: {0})", [e.lifeAfter]),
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
      const toWhom = e.to === 'all' ? '' : tr(" a {0}", [e.to.map((s) => (s === view?.viewer ? tr("você") : player(s))).join(', ')]);
      const count = (n: number) => (n === 1 ? tr("1 carta") : tr("{0} cartas", [n]));
      const what = wholeHand
        ? tr(" a mão")
        : cards.length && cards.every((c) => c.zone === 'library')
          ? cards.length === 1 ? tr(" o topo do grimório") : tr(" {0} do topo do grimório", [count(cards.length)])
          : '';
      const who = tr("{0} revelou", [player(e.by)]);
      built = cards.length
        ? factLine([`${who}${what}${toWhom}: `, ...shown.flatMap((o, i) => (i ? [', ', factCard(o)] : [factCard(o)]))])
        : factLine([`${who}${wholeHand ? tr(" a mão ({0})", [count(e.objectIds.length)]) : ` ${count(e.objectIds.length)}`}${toWhom}`]);
      break;
    }
    case 'attached':
      built = e.to === null
        ? factLine([labelOf(e.objectId), tr(" é desanexada")])
        : factLine([labelOf(e.objectId), tr(" é anexada a "), labelOf(e.to)]);
      break;
    case 'controllerChanged':
      built = factLine([tr("{0} passa a controlar ", [player(e.controller)]), labelOf(e.objectId)]);
      break;
    case 'playPermissionChanged':
      built = e.seat === null
        ? factLine([tr("Permissão de jogar "), labelOf(e.objectId), tr(" removida")])
        : factLine([tr("{0} pode jogar ", [player(e.seat)]), labelOf(e.objectId), tr(" de outra zona")]);
      break;
    case 'countersChanged':
      built = factLine([
        labelOf(e.objectId),
        `: ${e.counter} ${e.delta > 0 ? '+' : ''}${e.delta} (total ${e.total})`,
      ]);
      break;
    case 'modifierAdded':
      built = factLine([labelOf(e.objectId), tr(" ganha {0}", [describeModifier(e.modifier)])]);
      break;
    case 'transformed':
      built = factLine([tr("Transforma: "), named(e.name)]);
      break;
    case 'turnedFaceUp':
      built = factLine([tr("{0} vira para cima ", [player(e.seat)]), named(e.name, e.objectId)]);
      break;
    case 'stackNoteAdded':
      // the source as this seat sees it: a card in someone's hand stays "uma carta"
      built = factLine([
        tr("{0} põe na pilha: {1}", [player(e.seat), e.text]),
        ...(e.sourceObjectId === null ? [] : [tr(" (de "), labelOf(e.sourceObjectId), ')']),
      ]);
      break;
    case 'marksAdded': {
      // table arrows: "A marca: Urso ataca Bia; Lobo bloqueia Urso; Anel aponta para Lobo"
      const parts: Array<string | FactCard> = [tr("{0} marca: ", [player(e.by)])];
      e.marks.forEach((m, i) => {
        if (i) parts.push('; ');
        parts.push(labelOf(m.source), m.kind === 'attack' ? tr(" ataca ") : m.kind === 'block' ? tr(" bloqueia ") : tr(" aponta para "), target(m.target));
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

const cardCount = (n: number) => (n === 1 ? tr("1 carta") : tr("{0} cartas", [n]));
const capitalize = (text: string) => text.replace(/^./u, (c) => c.toUpperCase());

function groupLine(g: Group, view: PlayerView): { text: string; spans: FactSpan[] } {
  const player = (seat: Seat) => view.players[seat]?.name ?? tr("Assento {0}", [seat]);
  if (g.kind === 'draw') return factLine([capitalize(tr("{0} compra {1} cartas", [player(g.owner), g.count]))]);
  const who = capitalize(g.player === g.seat
    ? tr("{0} busca no grimório", [player(g.seat)])
    : tr("{0} busca no grimório de {1}", [player(g.seat), player(g.player)]));
  const shuffled = g.shuffled ? tr(", e embaralha") : '';
  const placed = [
    ...(g.top ? [`${cardCount(g.top)} → ${tr("topo")}`] : []),
    ...(g.bottom ? [`${cardCount(g.bottom)} → ${tr("fundo")}`] : []),
  ];
  if (!g.moved.length && !placed.length) return factLine([who, g.found ? '' : tr(" e não tira nada"), shuffled]);
  const only = g.moved.length === 1 && !placed.length ? g.moved[0]!.card : null;
  if (only) return factLine([`${who}: `, only, ` → ${zones[g.moved[0]!.to]}`, shuffled]);
  const byZone = new Map<Zone, number>();
  for (const m of g.moved) byZone.set(m.to, (byZone.get(m.to) ?? 0) + 1);
  return factLine([`${who}: `, [...[...byZone].map(([to, n]) => `${cardCount(n)} → ${zones[to]}`), ...placed].join(', '), shuffled]);
}

export class NarrativeStore {
  private records = new Map<Viewer, RecordForViewer>();
  private viewer: Viewer = 0;
  private nextId = 1;
  private listeners = new Set<() => void>();
  private epoch = 0;
  private lastSeq = -1;
  private fallEvents = new Map<string, { epoch: number; seq: number; fall: Fall }>();
  private absence: Absence | null = null;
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
    if (this.absence) this.absence = { ...this.absence, before: null, turns: [], played: new Map() };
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
    if (gap) this.notice('gap', { key: 'Histórico parcial: este intervalo não foi recebido' }, view);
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
    let group: Group | null = null;
    for (const s of steps) {
      this.lastSeq = Math.max(this.lastSeq, s.seq);
      const e = s.event;
      const view = s.view ?? r.previous;
      rememberDefs(r.defs, view);
      if (e.type === 'turnBegan') { r.turn = e.turn; r.active = e.active; }
      else if (view) { r.turn = view.turn.number; r.active = view.turn.active; }
      const line = resolveFact(e, view, r.previous, r.known);
      // Both variants use the same observer projection now, never a later board.
      const english = resolveFact(e, view, r.previous, r.known, 'en');
      for (const [id, o] of visibleObjects(view)) {
        r.known.set(id, { name: o.name, controller: o.controller, oracleId: o.oracleId, ...(o.printId ? { printId: o.printId } : {}), faceIndex: o.faceIndex });
      }
      r.prepared.set(s.seq, {
        event: e, turn: r.turn, active: r.active,
        name: r.active === null ? '' : view?.players[r.active]?.name ?? final.players[r.active]?.name ?? tr("Assento {0}", [r.active]),
        fact: line ? { id: this.nextId++, seq: s.seq, epoch: this.epoch, turn: r.turn, kind: e.type, ...line,
          translations: { 'pt-BR': { text: line.text, spans: line.spans }, en: { text: english!.text, spans: english!.spans } } } : null,
      });
      if (s.view) r.previous = s.view;
      // "Começar turno" is one line: its own draw folds into it.
      // commander damage that took life with it is one line too: the life step right after folds into it
      if (e.type === 'lifeChanged' && e.reason === 'manual') {
        const i = steps.indexOf(s);
        const p = i > 0 ? r.prepared.get(steps[i - 1]!.seq) : undefined;
        if (p?.event.type === 'commanderDamageChanged' && p.event.seat === e.seat && p.event.life) r.prepared.get(s.seq)!.fact = null;
      }
      if (e.type === 'turnStarted') {
        for (const prev of steps) {
          const p = r.prepared.get(prev.seq);
          if (prev.seq < s.seq && p?.fact && p.event.type === 'cardMoved' && p.event.reason === 'draw' && p.event.owner === e.seat) p.fact = null;
        }
      }
      group = this.fold(group, s, view ?? final, r);
      if (this.absence) this.noteAbsence(e, view ?? final, r);
    }
  }
  /**
   * "Ana compra 12 cartas", "Grist busca no grimório: 16 cartas → campo": a run
   * of draws by one seat, or a search with the moves and shuffle that follow it,
   * is one line. The head keeps its own seq and epoch (the undo prompt reads
   * them); the folded steps keep no fact. Steps without a line do not break a run.
   */
  private fold(g: Group | null, s: ViewStep, view: PlayerView, r: RecordForViewer): Group | null {
    const e = s.event;
    const p = r.prepared.get(s.seq)!;
    const seen = (id: number): FactCard | null => {
      const o = r.known.get(id);
      return o ? factCard(o) : null;
    };
    if (e.type === 'cardMoved' && e.reason === 'draw' && p.fact) {
      const card = seen(e.newObjectId);
      if (g?.kind !== 'draw' || g.owner !== e.owner) return { kind: 'draw', head: s.seq, owner: e.owner, count: 1, cards: card ? [card] : [] };
      g.count++;
      if (card) g.cards.push(card);
      p.fact = null;
      this.writeGroup(g, view, r);
      return g;
    }
    if (e.type === 'librarySearched') {
      const next: Group = { kind: 'search', head: s.seq, seat: e.seat, player: e.player, found: e.found, moved: [], shuffled: false, top: 0, bottom: 0 };
      this.writeGroup(next, view, r);
      return next;
    }
    if (g?.kind === 'search' && e.type === 'cardMoved' && e.reason === 'search') {
      // a card taken from another player's library into their hand is hidden where it lands,
      // but the searcher saw it leave: the move names its old object only to a seat that did
      g.moved.push({ to: e.to, card: seen(e.newObjectId) ?? (e.oldObjectId === null ? null : seen(e.oldObjectId)) });
      p.fact = null;
      this.writeGroup(g, view, r);
      return g;
    }
    if (g?.kind === 'search' && e.type === 'libraryShuffled' && e.seat === g.player) {
      g.shuffled = true;
      p.fact = null;
      this.writeGroup(g, view, r);
      return g;
    }
    if (g?.kind === 'search' && e.type === 'libraryArranged' && e.seat === g.seat && e.player === g.player) {
      // cards the search put back on top or at the bottom: the same line, not "olha o topo"
      g.top += e.top;
      g.bottom += e.bottom;
      p.fact = null;
      this.writeGroup(g, view, r);
      return null;
    }
    return p.fact ? null : g;
  }
  private writeGroup(g: Group, view: PlayerView, r: RecordForViewer): void {
    const head = r.prepared.get(g.head);
    if (!head?.fact) return;
    const line = (language: Language) => withLanguage(language, () => groupLine(g, view));
    const pt = line('pt-BR');
    const cards = g.kind === 'draw' ? g.cards : g.moved.flatMap((m) => (m.card ? [m.card] : []));
    head.fact = {
      ...head.fact, seat: g.kind === 'draw' ? g.owner : g.seat, text: pt.text, spans: pt.spans,
      translations: { 'pt-BR': pt, en: line('en') },
      ...(cards.length > 1 ? { cards } : {}),
    };
  }
  private noteAbsence(e: GameEvent, view: PlayerView, r: RecordForViewer): void {
    const a = this.absence!;
    if (e.type === 'turnBegan') a.turns.push({ number: e.turn, name: view.players[e.active]?.name ?? tr("Assento {0}", [e.active]) });
    if (e.type !== 'cardMoved' || e.to !== 'battlefield' || e.from === 'battlefield') return;
    const played = a.played.get(e.controller) ?? { cards: [], hidden: 0 };
    const o = r.known.get(e.newObjectId);
    if (o) played.cards.push(factCard(o));
    else played.hidden++;
    a.played.set(e.controller, played);
  }
  /** The tab went to the background: start counting what happens. */
  leave(now: number): void {
    if (this.absence) return;
    this.absence = { since: now, before: this.record().previous, turns: [], played: new Map() };
  }
  /** Back after `AWAY_MS` or more: the summary goes into the snapshot until dismissed. */
  back(now: number): void {
    const a = this.absence;
    this.absence = null;
    if (!a || now - a.since < AWAY_MS) return;
    const r = this.record();
    const after = r.previous;
    if (!after) return;
    const seats: AwaySeat[] = [];
    for (const p of after.players) {
      const lifeBefore = a.before?.players[p.seat]?.life ?? p.life;
      const played = a.played.get(p.seat) ?? { cards: [], hidden: 0 };
      if (lifeBefore === p.life && !played.cards.length && !played.hidden) continue;
      seats.push({ seat: p.seat, name: p.name, lifeBefore, lifeAfter: p.life, played: played.cards, hidden: played.hidden });
    }
    if (!seats.length && !a.turns.length) return;
    r.snapshot = { ...r.snapshot, away: { id: this.nextId++, awayMs: now - a.since, turns: a.turns, seats } };
    this.emit();
  }
  dismissAway(): void {
    const r = this.record();
    if (!r.snapshot.away) return;
    const { away: _, ...rest } = r.snapshot;
    r.snapshot = rest;
    this.emit();
  }
  consume(steps: readonly ViewStep[]): { event: GameEvent; turn: number }[] {
    const r = this.record();
    const turns = [...r.snapshot.turns];
    const raw = [...r.snapshot.raw];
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
      r.snapshot = { ...r.snapshot, turns, raw: raw.slice(-200), defs: { ...r.defs } };
      this.emit();
    }
    return consumed;
  }
  rewind(to: number, by: Seat) {
    const actor = this.record().previous?.players[by]?.name ?? tr("Assento {0}", [by]);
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
    this.notice('rewind', { key: '{0} voltou a fita', args: [actor] }, null);
  }
  /**
   * What rewinding to host entry `to` would take back, as this observer wrote
   * it: facts already shown and those still queued, oldest first. The host's
   * `undone` only carries event kinds, so the undo prompt reads its prose here.
   */
  factsFrom(to: number): Fact[] {
    const r = this.record();
    const shown = r.snapshot.turns.flatMap((t) => t.facts).filter((f) => f.epoch === this.epoch && f.seq >= to && !f.undone);
    const queued = [...r.prepared.values()].flatMap((p) => (p.fact && p.fact.seq >= to ? [p.fact] : []));
    return [...shown, ...queued].sort((a, b) => a.seq - b.seq);
  }
  private pendingBefore(seq: number): ViewStep[] {
    return [...this.record().prepared.entries()].filter(([n]) => n < seq)
      .sort(([a], [b]) => a - b).map(([n, p]) => ({ seq: n, event: p.event }));
  }
  private notice(kind: 'gap' | 'rewind', message: MessageDescriptor, view: PlayerView | null) {
    const text = tr(message.key, message.args, 'pt-BR');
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
    const fact: Fact = { id: this.nextId++, seq: -1, epoch: this.epoch, turn: t.number, seat: null, kind, text, spans: [{ kind: 'text', text }],
      get translations() { return { 'pt-BR': { text }, get en() { return { get text() { return tr(message.key, message.args, 'en'); } }; } }; } };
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
      lines.push(tr("Turno {0}: {1}{2}", [f.turn, f.undone ? '[Desfeito] ' : '', f.text]));
    }
  }
  return lines.reverse();
}
