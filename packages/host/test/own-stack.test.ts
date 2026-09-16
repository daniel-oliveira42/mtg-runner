/**
 * After you cast, drive should not ask you to respond to your own spell
 * unless hold priority (`fullControl`) is on. Opponent objects on your turn
 * still stop — that is responding to them.
 */
import { describe, expect, it } from 'vitest';
import { findOnBattlefield, fixtures, type Action, type Choice, type DecisionRequest, type GameConfig, type Seat } from '@mtg-runner/engine';
import { DEFAULT_YIELD, Host } from '@mtg-runner/host';

function config(seed: number): GameConfig {
  return {
    seed,
    format: 'freeform',
    defs: fixtures.ALL_FIXTURES,
    players: [
      { name: 'A', deck: fixtures.deck([[fixtures.MOUNTAIN, 20], [fixtures.TEST_RAIDER, 20]]) },
      { name: 'B', deck: fixtures.deck([[fixtures.FOREST, 40]]) },
    ],
  };
}

function passively(req: DecisionRequest): Choice {
  switch (req.kind) {
    case 'attackers':
      return { kind: 'attackers', attackers: [] };
    case 'blockers':
      return { kind: 'blockers', blockers: [] };
    case 'mulligan':
      return { kind: 'mulligan', keep: true };
    default:
      return { kind: 'pass' };
  }
}

async function driveUntil(host: Host, stop: () => boolean, max = 80): Promise<void> {
  for (let i = 0; i < max; i++) {
    const pending = host.getState()?.pending;
    if (!pending || stop()) return;
    const action: Action = { type: 'decide', seat: pending.seat, decisionId: pending.id, choice: passively(pending) };
    await host.submit(action);
  }
  throw new Error(`driveUntil: passou de ${max} decisões sem parar`);
}

async function atMain(seed: number): Promise<Host> {
  const host = new Host();
  host.connect(0 as Seat, () => {});
  host.connect(1 as Seat, () => {});
  await host.create(config(seed));
  await driveUntil(
    host,
    () => host.getState()!.pending?.kind === 'priority' && host.getState()!.turn.active === 0 && host.getState()!.turn.step === 'main1',
  );
  return host;
}

describe('own stack yield', () => {
  it('after casting a creature, does not ask the caster to respond to themselves', async () => {
    const host = await atMain(3);
    const land = host.getState()!.pending as Extract<DecisionRequest, { kind: 'priority' }>;
    const play = land.options.find((o) => o.kind === 'playLand');
    if (play?.kind !== 'playLand') throw new Error('no land');
    await host.submit({ type: 'decide', seat: 0, decisionId: land.id, choice: { kind: 'playLand', objectId: play.objectId } });

    const afterLand = host.getState()!;
    expect(afterLand.stack).toHaveLength(0);
    const p = afterLand.pending as Extract<DecisionRequest, { kind: 'priority' }>;
    expect(p.seat).toBe(0);
    const cast = p.options.find((o) => o.kind === 'cast' && o.name === 'Test Raider');
    if (cast?.kind !== 'cast') throw new Error('no raider');

    await host.submit({ type: 'decide', seat: 0, decisionId: p.id, choice: { kind: 'cast', objectId: cast.objectId } });

    const after = host.getState()!;
    expect(after.stack).toHaveLength(0);
    expect(after.pending?.kind).toBe('priority');
    expect(after.pending?.seat).toBe(0);
    expect(after.turn.step).toBe('main1');
    expect(findOnBattlefield(after, 'Test Raider', 0)).toBeDefined();
  });

  it('fullControl still asks you to respond to your own spell', async () => {
    const host = await atMain(3);
    const land = host.getState()!.pending as Extract<DecisionRequest, { kind: 'priority' }>;
    const play = land.options.find((o) => o.kind === 'playLand');
    if (play?.kind !== 'playLand') throw new Error('no land');
    await host.submit({ type: 'decide', seat: 0, decisionId: land.id, choice: { kind: 'playLand', objectId: play.objectId } });

    const p = host.getState()!.pending as Extract<DecisionRequest, { kind: 'priority' }>;
    const cast = p.options.find((o) => o.kind === 'cast' && o.name === 'Test Raider');
    if (cast?.kind !== 'cast') throw new Error('no raider');
    host.setPolicy(0, { ...DEFAULT_YIELD, fullControl: true, stops: new Set() });
    await host.submit({ type: 'decide', seat: 0, decisionId: p.id, choice: { kind: 'cast', objectId: cast.objectId } });

    const after = host.getState()!;
    expect(after.stack).toHaveLength(1);
    expect(after.stack[0]!.controller).toBe(0);
    expect(after.pending?.kind).toBe('priority');
    expect(after.pending?.seat).toBe(0);
  });

  it('F6 (passTurn + resume) yields the open main; a leftover client pass is not an error', async () => {
    const errors: string[] = [];
    const host = new Host();
    host.connect(0 as Seat, (m) => {
      if (m.type === 'error') errors.push(m.message);
    });
    host.connect(1 as Seat, () => {});
    await host.create(config(3));
    await driveUntil(
      host,
      () => host.getState()!.pending?.kind === 'priority' && host.getState()!.turn.active === 0 && host.getState()!.turn.step === 'main1',
    );

    const staleId = host.getState()!.pending!.id;
    host.setPolicy(0, { ...DEFAULT_YIELD, passTurn: true, stops: new Set() });
    await host.resume();
    expect(host.getState()!.pending!.id).not.toBe(staleId);

    await host.submit({ type: 'decide', seat: 0, decisionId: staleId, choice: { kind: 'pass' } });
    expect(errors).toEqual([]);
  });
});
