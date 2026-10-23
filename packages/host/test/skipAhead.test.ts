import { describe, expect, it } from 'vitest';
import {
  fixtures, priorityOptions, type CardDefinition, type Choice, type DecisionRequest, type GameState,
  type PlayerController, type Seat, type Step,
} from '@mtg-runner/engine';
import {
  DEFAULT_YIELD, Host, interruptsSkipAhead, parsePolicy, reachedSkipAhead, wirePolicy,
  type FromWorker, type HostSnapshot, type SkipAhead, type SkipAheadMode, type YieldPolicy,
} from '@mtg-runner/host';
import { atStep, mono, multiplayerConfig, passUntil, place, start } from '../../engine/test/helpers';

const endDraw: CardDefinition = {
  ...fixtures.TEST_CLERIC, oracleId: 'skip-end-draw',
  faces: [{ ...fixtures.TEST_CLERIC.faces[0]!, name: 'End Draw', script: {
    abilities: [{ kind: 'triggered', trigger: { on: 'endStep', whose: 'you' }, effect: { op: 'draw', player: 'controller', count: 1 } }],
  } }],
};
const endTarget: CardDefinition = {
  ...endDraw, oracleId: 'skip-end-target',
  faces: [{ ...endDraw.faces[0]!, name: 'End Target', script: {
    abilities: [{ kind: 'triggered', trigger: { on: 'endStep', whose: 'you' }, targets: [{ kind: 'any' }],
      effect: { op: 'dealDamage', amount: 1, to: { target: 0 } } }],
  } }],
};

function passive(req: DecisionRequest): Choice {
  switch (req.kind) {
    case 'attackers': return { kind: 'attackers', attackers: [] };
    case 'blockers': return { kind: 'blockers', blockers: [] };
    case 'discard': return { kind: 'discard', objectIds: req.candidates.slice(0, req.count) };
    default: return { kind: 'pass' };
  }
}
const passiveBot: PlayerController = { decide: async (_v, req) => passive(req) };

/** Real engine state, with an explicit priority stop for seat 0 at the chosen window. */
function windowState(active: Seat = 0, step: Step = 'main2', count = 2, permanent?: CardDefinition, permanentSeat: Seat = 1): GameState {
  const decks = Array.from({ length: count }, (_, i) => mono(i === permanentSeat && permanent ? permanent : fixtures.MOUNTAIN));
  let state = start(multiplayerConfig(decks, { defs: [...fixtures.ALL_FIXTURES, endDraw, endTarget] })).state;
  if (permanent) state = place(state, permanentSeat, permanent.faces[0]!.name);
  state = passUntil(state, atStep(active, step));
  const prepared = structuredClone(state);
  prepared.turn.priority = 0;
  prepared.turn.passed = [];
  prepared.pending = { id: prepared.counters.decision++, seat: 0, kind: 'priority', step, options: priorityOptions(prepared, 0) };
  return prepared;
}

async function table(state = windowState(), bots?: Map<Seat, PlayerController>) {
  const received: FromWorker[] = [];
  const host = new Host({ bots: bots ?? new Map(state.players.slice(1).map((p) => [p.seat, passiveBot])) });
  host.connect(0, (m) => received.push(m));
  host.setPolicy(0, { ...DEFAULT_YIELD, holdOnce: true });
  await host.start({ state, pending: state.pending, steps: [] });
  return { host, received };
}

function armed(host: Host, mode: SkipAheadMode, id = 'command'): YieldPolicy {
  const state = host.getState()!;
  return { ...DEFAULT_YIELD, skipAhead: { mode, id, fromTurn: state.turn.number, decisionId: state.pending!.id } };
}
function policy(host: Host) { return host.snapshot()!.policies.find((p) => p.seat === 0)!.policy; }
async function answer(host: Host) {
  const req = host.getState()!.pending!;
  await host.submit({ type: 'decide', seat: req.seat, decisionId: req.id, choice: passive(req) });
}

describe('skip-ahead destinations', () => {
  it.each([2, 4])('pass-turn lets bots continue to the next own main with %i players', async (count) => {
    for (const step of ['main1', 'main2', 'end'] as const) {
      const { host, received } = await table(windowState(0, step, count));
      const fromTurn = host.getState()!.turn.number;
      const command = armed(host, 'nextTurn');
      host.setPolicy(0, command);
      await host.resume();
      // Mandatory choices remain real decisions; completing one resumes the command.
      for (let i = 0; i < 10 && host.getState()!.pending?.kind !== 'priority'; i++) {
        expect(['attackers', 'discard']).toContain(host.getState()!.pending?.kind);
        await answer(host);
      }
      expect(host.getState()!.turn).toMatchObject({ number: fromTurn + count, active: 0, step: 'main1' });
      expect(host.getState()!.pending).toMatchObject({ kind: 'priority', seat: 0 });
      expect(policy(host).skipAhead).toBeUndefined();
      expect(policy(host).holdOnce).toBe(false);
      expect(received).toContainEqual({ type: 'skipAheadStatus', seat: 0, id: 'command', mode: null, holdOnce: false });
      // A duplicate command cannot skip the opponent’s turn after completion.
      host.setPolicy(0, command);
      await host.resume();
      expect(host.getState()!.turn).toMatchObject({ number: fromTurn + count, active: 0, step: 'main1' });
    }
  });

  it.each(['fullControl', 'upkeepStop'] as const)('pass-turn respects %s after the turn changes', async (preference) => {
    const { host } = await table(windowState(0, 'end'));
    const fromTurn = host.getState()!.turn.number;
    host.setPolicy(0, {
      ...armed(host, 'nextTurn'),
      fullControl: preference === 'fullControl',
      stops: new Set(preference === 'upkeepStop' ? ['upkeep'] : []),
    });
    await host.resume();
    for (let i = 0; i < 10 && host.getState()!.pending?.kind !== 'priority'; i++) await answer(host);
    expect(host.getState()!.turn).toMatchObject({ number: fromTurn + 1, active: 1, step: 'upkeep' });
    expect(host.getState()!.pending).toMatchObject({ kind: 'priority', seat: 0 });
    expect(policy(host).skipAhead).toBeUndefined();
    expect(policy(host).holdOnce).toBe(false);
  });

  it.each(['endOfTurn', 'actionOrEnd'] as const)('%s stops at own end, overriding every yielding preference', async (mode) => {
    const { host, received } = await table();
    host.setPolicy(0, { ...armed(host, mode), fullControl: true, holdOnce: true, stops: new Set(['combat']) });
    await host.resume();
    expect(host.getState()!.turn.step).toBe('end');
    expect(host.getState()!.pending).toMatchObject({ kind: 'priority', seat: 0 });
    expect(policy(host)).toMatchObject({ holdOnce: true });
    expect(policy(host).skipAhead).toBeUndefined();
    expect(received).toContainEqual({ type: 'skipAheadStatus', seat: 0, id: 'command', mode: null, holdOnce: true });
  });

  it('E stops on another player’s end step with its trigger still on the stack', async () => {
    const { host } = await table(windowState(1, 'main2', 2, endDraw));
    host.setPolicy(0, armed(host, 'endOfTurn'));
    await host.resume();
    expect(host.getState()!.turn).toMatchObject({ active: 1, step: 'end' });
    expect(host.getState()!.pending).toMatchObject({ kind: 'priority', seat: 0 });
    expect(host.getState()!.stack).toHaveLength(1);
  });

  it('arming at the current end destination leaves the same window open', async () => {
    const { host } = await table(windowState(1, 'end'));
    const id = host.getState()!.pending!.id;
    host.setPolicy(0, armed(host, 'endOfTurn'));
    await host.resume();
    expect(host.getState()!.pending!.id).toBe(id);
    expect(policy(host).skipAhead).toBeUndefined();
  });

  it('choosing an end-step trigger’s target does not consume the promised priority stop', async () => {
    const { host } = await table(windowState(0, 'main2', 2, endTarget, 0));
    host.setPolicy(0, armed(host, 'endOfTurn'));
    await host.resume();
    const req = host.getState()!.pending;
    if (req?.kind !== 'targets') throw new Error('expected an end-step trigger target');
    expect(policy(host)).toMatchObject({ holdOnce: true });
    await host.submit({ type: 'decide', seat: 0, decisionId: req.id, choice: { kind: 'targets', targets: req.legal.map((l) => l[0]!) } });
    expect(host.getState()!.pending).toMatchObject({ kind: 'priority', seat: 0 });
    expect(host.getState()!.turn.step).toBe('end');
    expect(host.getState()!.stack).toHaveLength(1);
  });

  it.each([2, 4])('B stops at the previous living player’s end in a %i-player drive', async (count) => {
    const { host } = await table(windowState(1, 'main2', count));
    host.setPolicy(0, armed(host, 'beforeMyTurn'));
    await host.resume();
    expect(host.getState()!.turn).toMatchObject({ active: count - 1, step: 'end' });
    expect(host.getState()!.pending).toMatchObject({ kind: 'priority', seat: 0 });
    expect(policy(host).skipAhead).toBeUndefined();
  });

  it('B recomputes the preceding player after an elimination', async () => {
    const state = windowState(1, 'main2', 4);
    state.players[3]!.lost = true;
    const { host } = await table(state);
    host.setPolicy(0, armed(host, 'beforeMyTurn'));
    await host.resume();
    expect(host.getState()!.turn).toMatchObject({ active: 2, step: 'end' });
    expect(host.getState()!.pending?.seat).toBe(0);
  });

  it('B falls back at the next own turn if the preceding end no longer exists', () => {
    const state = windowState();
    const skip: SkipAhead = { mode: 'beforeMyTurn', id: 'b', fromTurn: state.turn.number, decisionId: state.pending!.id };
    state.turn.number++;
    state.turn.step = 'upkeep';
    expect(reachedSkipAhead(state, 0, skip)).toBe(true);
  });

  it('mandatory decisions stay manual and retain the advance until its destination', async () => {
    const { host } = await table(windowState(0, 'main1', 4));
    host.setPolicy(0, armed(host, 'beforeMyTurn'));
    await host.resume();
    expect(host.getState()!.pending?.kind).toBe('discard');
    expect(policy(host).skipAhead?.mode).toBe('beforeMyTurn');
    await answer(host);
    expect(host.getState()!.turn).toMatchObject({ active: 3, step: 'end' });
    expect(host.getState()!.pending?.seat).toBe(0);
  });
});

describe('R action interruption', () => {
  it('catches a bot’s spell before seat 0 can auto-pass its response', async () => {
    const state = windowState(1, 'main1', 2, fixtures.TEST_RAIDER);
    state.players[1]!.mana = { R: 1 };
    const bot: PlayerController = { decide: async (_v, req) => {
      if (req.kind === 'priority') {
        const cast = req.options.find((o) => o.kind === 'cast');
        if (cast?.kind === 'cast') return { kind: 'cast', objectId: cast.objectId };
      }
      return passive(req);
    } };
    const { host } = await table(state, new Map([[1, bot]]));
    host.setPolicy(0, armed(host, 'actionOrEnd'));
    await host.resume();
    expect(host.getState()!.stack).toHaveLength(1);
    expect(host.getState()!.pending).toMatchObject({ kind: 'priority', seat: 0 });
    expect(host.getState()!.turn.step).toBe('main1');
    expect(policy(host).skipAhead).toBeUndefined();
  });

  it('catches an activated ability before resolution', async () => {
    const state = windowState(1, 'main1', 2, fixtures.TEST_RECLAIMER);
    const bot: PlayerController = { decide: async (_v, req) => {
      if (req.kind === 'priority') {
        const activation = req.options.find((o) => o.kind === 'activate');
        if (activation?.kind === 'activate') return { kind: 'activate', objectId: activation.objectId, abilityIndex: activation.abilityIndex };
      }
      return passive(req);
    } };
    const { host } = await table(state, new Map([[1, bot]]));
    host.setPolicy(0, armed(host, 'actionOrEnd'));
    await host.resume();
    expect(host.getState()!.stack).toHaveLength(1);
    expect(host.getState()!.pending).toMatchObject({ kind: 'priority', seat: 0 });
    expect(policy(host).skipAhead).toBeUndefined();
  });

  it('observes the events of the incoming submitted action, including a triggered ability', async () => {
    const state = windowState(1, 'main2', 2, fixtures.TEST_CLERIC);
    const { host } = await table(state);
    host.setPolicy(0, armed(host, 'actionOrEnd'));
    const objectId = host.getState()!.zones[1]!.hand[0]!;
    await host.submit({ type: 'manual.moveCard', seat: 1, objectId, to: 'battlefield' });
    expect(host.getState()!.pending).toMatchObject({ kind: 'priority', seat: 0 });
    expect(host.getState()!.stack.some((s) => s.controller === 1)).toBe(true);
    expect(policy(host).skipAhead).toBeUndefined();
  });

  it('stops after an actual attack declaration, before combat damage', async () => {
    const state = windowState(1, 'beginCombat', 2, fixtures.TEST_RAIDER);
    const bot: PlayerController = { decide: async (_v, req) => req.kind === 'attackers'
      ? { kind: 'attackers', attackers: req.candidates.map((c) => ({ objectId: c.objectId, defender: 0 })) }
      : passive(req) };
    const { host } = await table(state, new Map([[1, bot]]));
    host.setPolicy(0, armed(host, 'actionOrEnd'));
    await host.resume();
    expect(host.getState()!.turn.step).toBe('declareAttackers');
    expect(host.getState()!.pending).toMatchObject({ kind: 'priority', seat: 0 });
    expect(host.getState()!.players[0]!.life).toBe(state.players[0]!.life);
    expect(policy(host).skipAhead).toBeUndefined();
  });

  it('ignores self events, mana production and empty attack declarations', () => {
    expect(interruptsSkipAhead({ type: 'manaChanged', seat: 1, pip: 'R', delta: 1, total: 1 }, 0)).toBe(false);
    expect(interruptsSkipAhead({ type: 'attackersDeclared', seat: 1, attackers: [] }, 0)).toBe(false);
    expect(interruptsSkipAhead({ type: 'attackersDeclared', seat: 0, attackers: [{ objectId: 1, defender: 1 }] }, 0)).toBe(false);
    const state = windowState();
    const id = state.zones[0]!.hand[0]!;
    expect(interruptsSkipAhead({ type: 'triggerPushed', stackId: 1, sourceObjectId: id, sourceCardId: state.objects[id]!.cardId,
      name: 'Self trigger', controller: 0, description: '', targets: [] }, 0)).toBe(false);
  });
});

describe('skip-ahead lifecycle', () => {
  it('completed duplicate options do not rearm or pass the destination', async () => {
    const { host } = await table();
    const command = armed(host, 'endOfTurn');
    host.setPolicy(0, command);
    await host.resume();
    const pending = host.getState()!.pending!.id;
    host.setPolicy(0, command);
    await host.resume();
    expect(host.getState()!.pending!.id).toBe(pending);
    expect(policy(host)).toMatchObject({ holdOnce: true });
    expect(policy(host).skipAhead).toBeUndefined();
  });

  it('replaces modes and cancels without needing another visible priority window', async () => {
    const { host } = await table();
    const old = armed(host, 'beforeMyTurn', 'old');
    host.setPolicy(0, old);
    host.setPolicy(0, armed(host, 'actionOrEnd', 'new'));
    host.setPolicy(0, old);
    expect(policy(host).skipAhead?.id).toBe('new');
    host.setPolicy(0, { ...DEFAULT_YIELD, holdOnce: true });
    await host.resume();
    expect(host.getState()!.turn.step).toBe('main2');
    expect(policy(host).skipAhead).toBeUndefined();
  });

  it('F6 replaces a selective advance and still expires at the next main 1', async () => {
    const { host } = await table();
    host.setPolicy(0, armed(host, 'endOfTurn'));
    host.setPolicy(0, { ...DEFAULT_YIELD, passTurn: true, passTurnFrom: host.getState()!.turn.number });
    await host.resume();
    expect(host.getState()!.turn).toMatchObject({ active: 0, step: 'main1' });
    expect(host.getState()!.turn.number).toBeGreaterThan(1);
    expect(policy(host).passTurn).toBe(false);
    expect(policy(host).skipAhead).toBeUndefined();
  });

  it('rejects stale decision/turn anchors', async () => {
    const { host } = await table();
    const command = armed(host, 'endOfTurn');
    command.skipAhead!.decisionId++;
    host.setPolicy(0, command);
    await host.resume();
    expect(host.getState()!.turn.step).toBe('main2');
    expect(policy(host).skipAhead).toBeUndefined();
  });

  it('restores active commands and consumed identities through JSON snapshots', async () => {
    const { host } = await table();
    const command = armed(host, 'endOfTurn');
    host.setPolicy(0, command);
    const restored = new Host({ bots: new Map([[1, passiveBot]]) });
    restored.restore(JSON.parse(JSON.stringify(host.snapshot())));
    await restored.resume();
    expect(restored.getState()!.turn.step).toBe('end');
    const restoredAgain = new Host({ bots: new Map([[1, passiveBot]]) });
    restoredAgain.restore(JSON.parse(JSON.stringify(restored.snapshot())));
    const id = restoredAgain.getState()!.pending!.id;
    restoredAgain.setPolicy(0, command);
    await restoredAgain.resume();
    expect(restoredAgain.getState()!.pending!.id).toBe(id);
    expect(policy(restoredAgain).skipAhead).toBeUndefined();
  });

  it('clears on rewind and restart and does not rearm a delayed command', async () => {
    const { host, received } = await table();
    await answer(host);
    const steps = received.filter((m) => m.type === 'steps').at(-1)!;
    const to = steps.anchors[0]!.seq;
    const command = armed(host, 'endOfTurn');
    host.setPolicy(0, command);
    await host.requestRewind(0, to);
    expect(policy(host).skipAhead).toBeUndefined();
    expect(host.getState()!.pending?.seat).toBe(0);
    host.setPolicy(0, armed(host, 'beforeMyTurn', 'restart-command'));
    await host.restart(0, multiplayerConfig([mono(fixtures.MOUNTAIN), mono(fixtures.MOUNTAIN)]));
    expect(policy(host).skipAhead).toBeUndefined();
    expect(policy(host).holdOnce).toBe(false);
    host.setPolicy(0, command);
    expect(policy(host).skipAhead).toBeUndefined();
  });

  it('clears at game over', async () => {
    const { host } = await table();
    host.setPolicy(0, armed(host, 'beforeMyTurn'));
    await host.submit({ type: 'concede', seat: 1 });
    expect(host.getState()!.over).toBeTruthy();
    expect(policy(host).skipAhead).toBeUndefined();
    expect(policy(host).holdOnce).toBe(false);
  });

  it('parses the new wire shape without changing older policy defaults', () => {
    const command: YieldPolicy = { ...DEFAULT_YIELD, skipAhead: { mode: 'actionOrEnd', id: 'r', fromTurn: 1, decisionId: 2 } };
    expect(parsePolicy(wirePolicy(command))).toEqual(command);
    expect(parsePolicy({ fullControl: false, passTurn: false, stops: [] }).skipAhead).toBeUndefined();
    expect(parsePolicy({ ...wirePolicy(command), skipAhead: { ...command.skipAhead!, mode: 'bogus' as SkipAheadMode } }).skipAhead).toBeUndefined();
    expect(parsePolicy({ ...wirePolicy(command), passTurn: true }).skipAhead).toBeUndefined();
  });

  it('refuses a command identity longer than a client sends', async () => {
    const { host } = await table();
    const wire = wirePolicy({ ...armed(host, 'endOfTurn', '0b7f5a1e-3c2d-4e5f-8a9b-1c2d3e4f5a6b'), holdOnce: true });
    expect(parsePolicy(wire).skipAhead).toEqual(wire.skipAhead);
    expect(parsePolicy({ ...wire, skipAhead: { ...wire.skipAhead!, id: 'x'.repeat(64) } }).skipAhead?.id).toHaveLength(64);
    const oversized = { ...wire, skipAhead: { ...wire.skipAhead!, id: 'x'.repeat(65) } };
    expect(parsePolicy(oversized).skipAhead).toBeUndefined();
    host.setPolicy(0, parsePolicy(oversized));
    await host.resume();
    expect(host.getState()!.turn.step).toBe('main2');
    expect(policy(host).skipAhead).toBeUndefined();
    expect(host.snapshot()!.skipAheadSeen).toEqual([]);
  });

  it('keeps only the most recent identities, so a flood of them cannot grow the snapshot', async () => {
    const { host } = await table();
    const command = armed(host, 'endOfTurn');
    host.setPolicy(0, command);
    await host.resume();
    const pending = host.getState()!.pending!.id;
    const stale = (id: string): YieldPolicy => {
      const p = armed(host, 'endOfTurn', id);
      return { ...p, skipAhead: { ...p.skipAhead!, decisionId: pending + 1 } };
    };
    const seen = () => host.snapshot()!.skipAheadSeen!.find((s) => s.seat === 0)!.ids;
    for (let i = 1; i < Host.SKIP_AHEAD_SEEN_CAP; i++) host.setPolicy(0, stale(`stale-${i}`));
    expect(seen()).toHaveLength(Host.SKIP_AHEAD_SEEN_CAP);
    // Still among the most recent: the completed command cannot rearm.
    host.setPolicy(0, command);
    await host.resume();
    expect(host.getState()!.pending!.id).toBe(pending);
    expect(policy(host).skipAhead).toBeUndefined();
    for (let i = 0; i < 5000; i++) host.setPolicy(0, stale(`flood-${i}`));
    expect(seen()).toHaveLength(Host.SKIP_AHEAD_SEEN_CAP);
    expect(seen().at(-1)).toBe('flood-4999');
    expect(seen()).not.toContain('command');
  });

  it('restores at most the cap of identities, without any longer than a client sends', async () => {
    const { host } = await table();
    const snap = JSON.parse(JSON.stringify(host.snapshot())) as HostSnapshot;
    const ids = Array.from({ length: Host.SKIP_AHEAD_SEEN_CAP * 2 }, (_, i) => `old-${i}`);
    snap.skipAheadSeen = [{ seat: 0, ids: [...ids, 'x'.repeat(65)] }];
    const restored = new Host({ bots: new Map([[1, passiveBot]]) });
    restored.restore(snap);
    expect(restored.snapshot()!.skipAheadSeen).toEqual([{ seat: 0, ids: ids.slice(-Host.SKIP_AHEAD_SEEN_CAP) }]);
  });
});
