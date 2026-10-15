/**
 * Table mode: each seat looks at its own library in its own session, side by
 * side in `GameState.open` (R12). Nobody's session blocks or closes another's,
 * and moving the step or passing the turn closes none.
 */
import { describe, expect, it } from 'vitest';
import { apply, fixtures, librarySessionOf, migrateState, project, type GameState, type Seat } from '@mtg-runner/engine';
import { act, mono, multiplayerConfig, start, twoPlayerConfig } from './helpers';

const config = () => twoPlayerConfig(mono(fixtures.FOREST, 40), mono(fixtures.MOUNTAIN, 40), { play: 'table', handSize: 0 });
const game = () => start(config()).state;

function session(s: GameState, seat: Seat) {
  const p = librarySessionOf(s, seat);
  if (!p) throw new Error(`seat ${seat} has no library session`);
  return p;
}

/** Seat 0 searches, seat 1 looks at its top 3 — both open at once. */
function bothLooking() {
  let s = game();
  s = act(s, { type: 'manual.searchLibrary', seat: 0 }).state;
  s = act(s, { type: 'manual.lookTop', seat: 1, count: 3 }).state;
  return s;
}

describe('library sessions per seat at the table', () => {
  it('a search and a look at the top run at once and both conclude', () => {
    const s = bothLooking();
    expect(s.open.map((r) => [r.seat, r.kind])).toEqual([[0, 'librarySearch'], [1, 'arrangeTop']]);
    expect(s.pending).toBe(s.open[0]);
    const search = session(s, 0);
    const top = session(s, 1);

    // each seat sees only its own session's cards
    expect(project(s, 0).pending).toMatchObject({ kind: 'librarySearch', seat: 0 });
    expect(project(s, 1).pending).toMatchObject({ kind: 'arrangeTop', seat: 1 });
    expect(project(s, 0).zones[1]!.libraryRevealed).toEqual([]);
    expect(project(s, 1).zones[0]!.libraryRevealed).toEqual([]);
    expect(project(s, 1).zones[1]!.libraryRevealed.map((x) => x.card.objectId)).toEqual(top.cards);
    expect(project(s, 1).waiting).toEqual([0, 1]);

    // seat 1 answers first, out of `open` order; seat 0's session and id survive it
    const placements = top.cards.map((objectId) => ({ objectId, to: 'bottom' as const }));
    const afterTop = act(s, { type: 'decide', seat: 1, decisionId: top.id, choice: { kind: 'arrangeTop', placements } }).state;
    expect(afterTop.open.map((r) => r.seat)).toEqual([0]);
    expect(session(afterTop, 0).id).toBe(search.id);
    expect(afterTop.zones[1]!.library.slice(-3)).toEqual(top.cards);

    const pick = search.cards[0]!;
    const done = act(afterTop, { type: 'decide', seat: 0, decisionId: search.id, choice: { kind: 'librarySearch', picks: [{ objectId: pick, to: 'hand' }], shuffle: false } }).state;
    expect(done.open).toEqual([]);
    expect(done.pending).toBeNull();
    expect(done.zones[0]!.hand).toHaveLength(1);
  });

  it('refuses answering another seat’s session and a second session for the same seat', () => {
    const s = bothLooking();
    const search = session(s, 0);
    expect(apply(s, { type: 'decide', seat: 1, decisionId: search.id, choice: { kind: 'librarySearch', picks: [], shuffle: false } }).error).toBe('not your decision');
    expect(apply(s, { type: 'manual.lookLibrary', seat: 0 }).error).toContain('already being looked at');
  });

  it('moving the step or passing the turn closes nobody’s session', () => {
    let s = bothLooking();
    const ids = s.open.map((r) => r.id);
    expect(s.turn.active).toBe(0);
    for (const step of ['upkeep', 'main1', 'end'] as const) {
      s = act(s, { type: 'manual.setStep', seat: 0, step }).state;
      expect(s.open.map((r) => r.id)).toEqual(ids);
    }
    s = act(s, { type: 'manual.passTurn', seat: 0 }).state;
    expect(s.turn.active).toBe(1);
    expect(s.open.map((r) => r.id)).toEqual(ids);
    expect(s.pending).toBe(s.open[0]);
    s = act(s, { type: 'manual.setStep', seat: 1, step: 'main1' }).state;
    expect(s.open.map((r) => r.id)).toEqual(ids);
  });

  it('another seat’s gesture keeps my decision id unless my cards changed', () => {
    const s = bothLooking();
    const top = session(s, 1);
    const life = act(s, { type: 'manual.adjustLife', seat: 0, player: 0, delta: -1 }).state;
    expect(session(life, 1).id).toBe(top.id);
    // seat 0 mills seat 1's top card: seat 1's look loses it and is re-asked
    const milled = act(s, { type: 'manual.mill', seat: 1, player: 1, count: 1 }).state;
    expect(session(milled, 1).cards).toEqual(top.cards.slice(1));
    expect(session(milled, 1).id).not.toBe(top.id);
    expect(session(milled, 0).id).toBe(session(s, 0).id);
  });

  it('only the looking seat acts on the cards its session shows', () => {
    const s = bothLooking();
    const card = session(s, 0).cards[0]!;
    expect(apply(s, { type: 'manual.moveCard', seat: 1, objectId: card, to: 'graveyard' }).error).toContain('cannot see');
    expect(apply(s, { type: 'manual.moveCard', seat: 0, objectId: card, to: 'graveyard' }).error).toBeUndefined();
  });

  it('a seat that concedes loses its own session and nobody else’s', () => {
    const decks = [mono(fixtures.FOREST, 40), mono(fixtures.MOUNTAIN, 40), mono(fixtures.ISLAND, 40)];
    let s = start(multiplayerConfig(decks, { play: 'table', handSize: 0 })).state;
    s = act(s, { type: 'manual.searchLibrary', seat: 1 }).state;
    s = act(s, { type: 'manual.lookTop', seat: 2, count: 2 }).state;
    const kept = session(s, 2).id;
    s = act(s, { type: 'concede', seat: 1 }).state;
    expect(s.open.map((r) => [r.seat, r.id])).toEqual([[2, kept]]);
    expect(s.pending).toBe(s.open[0]);
  });

  it('a table snapshot with its one session only in `pending` migrates it into `open`', () => {
    const s = act(game(), { type: 'manual.searchLibrary', seat: 0 }).state;
    const old = { ...s, open: [] } as GameState;
    expect(migrateState(old).open).toEqual([s.pending]);
  });
});
