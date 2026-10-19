import { describe, expect, it } from 'vitest';
import { fixtures, type GameConfig, type PlayerController } from '@mtg-runner/engine';
import { Host, routeSeatMessage, type FromWorker } from '@mtg-runner/host';

const config: GameConfig = {
  seed: 7, format: 'freeform', play: 'table', defs: fixtures.ALL_FIXTURES,
  players: [{ name: 'A', deck: fixtures.RED_AGGRO }, { name: 'B', deck: fixtures.GREEN_STOMPY }],
};

describe('identified life action replies', () => {
  it('replies to the originator after the host has applied the action', async () => {
    const host = new Host();
    const events: FromWorker[] = [];
    host.connect(0, (m) => events.push(m));
    await host.create(config);
    for (let i = 0; i < 8; i++) {
      const pending = host.getState()!.pending;
      if (!pending || (pending.kind !== 'startingRoll' && pending.kind !== 'mulligan')) break;
      await host.submit({ type: 'decide', seat: pending.seat, decisionId: pending.id,
        choice: pending.kind === 'startingRoll' ? { kind: 'startingRoll' } : { kind: 'mulligan', keep: true } });
    }
    const replies: FromWorker[] = [];
    const hooks = { makeBot: () => ({} as PlayerController), reply: (m: FromWorker) => replies.push(m) };
    const before = host.getState()!.players[0]!.life;
    await routeSeatMessage(host, 0, JSON.stringify({ type: 'manual.adjustLife', seat: 0, player: 0, delta: -3, requestId: 'life-1' }), hooks);
    expect(replies.at(-1)).toEqual({ type: 'actionResult', requestId: 'life-1', ok: true, life: before - 3 });
    await routeSeatMessage(host, 1, JSON.stringify({ type: 'manual.adjustLife', seat: 1, player: 0, delta: 2 }), hooks);
    await routeSeatMessage(host, 0, JSON.stringify({ type: 'manual.adjustLife', seat: 0, player: 0, delta: -1, requestId: 'life-remote' }), hooks);
    expect(replies.at(-1)).toEqual({ type: 'actionResult', requestId: 'life-remote', ok: true, life: before - 2 });
    await routeSeatMessage(host, 0, JSON.stringify({ type: 'manual.setLife', seat: 1, player: 0, life: 9, requestId: 'life-2' }), hooks);
    expect(replies.at(-1)).toEqual({ type: 'actionResult', requestId: 'life-2', ok: false });
    await routeSeatMessage(host, 0, JSON.stringify({ type: 'manual.setLife', seat: 0, player: 0, life: 1.5, requestId: 'life-3' }), hooks);
    expect(replies.at(-1)).toEqual({ type: 'actionResult', requestId: 'life-3', ok: false, life: before - 2 });
  });
});
