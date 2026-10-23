import { describe, expect, it } from 'vitest';
import { createGame, fixtures, project, type ObjectView, type PlayerView } from '@mtg-runner/engine';
import { shareView } from '../src/game/shareView';
import { AnimationQueue } from '../src/game/animationQueue';

const view = project(createGame({
  seed: 42, format: 'freeform', play: 'table', defs: fixtures.ALL_FIXTURES,
  players: [{ name: 'A', deck: fixtures.RED_AGGRO }, { name: 'B', deck: fixtures.GREEN_STOMPY }],
}).state, 0);

/** The same view with three of the viewer's hand cards on the battlefield, as plain JSON. */
function withBoard(): PlayerView {
  const v = structuredClone(view);
  const hand = v.zones[0]!.hand.filter((c): c is ObjectView => !('hidden' in c)).slice(0, 3);
  v.battlefield = hand.map((c) => ({ ...c, zone: 'battlefield' as const }));
  return v;
}

describe('shareView', () => {
  it('reuses identical clones even with a different property insertion order', () => {
    const copy = structuredClone(view);
    expect(shareView(view, copy)).toBe(view);
    expect(shareView(view, Object.fromEntries(Object.entries(copy).reverse()) as typeof view)).toBe(view);
    expect(shareView(view, view)).toBe(view);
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
      const shared = shareView(view, copy)!;
      expect(shared).not.toBe(view);
      expect(shared).toEqual(copy);
    }
  });

  it('distinguishes null, missing fields and array order', () => {
    expect(shareView(view, null)).toBeNull();
    expect(shareView(null, view)).toBe(view);
    const copy = structuredClone(view);
    delete (copy as Partial<typeof view>).pending;
    expect(shareView(view, copy)).toEqual(copy);
    expect(shareView(view, copy)).not.toBe(view);
  });

  it('a tap keeps every other card, every player and every definition as the same object', () => {
    const before = withBoard();
    const after = structuredClone(before);
    after.battlefield[1]!.tapped = true;
    const shared = shareView(before, after)!;
    expect(shared.battlefield[1]).toEqual(after.battlefield[1]);
    expect(shared.battlefield[1]).not.toBe(before.battlefield[1]);
    expect(shared.battlefield[0]).toBe(before.battlefield[0]);
    expect(shared.battlefield[2]).toBe(before.battlefield[2]);
    expect(shared.players).toBe(before.players);
    expect(shared.zones).toBe(before.zones);
    expect(shared.defs).toBe(before.defs);
  });

  it('matches cards by objectId, so a card leaving the middle of a row keeps the ones after it', () => {
    const before = withBoard();
    const after = structuredClone(before);
    after.battlefield.splice(0, 1);
    const shared = shareView(before, after)!;
    expect(shared.battlefield).toEqual(after.battlefield);
    expect(shared.battlefield[0]).toBe(before.battlefield[1]);
    expect(shared.battlefield[1]).toBe(before.battlefield[2]);
  });
});

describe('AnimationQueue shares views between steps', () => {
  it('each step, and the board on drain, reuse the cards the step did not touch', () => {
    const q = new AnimationQueue(() => 0);
    const first = withBoard();
    q.replace(first, null);
    const tapped = structuredClone(first);
    tapped.battlefield[0]!.tapped = true;
    q.push([{ event: { type: 'tapped', objectId: tapped.battlefield[0]!.objectId, tapped: true } as never, seq: 1, view: tapped }], null, structuredClone(tapped));
    const shown = q.getSnapshot().view!;
    expect(shown.battlefield[0]!.tapped).toBe(true);
    expect(shown.battlefield[0]).not.toBe(first.battlefield[0]);
    expect(shown.battlefield[1]).toBe(first.battlefield[1]);
    expect(shown.defs).toBe(first.defs);
  });
});
