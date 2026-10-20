/**
 * `manual.reorderPermanents`: a seat lays its own permanents out on the table.
 * Display only — `project` draws the new order, every rule keeps reading
 * `state.battlefield` in timestamp order.
 */
import { describe, expect, it } from 'vitest';
import { act, multiplayerConfig, start, twoPlayerConfig } from './helpers';
import { apply, fixtures, objectView, project, type DeckList, type GameState, type Seat } from '@mtg-runner/engine';

const { FOREST, TEST_BEAR } = fixtures;

const deck = (): DeckList => fixtures.deck([[FOREST, 20], [TEST_BEAR, 20]]);
const table = () => start(multiplayerConfig([deck(), deck()], { play: 'table' })).state;

function onField(state: GameState, seat: Seat, name: string): { state: GameState; id: number } {
  const z = state.zones[seat]!;
  const id = [...z.hand, ...z.library].find((o) => objectView(state, o).name === name)!;
  const s = act(fixtures.showTo(state, seat, id), { type: 'manual.moveCard', seat, objectId: id, to: 'battlefield' }).state;
  return { state: s, id: s.battlefield[s.battlefield.length - 1]! };
}

/** seat 0: three Forests and a Bear; seat 1: a Bear */
function board() {
  let s = table();
  const ids: number[] = [];
  for (const name of ['Forest', 'Forest', 'Forest', 'Test Bear']) {
    const r = onField(s, 0, name);
    s = r.state;
    ids.push(r.id);
  }
  const theirs = onField(s, 1, 'Test Bear');
  return { s: theirs.state, ids, theirs: theirs.id };
}

const drawn = (s: GameState, seat: Seat = 0) => project(s, seat).battlefield.map((o) => o.objectId);

describe('manual.reorderPermanents', () => {
  it('moves a permanent before another; every seat sees it and the timestamp order stays', () => {
    const { s, ids, theirs } = board();
    const [f1, f2, f3, bear] = ids as [number, number, number, number];
    const r = act(s, { type: 'manual.reorderPermanents', seat: 0, objectIds: [f3], before: f1 });
    expect(r.steps.map((st) => st.event.type)).toEqual(['permanentsReordered']);
    expect(r.state.battlefield).toEqual(s.battlefield);
    for (const seat of [0, 1] as const) expect(drawn(r.state, seat)).toEqual([f3, f1, f2, bear, theirs]);
    const end = act(r.state, { type: 'manual.reorderPermanents', seat: 0, objectIds: [f3], before: null }).state;
    expect(drawn(end)).toEqual([f1, f2, bear, theirs, f3]);
  });

  it('moves a pile together, in the order given', () => {
    const { s, ids } = board();
    const [f1, f2, f3, bear] = ids as [number, number, number, number];
    const r = act(s, { type: 'manual.reorderPermanents', seat: 0, objectIds: [f2, f1], before: bear });
    expect(drawn(r.state).slice(0, 4)).toEqual([f3, f2, f1, bear]);
  });

  it('sends nothing when the order does not change', () => {
    const { s, ids } = board();
    expect(apply(s, { type: 'manual.reorderPermanents', seat: 0, objectIds: [ids[0]!], before: ids[1]! }).steps).toEqual([]);
  });

  it('refuses another seat’s permanent, a place on another field, and cards off the battlefield', () => {
    const { s, ids, theirs } = board();
    expect(apply(s, { type: 'manual.reorderPermanents', seat: 1, objectIds: [ids[0]!], before: null }).error).toBeTruthy();
    expect(apply(s, { type: 'manual.reorderPermanents', seat: 0, objectIds: [ids[0]!], before: theirs }).error).toBeTruthy();
    expect(apply(s, { type: 'manual.reorderPermanents', seat: 0, objectIds: [ids[0]!], before: ids[0]! }).error).toBeTruthy();
    expect(apply(s, { type: 'manual.reorderPermanents', seat: 0, objectIds: [], before: null }).error).toBeTruthy();
    expect(apply(s, { type: 'manual.reorderPermanents', seat: 0, objectIds: [ids[0]!, ids[0]!], before: null }).error).toBeTruthy();
    const inHand = s.zones[0]!.hand[0]!;
    expect(apply(s, { type: 'manual.reorderPermanents', seat: 0, objectIds: [inHand], before: null }).error).toBeTruthy();
  });

  it('a permanent that enters later goes last, one that leaves drops out', () => {
    const { s, ids, theirs } = board();
    const [f1, f2, f3, bear] = ids as [number, number, number, number];
    let next = act(s, { type: 'manual.reorderPermanents', seat: 0, objectIds: [bear], before: f1 }).state;
    next = act(next, { type: 'manual.moveCard', seat: 0, objectId: f2, to: 'graveyard' }).state;
    const r = onField(next, 0, 'Test Bear');
    expect(drawn(r.state)).toEqual([bear, f1, f3, theirs, r.id]);
  });

  it('works in the scripted game too: it is only how the table is drawn', () => {
    const s = start(twoPlayerConfig(fixtures.RED_AGGRO, fixtures.GREEN_STOMPY)).state;
    expect(apply(s, { type: 'manual.reorderPermanents', seat: 0, objectIds: [9999], before: null }).error).not.toMatch(/scripted/);
  });
});
