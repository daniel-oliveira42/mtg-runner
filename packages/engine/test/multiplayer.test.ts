/**
 * Four seats, which is what the table is (ADR-021, ADR-023). The engine was
 * built multiplayer — `defenders` is a list, `blockersPending` is a queue,
 * `commanderDamage` is keyed by commander — and these tests pin the parts the
 * four-seat UI leans on: choosing WHOM to attack, and each defender answering
 * only for the attack aimed at them.
 */
import { describe, expect, it } from 'vitest';
import { apply, fixtures, type DecisionRequest, type GameState, type ObjectId, type Seat } from '@mtg-runner/engine';
import { act, board, decide, multiplayerConfig, passUntil, start, toAttackers } from './helpers';

const { deck, MOUNTAIN, TEST_BEAR, TEST_ANGEL } = fixtures;

const bears = deck([
  [MOUNTAIN, 20],
  [TEST_BEAR, 20],
]);

const attackersPending = (s: GameState) => s.pending as Extract<DecisionRequest, { kind: 'attackers' }>;
const blockersPending = (s: GameState) => s.pending as Extract<DecisionRequest, { kind: 'blockers' }>;

/**
 * Seat 0 with two bears in play, asked to declare attackers, at a table of
 * four. Seats 1 and 3 hold a bear each; seat 2 holds nothing, which is how the
 * "cannot block, is never asked" case gets exercised.
 */
function fourSeatCombat(seed = 3): { state: GameState; bears: ObjectId[] } {
  const r = start(multiplayerConfig([bears, bears, bears, bears], { seed }));
  let s = board(r.state, 0, ['Test Bear', 'Test Bear']);
  s = board(s, 1, ['Test Bear']);
  s = board(s, 3, ['Test Bear']);
  // a creature that arrived this turn is summoning sick (CR 302.6), so combat
  // waits for the turn to come back around to seat 0
  s = passUntil(s, (x) => x.turn.active === 3);
  s = toAttackers(s, 0);
  return { state: s, bears: attackersPending(s).candidates.map((c) => c.objectId) };
}

describe('multiplayer: declaring attackers', () => {
  it('offers every other seat as a defender', () => {
    const { state } = fourSeatCombat();
    for (const c of attackersPending(state).candidates) {
      expect([...c.defenders].sort()).toEqual([1, 2, 3]);
    }
  });

  it('sends each attacker at the player it was declared against', () => {
    const { state, bears: [a, b] } = fourSeatCombat();
    let s = decide(state, {
      kind: 'attackers',
      attackers: [
        { objectId: a!, defender: 2 },
        { objectId: b!, defender: 3 },
      ],
    }).state;
    s = passUntil(s, (x) => x.turn.step === 'endCombat');

    expect(s.players[1]!.life).toBe(20); // never attacked
    expect(s.players[2]!.life).toBe(18);
    expect(s.players[3]!.life).toBe(18);
  });

  it('refuses an attacker aimed at a player it was not offered', () => {
    const { state, bears: [a] } = fourSeatCombat();
    const bad = apply(state, {
      type: 'decide',
      seat: 0,
      decisionId: state.pending!.id,
      choice: { kind: 'attackers', attackers: [{ objectId: a!, defender: 0 }] },
    });
    expect(bad.error).toBeDefined();
    expect(bad.state).toBe(state); // atomic
  });

  it('drops a seat that already lost from the defenders', () => {
    const r = start(multiplayerConfig([bears, bears, bears, bears], { seed: 3 }));
    let s = board(r.state, 0, ['Test Bear']);
    s = act(s, { type: 'concede', seat: 2 }).state;
    s = passUntil(s, (x) => x.turn.active === 3);
    s = toAttackers(s, 0);
    expect([...attackersPending(s).candidates[0]!.defenders].sort()).toEqual([1, 3]);
  });

  it('tells a seat the table removed while away from one that conceded', () => {
    const r = start(multiplayerConfig([bears, bears, bears, bears], { seed: 3 }));
    const conceded = apply(r.state, { type: 'concede', seat: 1 });
    expect(conceded.steps.map((x) => x.event)).toContainEqual(expect.objectContaining({ type: 'playerLost', seat: 1, reason: 'concede' }));
    const removed = apply(conceded.state, { type: 'concede', seat: 2, away: true });
    expect(removed.steps.map((x) => x.event)).toContainEqual(expect.objectContaining({ type: 'playerLost', seat: 2, reason: 'away' }));
    expect(removed.state.players[2]!.lost).toBe(true);
  });
});

describe('multiplayer: declaring blockers', () => {
  it('asks each attacked seat, in turn order, about its own attackers only', () => {
    const { state, bears: [a, b] } = fourSeatCombat();
    let s = decide(state, {
      kind: 'attackers',
      attackers: [
        { objectId: a!, defender: 3 },
        { objectId: b!, defender: 1 },
      ],
    }).state;

    const asked: Seat[] = [];
    for (let i = 0; i < 200 && s.turn.step !== 'endCombat'; i++) {
      if (s.pending?.kind === 'blockers') {
        asked.push(s.pending.seat);
        expect(blockersPending(s).attackers.map((x) => x.objectId)).toEqual(s.pending.seat === 1 ? [b] : [a]);
        s = decide(s, { kind: 'blockers', blockers: [] }).state;
      } else {
        s = passUntil(s, (x) => x.pending?.kind === 'blockers' || x.turn.step === 'endCombat', 50);
      }
    }

    // seat 2 was not attacked; the two who were are asked starting from the
    // active seat, not in the order the attackers were declared
    expect(asked).toEqual([1, 3]);
  });

  it('never asks a defender with nothing to block with', () => {
    const { state, bears: [a] } = fourSeatCombat();
    let s = decide(state, { kind: 'attackers', attackers: [{ objectId: a!, defender: 2 }] }).state;

    let askedAnyone = false;
    for (let i = 0; i < 200 && s.turn.step !== 'endCombat'; i++) {
      if (s.pending?.kind === 'blockers') askedAnyone = true;
      s = passUntil(s, (x) => x.pending?.kind === 'blockers' || x.turn.step === 'endCombat', 50);
    }

    expect(askedAnyone).toBe(false); // seat 2 has no creatures — CR 509.1 has nothing to ask about
    expect(s.players[2]!.life).toBe(18);
  });

  it("one defender's block does not shield the other defender", () => {
    const { state, bears: [a, b] } = fourSeatCombat();
    let s = decide(state, {
      kind: 'attackers',
      attackers: [
        { objectId: a!, defender: 1 },
        { objectId: b!, defender: 3 },
      ],
    }).state;
    s = passUntil(s, (x) => x.pending?.kind === 'blockers' && x.pending.seat === 1);
    const blocker = blockersPending(s).candidates[0]!.objectId;
    s = decide(s, { kind: 'blockers', blockers: [{ blocker, attacker: a! }] }).state;
    s = passUntil(s, (x) => x.turn.step === 'endCombat');

    expect(s.players[1]!.life).toBe(20); // blocked — bears traded
    expect(s.players[3]!.life).toBe(18); // unblocked, no creatures to block with
    expect(s.objects[a!]).toBeUndefined();
    expect(s.objects[blocker]).toBeUndefined();
  });
});

describe('multiplayer: commander damage', () => {
  it('keeps one count per commander hitting the same player', () => {
    const commander = deck([[MOUNTAIN, 20], [TEST_BEAR, 19]], [TEST_ANGEL]);
    const r = start(
      multiplayerConfig([commander, commander, commander, commander], { seed: 5, format: 'commander' }),
    );

    // Both angels are commanders of their own seats; put them in play by hand
    // and swing at seat 3 on the two turns those seats get.
    let s = r.state;
    for (const seat of [0, 1]) {
      const id = s.zones[seat]!.command[0]!;
      s = act(s, { type: 'manual.moveCard', seat, objectId: id, to: 'battlefield' }).state;
    }

    const swing = (seat: Seat) => {
      s = toAttackers(s, seat);
      const angel = attackersPending(s).candidates.find((c) => c.name === 'Test Angel');
      if (!angel) throw new Error(`seat ${seat} cannot attack with its commander`);
      s = decide(s, { kind: 'attackers', attackers: [{ objectId: angel.objectId, defender: 3 }] }).state;
      s = passUntil(s, (x) => x.turn.step === 'endCombat');
    };

    s = passUntil(s, (x) => x.turn.active === 3); // let the angels lose summoning sickness
    swing(0);
    swing(1);

    const damage = Object.values(s.players[3]!.commanderDamage);
    expect(damage).toHaveLength(2); // two commanders, two counts (CR 903.10a)
    expect(damage.every((d) => d === 4)).toBe(true);
    expect(s.players[3]!.life).toBe(40 - 8);
  });
});
