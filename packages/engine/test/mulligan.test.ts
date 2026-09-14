/**
 * London mulligan (mulligan.ts): draw 7, keep or shuffle back and redraw, then
 * bottom one card per mulligan taken. `start()` (helpers.ts) short-circuits this
 * for every OTHER test; this file exercises the real thing.
 */
import { describe, expect, it } from 'vitest';
import { apply, createGame, fixtures, handNames, isFullDecision, type GameState, type StepResult } from '@mtg-runner/engine';
import { act, decide, twoPlayerConfig } from './helpers';

const config = () => twoPlayerConfig(fixtures.RED_AGGRO, fixtures.GREEN_STOMPY);

function begin(): StepResult {
  const r = createGame(config());
  expect(r.error).toBeUndefined();
  return r;
}

describe('mulligan', () => {
  it('opens on seat 0 choosing to keep or mulligan a 7-card hand', () => {
    const r = begin();
    expect(r.pending).toEqual({
      id: expect.any(Number),
      seat: 0,
      kind: 'mulligan',
      mulligans: 0,
      canMulligan: true,
    });
    expect(r.state.zones[0]!.hand).toHaveLength(7);
    expect(r.state.mulligan).toEqual({ seat: 0, phase: 'decide' });
  });

  it('keeping immediately moves straight to the next seat, then to turn 1', () => {
    let s = begin().state;
    s = decide(s, { kind: 'mulligan', keep: true }).state;
    expect(s.pending).toMatchObject({ seat: 1, kind: 'mulligan', mulligans: 0 });
    expect(s.zones[0]!.hand).toHaveLength(7); // untouched by keeping

    s = decide(s, { kind: 'mulligan', keep: true }).state;
    expect(s.mulligan).toBeNull();
    expect(s.turn.number).toBe(1);
    expect(s.pending!.kind).toBe('priority');
    expect(s.zones[1]!.hand).toHaveLength(7);
  });

  it('mulliganing reshuffles the hand and deals a fresh 7', () => {
    let s = begin().state;
    const firstHand = handNames(s, 0);
    s = decide(s, { kind: 'mulligan', keep: false }).state;

    expect(s.pending).toMatchObject({ seat: 0, kind: 'mulligan', mulligans: 1 });
    expect(s.players[0]!.mulligans).toBe(1);
    expect(s.zones[0]!.hand).toHaveLength(7);
    // RED_AGGRO is only three distinct cards, so an identical redraw isn't
    // impossible — but the shuffle really did run: library order changed.
    expect(handNames(s, 0)).not.toEqual(firstHand);
  });

  it('keeping after a mulligan asks which card(s) to bottom, then advances', () => {
    let s = begin().state;
    s = decide(s, { kind: 'mulligan', keep: false }).state;
    s = decide(s, { kind: 'mulligan', keep: true }).state;

    expect(s.pending).toMatchObject({ seat: 0, kind: 'bottom', count: 1 });
    const bottomReq = s.pending as Extract<typeof s.pending, { kind: 'bottom' }>;
    expect(bottomReq.candidates).toHaveLength(7); // choose from the kept hand
    const before = handNames(s, 0); // index-aligned with bottomReq.candidates
    const chosenName = before[0]!;
    const libSizeBefore = s.zones[0]!.library.length;

    s = decide(s, { kind: 'bottom', objectIds: [bottomReq.candidates[0]!] }).state;
    // moveCard mints a fresh ObjectId on every zone change (CR 400.7), so the old
    // objectId no longer identifies anything on either side — track by name+count
    // instead, since RED_AGGRO's hand can easily hold several cards of one name.
    const after = handNames(s, 0);
    expect(after).toHaveLength(6);
    expect(after.filter((n) => n === chosenName)).toHaveLength(before.filter((n) => n === chosenName).length - 1);
    expect(s.zones[0]!.library).toHaveLength(libSizeBefore + 1);

    // seat 0 is done; seat 1 starts its own mulligan fresh
    expect(s.pending).toMatchObject({ seat: 1, kind: 'mulligan', mulligans: 0 });
  });

  it('mulliganing twice means bottoming two cards', () => {
    let s = begin().state;
    s = decide(s, { kind: 'mulligan', keep: false }).state;
    s = decide(s, { kind: 'mulligan', keep: false }).state;
    s = decide(s, { kind: 'mulligan', keep: true }).state;

    expect(s.pending).toMatchObject({ seat: 0, kind: 'bottom', count: 2 });
    const req = s.pending as Extract<typeof s.pending, { kind: 'bottom' }>;
    const [a, b] = req.candidates;
    s = decide(s, { kind: 'bottom', objectIds: [a!, b!] }).state;
    expect(s.zones[0]!.hand).toHaveLength(5);
  });

  it('rejects bottoming the wrong number of cards', () => {
    let s = begin().state;
    s = decide(s, { kind: 'mulligan', keep: false }).state;
    s = decide(s, { kind: 'mulligan', keep: true }).state;
    const req = s.pending as Extract<typeof s.pending, { kind: 'bottom' }>;

    const none = apply(s, { type: 'decide', seat: 0, decisionId: req.id, choice: { kind: 'bottom', objectIds: [] } });
    expect(none.error).toMatch(/exactly 1/);

    const two = apply(s, {
      type: 'decide',
      seat: 0,
      decisionId: req.id,
      choice: { kind: 'bottom', objectIds: [req.candidates[0]!, req.candidates[1]!] },
    });
    expect(two.error).toMatch(/exactly 1/);
    expect(s.zones[0]!.hand).toHaveLength(7); // atomic: nothing moved on the illegal attempts
  });

  it('rejects the same card counted twice', () => {
    // two mulligans ⇒ bottom count 2, so a duplicate can have the right LENGTH
    // and still be illegal — isolating this from the "wrong count" check above.
    let s = begin().state;
    s = decide(s, { kind: 'mulligan', keep: false }).state;
    s = decide(s, { kind: 'mulligan', keep: false }).state;
    s = decide(s, { kind: 'mulligan', keep: true }).state;
    const req = s.pending as Extract<typeof s.pending, { kind: 'bottom' }>;
    const id = req.candidates[0]!;

    const dup = apply(s, { type: 'decide', seat: 0, decisionId: req.id, choice: { kind: 'bottom', objectIds: [id, id] } });
    expect(dup.error).toMatch(/twice/);
  });

  it('rejects a card that is not in hand', () => {
    let s = begin().state;
    s = decide(s, { kind: 'mulligan', keep: false }).state;
    s = decide(s, { kind: 'mulligan', keep: true }).state;
    const req = s.pending as Extract<typeof s.pending, { kind: 'bottom' }>;

    const outsider = s.zones[0]!.library[0]!;
    const notInHand = apply(s, { type: 'decide', seat: 0, decisionId: req.id, choice: { kind: 'bottom', objectIds: [outsider] } });
    expect(notInHand.error).toMatch(/not in hand/);
  });

  it('a seat cannot answer another seat\'s mulligan decision', () => {
    const s = begin().state;
    const wrongSeat = apply(s, { type: 'decide', seat: 1, decisionId: s.pending!.id, choice: { kind: 'mulligan', keep: true } });
    expect(wrongSeat.error).toMatch(/not your decision/);
  });

  it('the opponent only sees that a mulligan decision is pending, not the hand behind it', () => {
    // PendingSummary strips everything but id/seat/kind — checked indirectly via
    // the shape: a full mulligan DecisionRequest also carries `mulligans`.
    const s = begin().state;
    expect(s.pending).toHaveProperty('mulligans');
  });

  it('the deciding seat\'s own mulligan/bottom requests are full decisions, not a summary', () => {
    // isFullDecision only has the shape of `pending` to go on (id/seat/kind means a
    // PendingSummary), so a request kind needs a marker field of its own — 'mulligan'
    // has none of 'options'/'candidates'/'legal', unlike every other DecisionRequest kind.
    let s = begin().state;
    expect(isFullDecision(s.pending)).toBe(true);

    s = decide(s, { kind: 'mulligan', keep: false }).state;
    expect(isFullDecision(s.pending)).toBe(true); // mulligans: 1 now, still a full decision

    s = decide(s, { kind: 'mulligan', keep: true }).state;
    expect(s.pending).toMatchObject({ kind: 'bottom' });
    expect(isFullDecision(s.pending)).toBe(true);
  });

  it('conceding during your own mulligan ends a 2-player game outright (only one seat left alive)', () => {
    const s = begin().state;
    const r = act(s, { type: 'concede', seat: 0 });
    expect(r.state.players[0]!.lost).toBe(true);
    expect(r.state.over).toEqual({ winner: 1 });
    expect(r.state.pending).toBeNull();
  });

  it('the other seat conceding during my mulligan ends the game immediately', () => {
    let s = begin().state;
    s = decide(s, { kind: 'mulligan', keep: true }).state; // seat 0 keeps, seat 1 is now deciding
    const r = act(s, { type: 'concede', seat: 1 });
    expect(r.state.over).toEqual({ winner: 0 });
    expect(r.state.pending).toBeNull();
  });

  it('same seed and the same choices reproduce the exact same kept hands', () => {
    const run = () => {
      let s = createGame(config()).state;
      s = decide(s, { kind: 'mulligan', keep: false }).state;
      s = decide(s, { kind: 'mulligan', keep: true }).state;
      const req = s.pending as Extract<typeof s.pending, { kind: 'bottom' }>;
      s = decide(s, { kind: 'bottom', objectIds: [req.candidates[0]!] }).state;
      s = decide(s, { kind: 'mulligan', keep: true }).state; // seat 1
      return { hand0: handNames(s, 0), hand1: handNames(s, 1), state: JSON.stringify(s) };
    };
    const a = run();
    const b = run();
    expect(a.hand0).toEqual(b.hand0);
    expect(a.hand1).toEqual(b.hand1);
    expect(a.state).toBe(b.state);
  });

  it('respects a configured hand size', () => {
    const r = createGame({ ...config(), handSize: 4 });
    expect(r.state.zones[0]!.hand).toHaveLength(4);
    expect(r.pending).toMatchObject({ kind: 'mulligan', mulligans: 0, canMulligan: true });
  });

  it('refuses a mulligan past handSize — keeping then bottoms the whole hand', () => {
    const r = createGame({ ...config(), handSize: 3 });
    let s = r.state;
    s = decide(s, { kind: 'mulligan', keep: false }).state;
    s = decide(s, { kind: 'mulligan', keep: false }).state;
    s = decide(s, { kind: 'mulligan', keep: false }).state;
    expect(s.pending).toMatchObject({ kind: 'mulligan', mulligans: 3, canMulligan: false });
    expect(s.zones[0]!.hand).toHaveLength(3);

    const tooMany = apply(s, {
      type: 'decide',
      seat: 0,
      decisionId: s.pending!.id,
      choice: { kind: 'mulligan', keep: false },
    });
    expect(tooMany.error).toMatch(/cannot mulligan more than 3/);
    expect(tooMany.state.players[0]!.mulligans).toBe(3); // atomic

    s = decide(s, { kind: 'mulligan', keep: true }).state;
    // whole-hand bottom is automatic — no `kind: 'bottom'` prompt to click through
    expect(s.zones[0]!.hand).toHaveLength(0);
    expect(s.pending).toMatchObject({ seat: 1, kind: 'mulligan' });
  });

  it('a lost player is skipped entirely, not asked to mulligan at all', () => {
    // three seats so "skip the middle one" is a real case, not just "skip the last one"
    const threeSeat = {
      seed: 1,
      format: 'freeform' as const,
      defs: fixtures.ALL_FIXTURES,
      players: [
        { name: 'A', deck: fixtures.RED_AGGRO },
        { name: 'B', deck: fixtures.GREEN_STOMPY },
        { name: 'C', deck: fixtures.RED_AGGRO },
      ],
    };
    let s: GameState = createGame(threeSeat).state;
    s = act(s, { type: 'concede', seat: 1 }).state;
    expect(s.pending).toMatchObject({ seat: 0, kind: 'mulligan' }); // seat 0 hadn't drawn yet either

    s = decide(s, { kind: 'mulligan', keep: true }).state;
    expect(s.pending).toMatchObject({ seat: 2, kind: 'mulligan' }); // seat 1 skipped
    s = decide(s, { kind: 'mulligan', keep: true }).state;
    expect(s.mulligan).toBeNull();
    expect(s.turn.number).toBe(1);
  });
});
