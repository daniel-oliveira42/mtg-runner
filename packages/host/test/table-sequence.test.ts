/**
 * A table macro through the real Host: one submission, one undo point —
 * Ctrl+Z takes the whole macro back.
 */
import { describe, expect, it } from 'vitest';
import { fixtures, project, type GameConfig, type Seat, type TokenSpec } from '@mtg-runner/engine';
import { Host, type FromWorker } from '@mtg-runner/host';

const FOOD: TokenSpec = { name: 'Test Snack', types: ['Artifact'], subtypes: ['Food'], colors: [], keywords: [] };

function config(): GameConfig {
  return {
    seed: 3,
    format: 'freeform',
    defs: fixtures.ALL_FIXTURES,
    players: [
      { name: 'A', deck: fixtures.RED_AGGRO },
      { name: 'B', deck: fixtures.GREEN_STOMPY },
    ],
    play: 'table',
  };
}

function anchors(sink: FromWorker[]): { seq: number; label: string; seat?: Seat }[] {
  for (let i = sink.length - 1; i >= 0; i--) {
    const m = sink[i]!;
    if (m.type === 'steps' || m.type === 'view') return m.anchors;
  }
  return [];
}

describe('manual.sequence through the Host', () => {
  it('is one undo point, and rewinding it takes every gesture back', async () => {
    const sink: FromWorker[] = [];
    const host = new Host();
    host.connect(0 as Seat, (m) => sink.push(m));
    host.connect(1 as Seat, () => {});
    await host.create(config());
    for (const seat of [0, 1] as Seat[]) {
      const req = project(host.getState()!, seat).pending!;
      await host.submit({ type: 'decide', seat, decisionId: req.id, choice: { kind: 'mulligan', keep: true } });
    }
    const before = host.getState()!;
    const mineBefore = anchors(sink).filter((a) => a.seat === 0).length;

    await host.submit({
      type: 'manual.sequence',
      seat: 0,
      label: 'Lanche',
      actions: [
        { type: 'manual.createToken', seat: 0, token: FOOD, count: 3 },
        { type: 'manual.draw', seat: 0, player: 0, count: 1 },
        { type: 'manual.adjustLife', seat: 0, player: 1, delta: -2 },
      ],
    });
    const mine = anchors(sink).filter((a) => a.seat === 0);
    expect(mine).toHaveLength(mineBefore + 1);
    expect(mine.at(-1)!.label).toBe('macroUsed');

    await host.requestRewind(0 as Seat, mine.at(-1)!.seq);
    const after = host.getState()!;
    expect(after.battlefield).toEqual(before.battlefield);
    expect(after.zones[0]!.hand).toEqual(before.zones[0]!.hand);
    expect(after.players[1]!.life).toBe(before.players[1]!.life);
  });
});
