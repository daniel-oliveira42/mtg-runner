/**
 * Table mode (`play: 'table'`) through the real Host: once the hands are kept
 * nothing is pending, so the drive loop has nothing to run, and the away
 * shortcut passes the turn of a disconnected active seat instead of priority.
 */
import { describe, expect, it } from 'vitest';
import { fixtures, project, type GameConfig, type Seat } from '@mtg-runner/engine';
import { LinearBot } from '@mtg-runner/ai';
import { Host, type FromWorker } from '@mtg-runner/host';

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

async function keepAll(host: Host): Promise<void> {
  for (const seat of [0, 1] as Seat[]) {
    const req = project(host.getState()!, seat).pending!;
    await host.submit({ type: 'decide', seat, decisionId: req.id, choice: { kind: 'mulligan', keep: true } });
  }
}

describe('Host in table mode', () => {
  it('opens turn 1 on untap with nothing pending, and a gesture leaves it that way', async () => {
    const sink: FromWorker[] = [];
    const host = new Host();
    host.connect(0 as Seat, (m) => sink.push(m));
    host.connect(1 as Seat, () => {});
    await host.create(config());
    await keepAll(host);
    expect(host.getState()!.turn).toMatchObject({ number: 1, active: 0, step: 'untap' });
    expect(host.getState()!.pending).toBeNull();

    await host.submit({ type: 'manual.setStep', seat: 0, step: 'main1' });
    expect(host.getState()!.turn.step).toBe('main1');
    expect(host.getState()!.pending).toBeNull();
    expect(sink.some((m) => m.type === 'error')).toBe(false);
  });

  it("awayAct 'pass' hands on the turn of the away active seat; 'bot' is refused", async () => {
    const sink: FromWorker[] = [];
    const host = new Host();
    host.connect(0 as Seat, () => {});
    host.connect(1 as Seat, (m) => sink.push(m));
    await host.create(config());
    await keepAll(host);
    host.disconnect(0 as Seat);

    await host.awayAct(1 as Seat, 0 as Seat, 'bot', new LinearBot(0 as Seat));
    expect(host.hasBot(0 as Seat)).toBe(false);
    expect(sink.some((m) => m.type === 'error' && /no bots/.test(m.message))).toBe(true);

    await host.awayAct(1 as Seat, 0 as Seat, 'pass');
    expect(host.getState()!.turn).toMatchObject({ number: 2, active: 1, step: 'untap' });
  });
});
