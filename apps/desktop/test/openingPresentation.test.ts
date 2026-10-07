import { describe, expect, it, vi } from 'vitest';
import { apply, createGame, fixtures, project, type ObjectView } from '@mtg-runner/engine';
import { OpeningPresentation } from '../src/ui/openingPresentation';

const hand = (...ids: number[]): ObjectView[] => ids.map((objectId) => ({ objectId }) as ObjectView);
const tick = async () => { await Promise.resolve(); };

function fixture() {
  const requests: { finish: () => void; signal: AbortSignal }[] = [];
  const prepare = vi.fn((_hand: readonly ObjectView[], signal: AbortSignal) => new Promise<void>((finish) => {
    requests.push({ finish, signal });
  }));
  return { controller: new OpeningPresentation(prepare), requests, prepare };
}

describe('opening hand presentation', () => {
  it('waits for the complete queued hand and image preparation before entering', async () => {
    const { controller, requests, prepare } = fixture();
    controller.update(hand(1), false);
    controller.update(hand(1, 2), false);
    expect(prepare).not.toHaveBeenCalled();
    expect(controller.getSnapshot().hand).toEqual([]);
    controller.update(hand(1, 2), true);
    requests[0].finish();
    await tick();
    expect(controller.getSnapshot()).toMatchObject({ phase: 'entering', hand: hand(1, 2) });
    controller.enterComplete(controller.getSnapshot().generation);
    expect(controller.getSnapshot().phase).toBe('ready');
  });

  it('freezes the outgoing hand and waits for both exit and image readiness', async () => {
    const { controller, requests } = fixture();
    controller.update(hand(1, 2, 3), true);
    requests[0].finish();
    await tick();
    controller.enterComplete(controller.getSnapshot().generation);
    controller.update(hand(2, 3), false);
    controller.update([], false);
    controller.update(hand(4), false);
    controller.update(hand(4, 5, 6), true);
    requests[1].finish();
    await tick();
    expect(controller.getSnapshot()).toMatchObject({ phase: 'exiting', hand: hand(1, 2, 3) });
    controller.exitComplete();
    expect(controller.getSnapshot()).toMatchObject({ phase: 'entering', hand: hand(4, 5, 6) });
  });

  it('can finish exit before preparation, without revealing the intermediate hand', async () => {
    const { controller, requests } = fixture();
    controller.update(hand(1), true);
    requests[0].finish();
    await tick();
    controller.update([], false);
    controller.exitComplete();
    controller.update(hand(2), true);
    expect(controller.getSnapshot()).toMatchObject({ phase: 'preparing', hand: [] });
    requests[1].finish();
    await tick();
    expect(controller.getSnapshot()).toMatchObject({ phase: 'entering', hand: hand(2) });
  });

  it('does not replay the hand when another seat acts or keep opens the bottom decision', async () => {
    const { controller, requests, prepare } = fixture();
    controller.update(hand(1, 2), true);
    requests[0].finish();
    await tick();
    controller.enterComplete(controller.getSnapshot().generation);
    const before = controller.getSnapshot();
    controller.update(hand(1, 2), false);
    controller.update(hand(1, 2), true);
    expect(controller.getSnapshot()).toBe(before);
    expect(prepare).toHaveBeenCalledOnce();
  });

  it('ignores stale completions after replacement or disposal', async () => {
    const { controller, requests } = fixture();
    controller.update(hand(1), true);
    const oldGeneration = controller.getSnapshot().generation;
    controller.update(hand(2), true);
    expect(requests[0].signal.aborted).toBe(true);
    requests[0].finish();
    await tick();
    expect(controller.getSnapshot().phase).toBe('preparing');
    requests[1].finish();
    await tick();
    controller.enterComplete(oldGeneration);
    expect(controller.getSnapshot().phase).toBe('entering');
    controller.update(hand(3), true);
    controller.dispose();
    requests[2].finish();
    await tick();
    controller.exitComplete();
    expect(controller.getSnapshot()).toMatchObject({ phase: 'preparing', hand: [] });
  });

  it('handles real opening and consecutive mulligan steps without partial hands', async () => {
    const controller = new OpeningPresentation(async () => {});
    let result = createGame({ seed: 42, format: 'freeform', defs: fixtures.ALL_FIXTURES,
      players: [{ name: 'A', deck: fixtures.RED_AGGRO }, { name: 'B', deck: fixtures.GREEN_STOMPY }] });
    for (let i = 0; i < 3; i++) {
      for (const step of result.steps) {
        const view = project(step.state, 0);
        controller.update(view.zones[0].hand as ObjectView[], false);
        if (controller.getSnapshot().phase === 'exiting') controller.exitComplete();
      }
      expect(controller.getSnapshot().hand).toHaveLength(0);
      controller.update(project(result.state, 0).zones[0].hand as ObjectView[], true);
      await tick();
      expect(controller.getSnapshot().hand).toHaveLength(7);
      controller.enterComplete(controller.getSnapshot().generation);
      const decision = result.state.open.find((d) => d.seat === 0)!;
      result = apply(result.state, { type: 'decide', seat: 0, decisionId: decision.id, choice: { kind: 'mulligan', keep: false } });
    }
    controller.dispose();
  });
});
