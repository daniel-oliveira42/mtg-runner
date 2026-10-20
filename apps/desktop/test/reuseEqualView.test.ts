import { describe, expect, it } from 'vitest';
import { createGame, fixtures, project } from '@mtg-runner/engine';
import { reuseEqualView } from '../src/game/reuseEqualView';

const view = project(createGame({
  seed: 42, format: 'freeform', play: 'table', defs: fixtures.ALL_FIXTURES,
  players: [{ name: 'A', deck: fixtures.RED_AGGRO }, { name: 'B', deck: fixtures.GREEN_STOMPY }],
}).state, 0);

describe('reuse equal final view', () => {
  it('reuses identical clones even with a different property insertion order', () => {
    const copy = structuredClone(view);
    expect(reuseEqualView(view, copy)).toBe(view);
    expect(reuseEqualView(view, Object.fromEntries(Object.entries(copy).reverse()) as typeof view)).toBe(view);
    expect(reuseEqualView(view, view)).toBe(view);
  });

  it('preserves every changed nested field, definition, pending and timing', () => {
    const changes = [
      (v: typeof view) => { v.players[0]!.life--; },
      (v: typeof view) => { v.zones[0]!.hand.reverse(); },
      (v: typeof view) => { v.pending = null; },
      (v: typeof view) => { Object.values(v.defs)[0]!.faces[0]!.name = 'Changed test card'; },
      (v: typeof view) => { v.timing = { tableStartedAt: 1, endedAt: null, turnStartedAt: 2, turnSeat: 0, playerElapsedMs: [0, 0] }; },
    ];
    for (const change of changes) {
      const copy = structuredClone(view);
      change(copy);
      expect(copy).not.toEqual(view);
      expect(reuseEqualView(view, copy)).toBe(copy);
    }
  });

  it('distinguishes null, missing fields and array order', () => {
    expect(reuseEqualView(view, null)).toBeNull();
    expect(reuseEqualView(null, view)).toBe(view);
    const copy = structuredClone(view);
    delete (copy as Partial<typeof view>).pending;
    expect(reuseEqualView(view, copy)).toBe(copy);
  });
});
