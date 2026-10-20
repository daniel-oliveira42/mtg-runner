/**
 * You only act on what you see: a `manual.*` on an object hidden from its
 * author is refused with the state intact. The owner still acts on its own
 * hand and its own face-down exile; a reveal opens a card to the seats it
 * was shown to.
 */
import { describe, expect, it } from 'vitest';
import { apply, fixtures, type Action, type GameState, type ObjectId } from '@mtg-runner/engine';
import { act, mono, multiplayerConfig, start, twoPlayerConfig } from './helpers';

const { TEST_BEAR, FOREST } = fixtures;

function table(): GameState {
  return start(twoPlayerConfig(mono(TEST_BEAR), mono(FOREST), { play: 'table' })).state;
}

/** Every gesture that names an object, aimed at `id` by `seat`. */
function gestures(seat: 0 | 1, id: ObjectId): Action[] {
  return [
    { type: 'manual.moveCard', seat, objectId: id, to: 'battlefield' },
    { type: 'manual.moveCard', seat, objectId: id, to: 'graveyard' },
    { type: 'manual.reveal', seat, objectIds: [id], to: 'all', until: null },
    { type: 'manual.copyToken', seat, objectId: id },
    { type: 'manual.setCounters', seat, objectId: id, counter: '+1/+1', count: 1 },
    { type: 'manual.adjustCounters', seat, objectId: id, counter: '+1/+1', delta: 1 },
    { type: 'manual.tap', seat, objectId: id, tapped: true },
    { type: 'manual.addModifier', seat, objectId: id, modifier: { power: 1, toughness: 1, until: null } },
    { type: 'manual.transform', seat, objectId: id },
    { type: 'manual.setController', seat, objectId: id, controller: seat },
    { type: 'manual.attach', seat, objectId: id, to: null },
  ];
}

function expectRefused(s: GameState, action: Action): void {
  const r = apply(s, action);
  expect(r.error, action.type).toMatch(/cannot see/);
  expect(r.state).toBe(s);
  expect(r.steps).toEqual([]);
}

describe('you only act on what you see', () => {
  it('every gesture on a card in another seat\'s hand is refused, state intact', () => {
    const s = table();
    const theirs = s.zones[1]!.hand[0]!;
    for (const action of gestures(0, theirs)) expectRefused(s, action);
  });

  it('in the scripted game a gesture on another seat\'s battlefield card still goes through', () => {
    let s = start(twoPlayerConfig(mono(TEST_BEAR), mono(FOREST))).state;
    s = act(s, { type: 'manual.moveCard', seat: 1, objectId: s.zones[1]!.hand[0]!, to: 'battlefield' }).state;
    const land = s.battlefield.at(-1)!;
    expect(apply(s, { type: 'manual.tap', seat: 0, objectId: land, tapped: true }).error).toBeUndefined();
  });

  it('the owner acts on its own hand', () => {
    const s = table();
    const mine = s.zones[0]!.hand[0]!;
    const actions: Action[] = [
      { type: 'manual.moveCard', seat: 0, objectId: mine, to: 'battlefield' },
      { type: 'manual.reveal', seat: 0, objectIds: [mine], to: 'all', until: null },
      { type: 'manual.copyToken', seat: 0, objectId: mine },
      { type: 'manual.setCounters', seat: 0, objectId: mine, counter: 'study', count: 1 },
    ];
    for (const action of actions) {
      expect(apply(s, action).error, action.type).toBeUndefined();
    }
  });

  it('a library card is hidden even from its owner outside a session', () => {
    const s = table();
    const top = s.zones[0]!.library[0]!;
    expectRefused(s, { type: 'manual.moveCard', seat: 0, objectId: top, to: 'hand' });
    expectRefused(s, { type: 'manual.reveal', seat: 0, objectIds: [top], to: 'all', until: null });
    expectRefused(s, { type: 'manual.moveCard', seat: 1, objectId: top, to: 'hand' });
  });

  it('a revealed card opens to the seats it was shown to, and only to them', () => {
    // the scripted game: at the table another seat's hand is its owner's to handle anyway
    const s = start(multiplayerConfig([mono(FOREST), mono(FOREST), mono(FOREST)])).state;
    const card = s.zones[1]!.hand[0]!;
    const shown = act(s, { type: 'manual.reveal', seat: 1, objectIds: [card], to: [0], until: null }).state;
    expect(apply(shown, { type: 'manual.moveCard', seat: 0, objectId: card, to: 'graveyard' }).error).toBeUndefined();
    expectRefused(shown, { type: 'manual.moveCard', seat: 2, objectId: card, to: 'graveyard' });
  });

  it('a face-down exile answers to its owner only', () => {
    let s = table();
    s = act(s, { type: 'manual.moveCard', seat: 0, objectId: s.zones[0]!.hand[0]!, to: 'exile', faceDown: true }).state;
    const exiled = s.zones[0]!.exile[0]!;
    expectRefused(s, { type: 'manual.moveCard', seat: 1, objectId: exiled, to: 'hand' });
    expectRefused(s, { type: 'manual.reveal', seat: 1, objectIds: [exiled], to: 'all', until: null });
    expect(apply(s, { type: 'manual.moveCard', seat: 0, objectId: exiled, to: 'hand' }).error).toBeUndefined();
  });

  it('a batch refuses the hidden card alone and moves the rest', () => {
    const s = table();
    const mine = s.zones[0]!.hand[0]!;
    const theirs = s.zones[1]!.hand[0]!;
    const r = act(s, { type: 'manual.moveCards', seat: 0, objectIds: [mine, theirs], to: 'graveyard' });
    const batch = r.steps.at(-1)!.event;
    expect(batch).toMatchObject({ type: 'cardsMovedBatch', failed: [{ objectId: theirs }] });
    expect(batch.type === 'cardsMovedBatch' && batch.moved.map((m) => m.from)).toEqual([mine]);
    expect(r.state.zones[1]!.hand).toContain(theirs);
  });

  it('a card that is gone keeps its own answer, not a visibility one', () => {
    const s = table();
    expect(apply(s, { type: 'manual.moveCard', seat: 0, objectId: 99999, to: 'hand' }).error).toMatch(/no such object/);
  });
});
