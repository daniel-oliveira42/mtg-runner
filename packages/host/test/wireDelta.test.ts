import { describe, expect, it } from 'vitest';
import { createGame, fixtures, project, type PlayerView } from '@mtg-runner/engine';
import { WireDelta, hydrateWire, type FromWorker, type WireCache, type WireMessage } from '@mtg-runner/host';

const view = project(createGame({
  seed: 42, format: 'freeform', play: 'table', defs: fixtures.ALL_FIXTURES,
  players: [{ name: 'A', deck: fixtures.RED_AGGRO }, { name: 'B', deck: fixtures.GREEN_STOMPY }],
}).state, 0);
const ids = Object.keys(view.defs);
const only = (v: PlayerView, keep: string[]): PlayerView => ({ ...v, defs: Object.fromEntries(keep.map((id) => [id, v.defs[id]!])) });
const steps = (views: PlayerView[], final: PlayerView): FromWorker => ({
  type: 'steps', pending: null, anchors: [], view: final,
  steps: views.map((v, seq) => ({ event: { type: 'tapped', objectId: 1, tapped: true } as never, seq, view: v })),
});
const opened = (v: PlayerView): FromWorker => ({ type: 'view', view: v, pending: null, anchors: [] });
/** through JSON, as the socket carries it */
const wire = (m: WireMessage) => JSON.parse(JSON.stringify(m)) as WireMessage;
const stepsOf = (m: FromWorker) => {
  if (m.type !== 'steps') throw new Error(`expected steps, got ${m.type}`);
  return m;
};

describe('WireDelta / hydrateWire', () => {
  it('a view carries every definition; later steps only the new ones, and the client gets full views back', () => {
    expect(ids.length).toBeGreaterThan(2);
    const encoder = new WireDelta();
    const cache: WireCache = { defs: {} };
    const first = only(view, ids.slice(0, 2));
    expect((hydrateWire(wire(encoder.encode(opened(first))), cache) as { view: PlayerView }).view.defs).toEqual(first.defs);

    const more = only(view, ids.slice(0, 3));
    const changed = { ...more, turn: { ...more.turn, step: 'main2' as const } };
    const sent = encoder.encode(steps([more, more], changed));
    expect(sent).toMatchObject({ defsDelta: true });
    if (sent.type !== 'steps' || !('view' in sent)) throw new Error('steps with a final view');
    expect(Object.keys(sent.steps[0]!.view!.defs)).toEqual([ids[2]]);
    expect(Object.keys(sent.steps[1]!.view!.defs)).toEqual([]);
    expect(Object.keys(sent.view.defs)).toEqual([]);

    const back = stepsOf(hydrateWire(wire(sent), cache));
    expect('defsDelta' in back).toBe(false);
    for (const v of [back.steps[0]!.view!, back.steps[1]!.view!, back.view]) expect(v.defs).toEqual(more.defs);
    expect(back.view.turn.step).toBe('main2');
    // nothing new between them: one shared object, so memoized UI does not repaint
    expect(back.steps[1]!.view!.defs).toBe(back.steps[0]!.view!.defs);
    expect(back.view.defs).toBe(back.steps[0]!.view!.defs);
  });

  it('leaves out a final view equal to the last step’s, and the client takes that step’s view', () => {
    const encoder = new WireDelta();
    const cache: WireCache = { defs: {} };
    hydrateWire(wire(encoder.encode(opened(view))), cache);
    const sent = encoder.encode(steps([view], structuredClone(view)));
    expect(sent).toMatchObject({ viewIsLastStep: true });
    expect('view' in sent).toBe(false);
    const back = stepsOf(hydrateWire(wire(sent), cache));
    expect(back.view).toBe(back.steps[0]!.view);
    expect(back.view).toEqual(view);
    expect('viewIsLastStep' in back).toBe(false);
  });

  it('a client never forgets a definition, even when a full view leaves it out', () => {
    const encoder = new WireDelta();
    const cache: WireCache = { defs: {} };
    hydrateWire(wire(encoder.encode(opened(view))), cache);
    const fewer = only(view, ids.slice(0, 1));
    const back = hydrateWire(wire(encoder.encode(opened(fewer))), cache);
    expect(back.type === 'view' && Object.keys(back.view.defs).sort()).toEqual([...ids].sort());
    // and the encoder, restarted by that view, sends the left-out ones again rather than assume them
    const sent = encoder.encode(steps([view], view));
    expect(sent.type === 'steps' && Object.keys(sent.steps[0]!.view!.defs).sort()).toEqual(ids.slice(1).sort());
  });

  it('leaves full messages alone: a room that does not encode, or a message without views', () => {
    const cache: WireCache = { defs: {} };
    const full = steps([view], view);
    expect(hydrateWire(full, cache)).toBe(full);
    const error: FromWorker = { type: 'error', message: 'x' };
    expect(new WireDelta().encode(error)).toBe(error);
    expect(hydrateWire(error, cache)).toBe(error);
  });
});
