/**
 * The table's flow, headless: bots answer their seats, empty priority windows
 * auto-pass, and the loop stops exactly where a person has something to decide.
 */
import { describe, expect, it } from 'vitest';
import { apply, createGame, tripRunaway, type Choice, type DecisionRequest, type PlayerController, type Seat, type StepResult } from '@mtg-runner/engine';
import { LinearBot } from '@mtg-runner/ai';
import { drive } from '../src/game/drive';
import { BOT_SEATS, hasRealDecks, SEATS, tableConfig, tableSetup, YOU } from '../src/game/setup';

/** every seat but yours, the way the table itself fills them (ADR-023) */
const botsOnly = () => new Map<Seat, PlayerController>(BOT_SEATS.map((s) => [s, new LinearBot(s)]));

/**
 * Keeps every seat's opening hand (no mulligans) so these tests — about the
 * priority/combat loop, not the pregame decision — can go straight to it.
 * `drive()` itself correctly stops at a human seat's mulligan pending, same as
 * it would for any other of that seat's decisions; mulligan.test.ts covers that.
 */
function keepAllHands(r: StepResult): StepResult {
  const steps = [...r.steps];
  let cur = r;
  while (cur.pending?.kind === 'mulligan') {
    cur = apply(cur.state, { type: 'decide', seat: cur.pending.seat, decisionId: cur.pending.id, choice: { kind: 'mulligan', keep: true } });
    steps.push(...cur.steps);
  }
  return { ...cur, steps };
}
const start = (seed = 42) => keepAllHands(createGame(tableConfig(seed, 0)));

describe('drive (the table loop)', () => {
  it('stops only where the human really has to choose', async () => {
    const out = await drive(start(), { bots: botsOnly(), holdPriority: false });

    expect(out.error).toBeUndefined();
    expect(out.pending).not.toBeNull();
    expect(out.pending!.seat).toBe(YOU);

    const p = out.pending!;
    if (p.kind === 'priority') {
      // own main always stops (even pass-only); otherwise only stack / plays
      const ownMain = out.state.turn.active === YOU && (out.state.turn.step === 'main1' || out.state.turn.step === 'main2');
      expect(ownMain || out.state.stack.length > 0 || p.options.length > 1).toBe(true);
    }
  });

  it('opens the game on the human main phase, past untap/upkeep/draw', async () => {
    const out = await drive(start(), { bots: botsOnly(), holdPriority: false });
    expect(out.state.turn.number).toBe(1);
    expect(out.state.turn.step).toBe('main1');
    expect(out.pending!.kind).toBe('priority');
    // A hand to play from — seven cards plus the first draw, which only a
    // two-player game skips (`Ruleset.skipFirstDraw`, ADR-008).
    expect(out.state.zones[YOU]!.hand.length).toBe(SEATS.length === 2 ? 7 : 8);
    const p = out.pending as Extract<DecisionRequest, { kind: 'priority' }>;
    expect(p.options.some((o) => o.kind === 'playLand')).toBe(true);
  });

  it('an oversized hand is still playable through the turn — discard only if you end cleanup over the limit', async () => {
    const bots = botsOnly();
    const out = await drive(start(), { bots, holdPriority: false });
    expect(out.state.turn.step).toBe('main1');
    expect(out.pending?.kind).toBe('priority');
    const hand = out.state.zones[YOU]!.hand.length;
    expect(hand).toBeGreaterThan(7);

    const p = out.pending as Extract<DecisionRequest, { kind: 'priority' }>;
    const land = p.options.find((o) => o.kind === 'playLand');
    expect(land).toBeDefined();
    const played = apply(out.state, {
      type: 'decide',
      seat: YOU,
      decisionId: p.id,
      choice: { kind: 'playLand', objectId: land!.objectId },
    });
    expect(played.error).toBeUndefined();
    expect(played.state.turn.active).toBe(YOU);
    expect(played.state.turn.step).toBe('main1');
    expect(played.state.zones[YOU]!.hand.length).toBe(hand - 1);
    // shock/snarl may ask how it enters — still your main, not cleanup discard
    expect(played.pending?.kind).not.toBe('discard');
    expect(['priority', 'enterUntapped']).toContain(played.pending?.kind);
  });

  it('holdPriority stops at the very first window instead', async () => {
    const out = await drive(start(), { bots: botsOnly(), holdPriority: true });
    expect(out.taken).toBe(0);
    expect(out.state.turn.step).toBe('upkeep');
    expect(out.pending!.seat).toBe(YOU);
  });

  it('hands back the whole ordered history, ending in the state it stopped in', async () => {
    const out = await drive(start(), { bots: botsOnly(), holdPriority: false });
    expect(out.steps.length).toBeGreaterThan(10);
    expect(out.steps[0]!.event.type).toBe('gameStarted');

    // Not identity: the engine issues the next `pending` with ctx.set(), which
    // advances the state WITHOUT emitting an event. So the last step is the last
    // thing that happened, and out.state is that plus the pending bookkeeping.
    const last = out.steps[out.steps.length - 1]!.state;
    expect(last.turn.number).toBe(out.state.turn.number);
    expect(last.turn.step).toBe(out.state.turn.step);
    expect(last.battlefield).toEqual(out.state.battlefield);
    expect(last.zones[YOU]!.hand).toEqual(out.state.zones[YOU]!.hand);
  });

  it('own end step stops before cleanup discard — passing main 2 does not skip the turn', async () => {
    const bots = botsOnly();
    const pass = async (cur: StepResult): Promise<StepResult> => {
      const p = cur.pending!;
      const choice: Choice =
        p.kind === 'attackers'
          ? { kind: 'attackers', attackers: [] }
          : p.kind === 'blockers'
            ? { kind: 'blockers', blockers: [] }
            : p.kind === 'targets'
              ? { kind: 'cancel' }
              : { kind: 'pass' };
      const next = apply(cur.state, { type: 'decide', seat: p.seat, decisionId: p.id, choice });
      expect(next.error).toBeUndefined();
      const out = await drive(next, { bots, holdPriority: false });
      expect(out.error).toBeUndefined();
      return { steps: out.steps, state: out.state, pending: out.pending };
    };

    let cur: StepResult = await drive(start(), { bots, holdPriority: false });
    expect(cur.state.turn.step).toBe('main1');
    expect(cur.state.zones[YOU]!.hand.length).toBeGreaterThan(7);

    for (let i = 0; i < 20 && !(cur.pending?.kind === 'priority' && cur.state.turn.step === 'main2'); i++) {
      cur = await pass(cur);
    }
    expect(cur.state.turn.active).toBe(YOU);
    expect(cur.state.turn.step).toBe('main2');
    expect(cur.pending?.kind).toBe('priority');

    cur = await pass(cur);
    expect(cur.state.turn.active).toBe(YOU);
    expect(cur.pending?.kind).not.toBe('discard');
    expect(cur.state.turn.step).toBe('end');

    while (cur.pending && cur.pending.kind !== 'discard' && cur.state.turn.active === YOU) {
      cur = await pass(cur);
    }
    expect(cur.state.turn.active).toBe(YOU);
    expect(cur.state.turn.step).toBe('cleanup');
    expect(cur.pending?.kind).toBe('discard');
  });

  it('a human that only ever passes still finishes the game against the bots', async () => {
    const bots = botsOnly();
    let cur: StepResult = start(7);
    let humanDecisions = 0;

    for (let i = 0; i < 4000; i++) {
      const out = await drive(cur, { bots, holdPriority: false });
      expect(out.error).toBeUndefined();
      if (out.state.over || !out.pending) {
        cur = { steps: out.steps, state: out.state, pending: out.pending };
        break;
      }
      const p = out.pending;
      expect(p.seat).toBe(YOU);
      humanDecisions++;
      // the laziest possible human: pass, never attack, never block, discard whatever's first
      const choice: Choice =
        p.kind === 'attackers'
          ? { kind: 'attackers', attackers: [] }
          : p.kind === 'blockers'
            ? { kind: 'blockers', blockers: [] }
            : p.kind === 'targets'
              ? { kind: 'cancel' }
              : p.kind === 'discard'
                ? { kind: 'discard', objectIds: p.candidates.slice(0, p.count) }
                : p.kind === 'resolveUnscripted'
                  ? { kind: 'done' }
                  : { kind: 'pass' };
      const next = apply(out.state, { type: 'decide', seat: p.seat, decisionId: p.id, choice });
      expect(next.error).toBeUndefined();
      cur = next;
    }

    expect(cur.state.over).not.toBeNull();
    // a player who never acts loses — which bot outlasts the others is their business
    expect(cur.state.over!.winner).not.toBe(YOU);
    expect(cur.state.over!.winner).not.toBeNull();
    expect(humanDecisions).toBeGreaterThan(0);
  });

  it('reports an engine refusal instead of spinning', async () => {
    const s = start();
    const seat = s.pending!.seat; // whoever is asked first
    const liar: PlayerController = { decide: () => ({ kind: 'playLand', objectId: 99999 }) };

    const out = await drive(s, { bots: new Map([[seat, liar]]), holdPriority: false });

    expect(out.error).toMatch(new RegExp(`bot ${seat}`));
    expect(out.state).toBe(s.state); // atomic: an illegal choice moves nothing
    expect(out.pending).toBe(s.pending);
  });

  it('trips loopBreak instead of an error banner when maxDecisions is hit', async () => {
    const bots = new Map<Seat, PlayerController>(SEATS.map((s) => [s, new LinearBot(s)]));
    const out = await drive(start(), { bots, holdPriority: false, maxDecisions: 12 });
    expect(out.error).toBeUndefined();
    expect(out.pending?.kind).toBe('loopBreak');
    expect(out.state.over).toBeNull();
  });

  it('stops so the human can declare the result; bots answering alone draw', async () => {
    const started = start();
    const tripped = tripRunaway(started.state, 'drive');
    expect(tripped.pending?.kind).toBe('loopBreak');

    const human = await drive(tripped, { bots: botsOnly(), holdPriority: false });
    expect(human.error).toBeUndefined();
    expect(human.pending?.kind).toBe('loopBreak');
    expect(human.pending?.seat).toBe(YOU);
    expect(human.state.over).toBeNull();

    const bots = new Map<Seat, PlayerController>(SEATS.map((s) => [s, new LinearBot(s)]));
    const drawn = await drive(tripped, { bots, holdPriority: false });
    expect(drawn.error).toBeUndefined();
    expect(drawn.state.over).toEqual({ winner: null });
  });

  /*
   * The suite runs against whatever decks exist: the committed Commander
   * bundles, or the engine fixtures if someone deleted them. Every assertion
   * above holds either way; these pin the Commander specifics when they apply.
   */
  describe.skipIf(!hasRealDecks)('com os bundles de Commander exportados', () => {
    it('joga Commander: 40 de vida, comandante na zona de comando, 100 cartas', async () => {
      const setup = tableSetup(42, 0);
      expect(setup.real).toBe(true);
      expect(setup.config.format).toBe('commander');

      for (const p of setup.config.players) {
        const total = p.deck.cards.reduce((n, c) => n + c.count, 0) + (p.deck.commanders?.length ?? 0);
        expect(total).toBe(100);
        expect(p.deck.commanders).toHaveLength(1);
      }

      const out = await drive(start(), { bots: botsOnly(), holdPriority: false });
      expect(out.error).toBeUndefined();
      expect(out.state.players.every((p) => p.life === 40)).toBe(true);
      for (const seat of SEATS) {
        expect(out.state.players[seat]!.commanders).toHaveLength(1);
        expect(out.state.zones[seat]!.command).toHaveLength(1);
      }
    });

  });
});
