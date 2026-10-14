import { describe, expect, it } from 'vitest';
import { createGame, fixtures, projectEvent, type GameEvent, type GameState, type StepResult, type Viewer } from '@mtg-runner/engine';
import { act, decide, mono, start, twoPlayerConfig } from './helpers';

const config = () => twoPlayerConfig(mono(fixtures.FOREST), mono(fixtures.MOUNTAIN), { play: 'table' });

/** Each step's event as `viewer` receives it, each projected against the state it fired from. */
function received(before: GameState | null, r: StepResult, viewer: Viewer): GameEvent[] {
  let prev = before;
  return r.steps.map((s) => {
    const e = projectEvent(s.event, viewer, prev, s.state);
    prev = s.state;
    return e;
  });
}
const moves = (events: GameEvent[]) => events.filter((e): e is Extract<GameEvent, { type: 'cardMoved' }> => e.type === 'cardMoved');
const hidden = (e: Extract<GameEvent, { type: 'cardMoved' }>) => e.cardId === null && e.oldObjectId === null;

describe('projectEvent: a seat never learns the card id of a move it could not see', () => {
  it('a draw keeps its ids for the drawer and loses them for the opponent', () => {
    const s = start(config()).state;
    const r = act(s, { type: 'manual.draw', seat: 0, player: 0, count: 2 });
    const raw = moves(r.steps.map((x) => x.event));
    expect(raw).toHaveLength(2);
    expect(moves(received(s, r, 0))).toEqual(raw);
    expect(moves(received(s, r, 'god'))).toEqual(raw);
    const theirs = moves(received(s, r, 1));
    expect(theirs.every(hidden)).toBe(true);
    // the new object stays: the hidden box in the hand still needs a key
    expect(theirs.map((e) => e.newObjectId)).toEqual(raw.map((e) => e.newObjectId));
  });

  it('the opening deal has no prior state: only the owner sees its own cards arrive', () => {
    const r = createGame(config());
    const dealt = (viewer: Viewer) => moves(received(null, r, viewer)).filter((e) => e.reason === 'draw');
    expect(dealt(1).filter((e) => e.owner === 0)).toHaveLength(7);
    expect(dealt(1).filter((e) => e.owner === 0).every(hidden)).toBe(true);
    expect(dealt(1).filter((e) => e.owner === 1).some(hidden)).toBe(false);
    expect(dealt(0).filter((e) => e.owner === 1).every(hidden)).toBe(true);
  });

  it('a mulligan hides the returned and the redrawn hand from the opponent, not from its owner', () => {
    let r = createGame(config());
    while (r.pending?.kind === 'startingRoll') r = decide(r.state, { kind: 'startingRoll' });
    expect(r.pending?.kind).toBe('mulligan');
    const seat = r.pending!.seat;
    const before = r.state;
    const after = decide(before, { kind: 'mulligan', keep: false });
    const raw = moves(after.steps.map((x) => x.event));
    expect(raw.some((e) => e.reason === 'mulligan')).toBe(true);
    expect(moves(received(before, after, seat))).toEqual(raw);
    expect(moves(received(before, after, ((seat + 1) % 2) as 0 | 1)).every(hidden)).toBe(true);
  });

  it('a search shows the found card to the searcher only', () => {
    const s = act(start(config()).state, { type: 'manual.searchLibrary', seat: 0 }).state;
    if (s.pending?.kind !== 'librarySearch') throw new Error('no search');
    const r = decide(s, { kind: 'librarySearch', picks: [{ objectId: s.pending.candidates[0]!, to: 'hand' }], shuffle: false });
    const raw = moves(r.steps.map((x) => x.event));
    expect(raw).toHaveLength(1);
    expect(moves(received(s, r, 0))).toEqual(raw);
    expect(moves(received(s, r, 1)).every(hidden)).toBe(true);
  });

  it('exiling from the hand face down and putting a card on top hide it from the opponent', () => {
    const s = start(config()).state;
    const [a, b] = s.zones[0]!.hand;
    for (const action of [
      { type: 'manual.moveCard', seat: 0, objectId: a!, to: 'exile', faceDown: true },
      { type: 'manual.moveCard', seat: 0, objectId: b!, to: 'library', position: 'top' },
    ] as const) {
      const r = act(s, action);
      const raw = moves(r.steps.map((x) => x.event));
      expect(raw).toHaveLength(1);
      expect(moves(received(s, r, 0))).toEqual(raw);
      expect(moves(received(s, r, 1)).every(hidden)).toBe(true);
    }
  });

  it('a move seen at either end keeps its ids: played from the hand, or revealed before going back', () => {
    const s = start(config()).state;
    const [a, b] = s.zones[0]!.hand;
    const played = act(s, { type: 'manual.moveCard', seat: 0, objectId: a!, to: 'battlefield' });
    expect(moves(received(s, played, 1))).toEqual(moves(played.steps.map((x) => x.event)));

    const shown = act(s, { type: 'manual.reveal', seat: 0, objectIds: [b!], to: 'all', until: null }).state;
    const tucked = act(shown, { type: 'manual.moveCard', seat: 0, objectId: b!, to: 'library', position: 'top' });
    expect(moves(received(shown, tucked, 1))).toEqual(moves(tucked.steps.map((x) => x.event)));
  });

  it('gameStarted carries no seed', () => {
    const e = createGame(config()).steps[0]!.event;
    expect(e.type).toBe('gameStarted');
    expect(e).not.toHaveProperty('seed');
  });
});
