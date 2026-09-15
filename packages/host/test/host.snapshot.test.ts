import { describe, expect, it } from 'vitest';
import { fixtures, type Seat } from '@mtg-runner/engine';
import { Host } from '@mtg-runner/host';

describe('Host snapshot (ADR-043 hibernation)', () => {
  it('restores state and re-projects after restore', async () => {
    const host = new Host();
    await host.create({
      seed: 1,
      format: 'freeform',
      defs: fixtures.ALL_FIXTURES,
      players: [
        { name: 'a', deck: fixtures.RED_AGGRO },
        { name: 'b', deck: fixtures.GREEN_STOMPY },
      ],
    });
    const snap = host.snapshot();
    expect(snap).not.toBeNull();

    const views: unknown[] = [];
    const host2 = new Host();
    host2.restore(snap!);
    host2.connect(0 as Seat, (m) => views.push(m));
    expect(views[0]).toMatchObject({ type: 'view' });
    expect(views.some((m) => m && typeof m === 'object' && (m as { type?: string }).type === 'presence')).toBe(true);
    expect(host2.getState()?.turn.number).toBe(snap!.state.turn.number);
  });
});
