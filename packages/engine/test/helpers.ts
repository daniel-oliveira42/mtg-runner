import { expect } from 'vitest';
import {
  apply,
  createGame,
  fixtures,
  objectView,
  type Action,
  type Choice,
  type DeckList,
  type GameConfig,
  type GameState,
  type StepResult,
  type Seat,
} from '@mtg-runner/engine';

export function twoPlayerConfig(deckA: DeckList, deckB: DeckList, extra: Partial<GameConfig> = {}): GameConfig {
  return {
    seed: 42,
    format: 'freeform',
    defs: fixtures.ALL_FIXTURES,
    players: [
      { name: 'A', deck: deckA },
      { name: 'B', deck: deckB },
    ],
    ...extra,
  };
}

/**
 * A table of more than two seats, which is what the format actually is
 * (ADR-021): seats are named A, B, C… in order, one deck each.
 */
export function multiplayerConfig(decks: DeckList[], extra: Partial<GameConfig> = {}): GameConfig {
  return {
    seed: 42,
    format: 'freeform',
    defs: fixtures.ALL_FIXTURES,
    players: decks.map((deck, i) => ({ name: String.fromCharCode(65 + i), deck })),
    ...extra,
  };
}

/**
 * Starts a game, rolls through any starting-roll pregame (ADR-051) and keeps
 * every seat's opening hand (no mulligans) so existing tests can go straight
 * to exercising priority/combat without caring about the pregame decision.
 * `pending` is the open[0] mirror — sending each answer for its OWN seat
 * cycles through everyone still deciding, in whatever order the mirror names
 * them. Tests of the pregame itself use createGame directly.
 */
export function start(config: GameConfig): StepResult {
  let r = createGame(config);
  expect(r.error).toBeUndefined();
  while (r.pending?.kind === 'mulligan' || r.pending?.kind === 'startingRoll') {
    const choice: Choice = r.pending.kind === 'startingRoll' ? { kind: 'startingRoll' } : { kind: 'mulligan', keep: true };
    r = act(r.state, { type: 'decide', seat: r.pending.seat, decisionId: r.pending.id, choice });
    expect(r.error).toBeUndefined();
  }
  return r;
}

/** Applies an action and asserts it was legal. */
export function act(state: GameState, action: Action): StepResult {
  const r = apply(state, action);
  if (r.error) throw new Error(`illegal action ${action.type}: ${r.error}`);
  return r;
}

/** Answers the current pending decision for its seat. */
export function decide(state: GameState, choice: Choice): StepResult {
  const p = state.pending;
  if (!p) throw new Error('no pending decision');
  return act(state, { type: 'decide', seat: p.seat, decisionId: p.id, choice });
}

/**
 * Keeps passing priority (and declaring no attackers / no blockers) until
 * `done(state)` is true. Throws after `max` decisions.
 */
export function passUntil(state: GameState, done: (s: GameState) => boolean, max = 400): GameState {
  let s = state;
  for (let i = 0; i < max; i++) {
    if (done(s)) return s;
    const p = s.pending;
    if (!p) throw new Error('no pending decision while passing');
    let choice: Choice;
    switch (p.kind) {
      case 'priority':
        choice = { kind: 'pass' };
        break;
      case 'attackers':
        choice = { kind: 'attackers', attackers: [] };
        break;
      case 'blockers':
        choice = { kind: 'blockers', blockers: [] };
        break;
      case 'targets':
        // a triggered ability's target is mandatory — cancel is refused for it (engine.ts)
        choice = p.context.kind === 'trigger' ? { kind: 'targets', targets: p.legal.map((legal) => legal[0]!) } : { kind: 'cancel' };
        break;
      case 'payment':
        choice = { kind: 'cancel' };
        break;
      case 'chooseX':
      case 'chooseModes':
        choice = { kind: 'cancel' };
        break;
      case 'order':
        // identity order — same effective order the pre-ADR-018 code used (battlefield/timestamp order)
        choice = { kind: 'order', order: p.items.map((i) => i.id) };
        break;
      case 'discard':
        // discards the first `count` candidates — good enough for tests not exercising the discard itself
        choice = { kind: 'discard', objectIds: p.candidates.slice(0, p.count) };
        break;
      case 'resolveUnscripted':
        choice = { kind: 'done' };
        break;
      case 'enterUntapped':
        choice = { kind: 'enterUntapped', with: 'decline' };
        break;
      case 'librarySearch':
        choice = { kind: 'librarySearch', picks: [], shuffle: false };
        break;
      case 'chooseObjects':
        choice = { kind: 'chooseObjects', objectIds: p.candidates.slice(0, p.min) };
        break;
      case 'optional':
        choice = { kind: 'optional', accept: false };
        break;
      case 'arrangeTop':
        choice = { kind: 'arrangeTop', placements: p.cards.map((objectId) => ({ objectId, to: 'top' as const })) };
        break;
      case 'mulligan':
      case 'bottom':
      case 'startingRoll':
        throw new Error(`passUntil: unexpected ${p.kind} pending — start() should have resolved the pregame already`);
      case 'loopBreak':
        throw new Error('passUntil: loopBreak pending — the test must answer it explicitly');
    }
    s = decide(s, choice).state;
    if (s.over) return s;
  }
  throw new Error(`passUntil: condition not reached in ${max} decisions`);
}

export const atStep = (seat: Seat, step: GameState['turn']['step']) => (s: GameState) =>
  s.pending?.kind === 'priority' && s.pending.seat === seat && s.turn.active === seat && s.turn.step === step && s.stack.length === 0;

/** Deck of only the given card so the opening hand is deterministic. */
export function mono(def: (typeof fixtures.ALL_FIXTURES)[number], count = 40): DeckList {
  return fixtures.deck([[def, count]]);
}

/** Finds a card by name anywhere in the seat's hand or library and manual-moves it to the battlefield (test setup shortcut). */
export function place(state: GameState, seat: Seat, name: string): GameState {
  const z = state.zones[seat]!;
  const id = [...z.hand, ...z.library].find((o) => objectView(state, o).name === name);
  if (id === undefined) throw new Error(`${name} not found for seat ${seat}`);
  return act(fixtures.showTo(state, seat, id), { type: 'manual.moveCard', seat, objectId: id, to: 'battlefield' }).state;
}

/** Manually sets up a board: each seat gets the given creatures directly on the battlefield (via manual moves from hand). */
export function board(state: GameState, seat: Seat, names: string[]): GameState {
  let s = state;
  for (const name of names) {
    const id = s.zones[seat]!.hand.find((o) => objectView(s, o).name === name);
    if (!id) throw new Error(`${name} not in hand of seat ${seat}`);
    s = act(s, { type: 'manual.moveCard', seat, objectId: id, to: 'battlefield' }).state;
  }
  return s;
}

/** Passes priority until `seat` is asked to declare attackers. */
export function toAttackers(state: GameState, seat: Seat): GameState {
  return passUntil(state, (x) => x.turn.active === seat && x.pending?.kind === 'attackers');
}
