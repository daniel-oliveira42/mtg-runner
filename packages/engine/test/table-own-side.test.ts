/**
 * Table mode: each seat handles only its own side — what it controls on the
 * battlefield or the stack, what it owns anywhere else. Another seat's card is
 * reached through your own: attach yours to it, give yours away, copy it as
 * your token, point an arrow at it. Life and player counters stay open.
 */
import { describe, expect, it } from 'vitest';
import { apply, fixtures, type Action, type GameState, type ObjectId } from '@mtg-runner/engine';
import { act, board, mono, start, twoPlayerConfig } from './helpers';

const { TEST_BEAR } = fixtures;

/** One bear on each side: `mine` is seat 0's, `theirs` seat 1's. */
function table(play: 'table' | 'scripted' = 'table'): { s: GameState; mine: ObjectId; theirs: ObjectId } {
  let s = start(twoPlayerConfig(mono(TEST_BEAR), mono(TEST_BEAR), { play })).state;
  s = board(s, 0, ['Test Bear']);
  const mine = s.battlefield.at(-1)!;
  s = board(s, 1, ['Test Bear']);
  return { s, mine, theirs: s.battlefield.at(-1)! };
}

/** Every gesture that changes a card, by `seat` on `id`. */
function gestures(seat: number, id: ObjectId): Action[] {
  return [
    { type: 'manual.moveCard', seat, objectId: id, to: 'graveyard' },
    { type: 'manual.moveCards', seat, objectIds: [id], to: 'exile' },
    { type: 'manual.tap', seat, objectId: id, tapped: true },
    { type: 'manual.setCounters', seat, objectId: id, counter: '+1/+1', count: 1 },
    { type: 'manual.adjustCounters', seat, objectId: id, counter: '+1/+1', delta: 1 },
    { type: 'manual.setPowerToughness', seat, objectId: id, power: 5 },
    { type: 'manual.addModifier', seat, objectId: id, modifier: { power: 2, toughness: 2, until: 'endOfTurn' } },
    { type: 'manual.setController', seat, objectId: id, controller: seat },
    { type: 'manual.attach', seat, objectId: id, to: null },
    { type: 'manual.reveal', seat, objectIds: [id], to: 'all', until: null },
  ];
}

function expectRefused(s: GameState, action: Action): void {
  const r = apply(s, action);
  if (action.type === 'manual.moveCards') {
    // a batch refuses card by card and reports it
    expect(r.state.objects).toEqual(s.objects);
    expect(r.steps.at(-1)!.event).toMatchObject({ type: 'cardsMovedBatch', moved: [], failed: [{ reason: expect.stringMatching(/another player/) }] });
    return;
  }
  expect(r.error, action.type).toMatch(/another player/);
  expect(r.state).toBe(s);
  expect(r.steps).toEqual([]);
}

describe('table mode: you handle only your own side', () => {
  it("every gesture on another seat's permanent is refused, state intact", () => {
    const { s, theirs } = table();
    for (const action of gestures(0, theirs)) expectRefused(s, action);
  });

  it('the controller handles its own permanent', () => {
    const { s, mine } = table();
    for (const action of gestures(0, mine)) expect(apply(s, action).error, action.type).toBeUndefined();
  });

  it("another seat's graveyard is its own", () => {
    const { s, theirs } = table();
    const dead = act(s, { type: 'manual.moveCard', seat: 1, objectId: theirs, to: 'graveyard' }).state;
    expectRefused(dead, { type: 'manual.moveCard', seat: 0, objectId: dead.zones[1]!.graveyard[0]!, to: 'battlefield' });
  });

  it("your aura goes onto their creature; theirs never moves onto yours by your hand", () => {
    const { s, mine, theirs } = table();
    const r = act(s, { type: 'manual.attach', seat: 0, objectId: mine, to: theirs });
    expect(r.state.objects[mine]!.attachedTo).toBe(theirs);
    expectRefused(s, { type: 'manual.attach', seat: 0, objectId: theirs, to: mine });
  });

  it('giving control hands the card over: the new controller handles it, the owner no longer does', () => {
    const { s, mine } = table();
    const given = act(s, { type: 'manual.setController', seat: 0, objectId: mine, controller: 1 }).state;
    expectRefused(given, { type: 'manual.tap', seat: 0, objectId: mine, tapped: true });
    expect(apply(given, { type: 'manual.tap', seat: 1, objectId: mine, tapped: true }).error).toBeUndefined();
    // and gives it back
    const back = act(given, { type: 'manual.setController', seat: 1, objectId: mine, controller: 0 }).state;
    expect(back.objects[mine]!.controller).toBe(0);
  });

  it('copying their permanent makes a token of yours', () => {
    const { s, theirs } = table();
    const r = act(s, { type: 'manual.copyToken', seat: 0, objectId: theirs });
    expect(r.state.objects[r.state.battlefield.at(-1)!]!.controller).toBe(0);
  });

  it('arrows still point anywhere, and life stays open', () => {
    const { s, mine, theirs } = table();
    expect(apply(s, { type: 'manual.addMarks', seat: 0, turn: s.turn.number, marks: [{ kind: 'point', source: mine, target: { kind: 'object', objectId: theirs } }] }).error).toBeUndefined();
    expect(apply(s, { type: 'manual.adjustLife', seat: 0, player: 1, delta: -3 }).error).toBeUndefined();
  });

  it("another player's library and untap are theirs", () => {
    const { s } = table();
    const theirs: Action[] = [
      { type: 'manual.untapAll', seat: 0, player: 1 },
      { type: 'manual.mill', seat: 0, player: 1, count: 1 },
      { type: 'manual.draw', seat: 0, player: 1, count: 1 },
      { type: 'manual.shuffle', seat: 0, player: 1 },
    ];
    for (const action of theirs) expectRefused(s, action);
    expect(apply(s, { type: 'manual.mill', seat: 0, player: 0, count: 1 }).error).toBeUndefined();
  });

  it('a spell on the stack is its caster to take off', () => {
    const { s } = table();
    const cast = act(s, { type: 'manual.moveCard', seat: 1, objectId: s.zones[1]!.hand[0]!, to: 'stack' }).state;
    const item = cast.stack.at(-1)!;
    expectRefused(cast, { type: 'manual.counter', seat: 0, stackId: item.stackId });
    expectRefused(cast, { type: 'manual.moveCard', seat: 0, objectId: item.objectId!, to: 'graveyard' });
    expect(apply(cast, { type: 'manual.counter', seat: 1, stackId: item.stackId }).error).toBeUndefined();
  });

  it('a macro with one gesture on their side is refused whole', () => {
    const { s, mine, theirs } = table();
    expectRefused(s, {
      type: 'manual.sequence',
      seat: 0,
      label: 'tap both',
      actions: [
        { type: 'manual.tap', seat: 0, objectId: mine, tapped: true },
        { type: 'manual.tap', seat: 0, objectId: theirs, tapped: true },
      ],
    });
  });

  it('the scripted game keeps every visible card reachable — a bot never executes cardboard', () => {
    const { s, theirs } = table('scripted');
    expect(apply(s, { type: 'manual.moveCard', seat: 0, objectId: theirs, to: 'graveyard' }).error).toBeUndefined();
  });
});
