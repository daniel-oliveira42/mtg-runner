/**
 * Who goes first (ADR-051): a d20 roll or the app's own pick, both decided
 * before the mulligan even opens. A fixed seat (or no rule, the historic
 * default) is covered all over mulligan.test.ts/round.test.ts and stays
 * byte-identical — this file is only about the two new rules.
 */
import { describe, expect, it } from 'vitest';
import { act, decide, multiplayerConfig, start, twoPlayerConfig } from './helpers';
import { apply, createGame, fixtures, project, type GameState } from '@mtg-runner/engine';

const decks = () => [fixtures.RED_AGGRO, fixtures.GREEN_STOMPY, fixtures.RED_AGGRO, fixtures.GREEN_STOMPY];

describe('pregame: starting player', () => {
  it('a fixed seat (or no rule) needs no roll and fires no startingPlayerChosen event', () => {
    const r = createGame(twoPlayerConfig(fixtures.RED_AGGRO, fixtures.GREEN_STOMPY));
    expect(r.state.firstPlayer).toBeNull();
    expect(r.steps.some((s) => s.event.type === 'startingPlayerChosen')).toBe(false);
    expect(r.pending).toMatchObject({ seat: 0, kind: 'mulligan' });
  });

  it("'random' picks a seat via the game's own RNG, deterministically by seed, before any mulligan opens", () => {
    const config = multiplayerConfig(decks(), { startingPlayer: 'random' });
    const a = createGame(config);
    const b = createGame(config);
    expect(a.state.firstPlayer?.chosen).not.toBeNull();
    expect(a.state.firstPlayer).toEqual(b.state.firstPlayer);
    expect(a.state.turn.startingPlayer).toBe(a.state.firstPlayer!.chosen);
    expect(a.state.turn.active).toBe(a.state.firstPlayer!.chosen);
    expect([0, 1, 2, 3]).toContain(a.state.firstPlayer!.chosen);
    expect(a.pending).toMatchObject({ kind: 'mulligan' }); // straight into the mulligan, no roll to answer
  });

  it("'d20' opens a startingRoll request for every seat at once", () => {
    const r = createGame(multiplayerConfig(decks(), { startingPlayer: 'd20' }));
    expect(r.state.firstPlayer).toMatchObject({ rule: 'd20', round: 1, chosen: null });
    expect(r.state.open).toHaveLength(4);
    for (const seat of [0, 1, 2, 3] as const) {
      expect(project(r.state, seat).pending).toMatchObject({ seat, kind: 'startingRoll', round: 1, sides: 20 });
    }
  });

  it('rolling in reverse seat order still resolves once everyone has (order does not matter, ADR-051)', () => {
    let s = createGame(multiplayerConfig(decks(), { startingPlayer: 'd20' })).state;
    for (const seat of [3, 2, 1, 0] as const) {
      const req = project(s, seat).pending!;
      s = act(s, { type: 'decide', seat, decisionId: req.id, choice: { kind: 'startingRoll' } }).state;
    }
    expect(s.firstPlayer!.chosen).not.toBeNull();
    expect(s.firstPlayer!.rolls).toHaveLength(4);
    expect(s.turn.startingPlayer).toBe(s.firstPlayer!.chosen);
    expect(s.turn.active).toBe(s.firstPlayer!.chosen);
    expect(s.pending).toMatchObject({ kind: 'mulligan' });
    expect(s.open.map((r) => r.seat).sort()).toEqual([0, 1, 2, 3]); // every seat now has its own mulligan request
  });

  it('a tie rerolls only the tied seats, everyone else is done rolling', () => {
    // brute-force a seed where two seats tie on round 1 (small search space, tries are cheap)
    let s: GameState | null = null;
    let seed = 0;
    for (; seed < 500; seed++) {
      const r = createGame(multiplayerConfig(decks(), { seed, startingPlayer: 'd20' }));
      let cur = r.state;
      for (const seat of [0, 1, 2, 3] as const) {
        const req = project(cur, seat).pending!;
        cur = act(cur, { type: 'decide', seat, decisionId: req.id, choice: { kind: 'startingRoll' } }).state;
      }
      if (cur.firstPlayer!.round > 1) {
        s = cur;
        break;
      }
    }
    expect(s).not.toBeNull(); // sanity: a tie really did happen within the search
    const fp = s!.firstPlayer!;
    expect(fp.chosen).toBeNull(); // still rolling — the tie round is open
    expect(fp.round).toBe(2);
    expect(fp.contenders.length).toBeGreaterThanOrEqual(2);
    expect(s!.open.map((r) => r.seat).sort()).toEqual([...fp.contenders].sort());
    // finish the reroll
    let cur = s!;
    for (const seat of fp.contenders) {
      const req = project(cur, seat).pending!;
      cur = act(cur, { type: 'decide', seat, decisionId: req.id, choice: { kind: 'startingRoll' } }).state;
    }
    expect(cur.firstPlayer!.chosen).not.toBeNull();
    expect(fp.contenders).toContain(cur.firstPlayer!.chosen);
  });

  it('rejects answering the wrong seat\'s roll and a stale id', () => {
    const s = createGame(multiplayerConfig(decks(), { startingPlayer: 'd20' })).state;
    const seat0Req = project(s, 0).pending!;
    const foreign = apply(s, { type: 'decide', seat: 1, decisionId: seat0Req.id, choice: { kind: 'startingRoll' } });
    expect(foreign.error).toMatch(/not your decision/);

    const stale = apply(s, { type: 'decide', seat: 0, decisionId: seat0Req.id + 9999, choice: { kind: 'startingRoll' } });
    expect(stale.error).toMatch(/stale decision/);
  });

  it('conceding mid-roll drops that seat and resolves without it', () => {
    let s = createGame(multiplayerConfig(decks(), { startingPlayer: 'd20' })).state;
    s = act(s, { type: 'concede', seat: 1 }).state;
    expect(s.players[1]!.lost).toBe(true);
    expect(s.open.map((r) => r.seat)).toEqual([0, 2, 3]);
    expect(s.firstPlayer!.chosen).toBeNull(); // the other three still have to roll
    for (const seat of [0, 2, 3] as const) {
      const req = project(s, seat).pending!;
      s = act(s, { type: 'decide', seat, decisionId: req.id, choice: { kind: 'startingRoll' } }).state;
    }
    expect(s.firstPlayer!.chosen).not.toBeNull();
    expect(s.firstPlayer!.chosen).not.toBe(1);
    expect(s.pending).toMatchObject({ kind: 'mulligan' });
  });

  it('everyone conceding mid-roll except one ends the game, not a one-seat roll', () => {
    let s = createGame(multiplayerConfig(decks(), { startingPlayer: 'd20' })).state;
    for (const seat of [1, 2, 3] as const) s = act(s, { type: 'concede', seat }).state;
    expect(s.over).toEqual({ winner: 0 });
    expect(s.open).toEqual([]);
    expect(s.pending).toBeNull();
  });

  it('manual actions are refused during the pregame, roll or mulligan alike', () => {
    const rolling = createGame(multiplayerConfig(decks(), { startingPlayer: 'd20' })).state;
    const duringRoll = apply(rolling, { type: 'manual.roll', seat: 0, sides: 6 });
    expect(duringRoll.error).toMatch(/before the game begins/);

    const duringMulligan = createGame(twoPlayerConfig(fixtures.RED_AGGRO, fixtures.GREEN_STOMPY)).state;
    const duringMull = apply(duringMulligan, { type: 'manual.roll', seat: 0, sides: 6 });
    expect(duringMull.error).toMatch(/before the game begins/);
  });

  it('start() (helpers.ts) rolls through a d20 pregame the same way it keeps hands', () => {
    const r = start(multiplayerConfig(decks(), { startingPlayer: 'd20' }));
    expect(r.state.firstPlayer!.chosen).not.toBeNull();
    expect(r.state.mulligan).toBeNull();
    expect(r.state.turn.number).toBe(1);
  });
});
