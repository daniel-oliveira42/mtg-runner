/**
 * Table mode: a seat looks at another player's library ("search target
 * opponent's library", "look at the top N cards of target player's library")
 * in its own session (R12). Only the looking seat sees the cards; the owner
 * sees that someone is looking, and what is taken keeps its owner.
 */
import { describe, expect, it } from 'vitest';
import { apply, fixtures, librarySessionOf, project, projectEvent, type GameState, type Seat } from '@mtg-runner/engine';
import { act, mono, multiplayerConfig, start } from './helpers';

const { FOREST, MOUNTAIN, TEST_BEAR } = fixtures;

/** Seat 1's library is all bears; nobody holds a card. */
function three(): GameState {
  return start(multiplayerConfig([mono(FOREST), mono(TEST_BEAR), mono(MOUNTAIN)], { play: 'table', handSize: 0 })).state;
}

function session(s: GameState, seat: Seat) {
  const p = librarySessionOf(s, seat);
  if (!p) throw new Error(`seat ${seat} has no library session`);
  return p;
}

/** Every card id the view of `viewer` names, wherever it sits. */
function cardIdsIn(s: GameState, viewer: Seat): Set<number> {
  const ids = new Set<number>();
  JSON.stringify(project(s, viewer), (key, value) => {
    if (key === 'cardId' && typeof value === 'number') ids.add(value);
    return value;
  });
  return ids;
}

describe("a library session over another player's library", () => {
  it('shows the cards to the searching seat only; the owner sees who is looking', () => {
    const s = act(three(), { type: 'manual.searchLibrary', seat: 0, player: 1 }).state;
    const p = session(s, 0);
    expect(p).toMatchObject({ kind: 'librarySearch', seat: 0, player: 1 });
    expect(p.cards).toEqual(s.zones[1]!.library);

    expect(project(s, 0).zones[1]!.libraryRevealed.map((x) => x.card.objectId)).toEqual(p.cards);
    const cards = new Set(p.cards.map((id) => s.objects[id]!.cardId));
    for (const viewer of [1, 2] as const) {
      const v = project(s, viewer);
      expect(v.zones[1]!.libraryRevealed).toEqual([]);
      expect(v.pending).toEqual({ id: p.id, seat: 0, kind: 'librarySearch' });
      expect(v.libraryLooks).toEqual([{ seat: 0, player: 1 }]);
      expect([...cardIdsIn(s, viewer)].filter((id) => cards.has(id))).toEqual([]);
    }
  });

  it('a card taken out keeps its owner: their hand and graveyard, the battlefield under the searcher', () => {
    const s = act(three(), { type: 'manual.searchLibrary', seat: 0, player: 1 }).state;
    const p = session(s, 0);
    const [toHand, toField, toYard] = p.cards;
    const r = act(s, {
      type: 'decide',
      seat: 0,
      decisionId: p.id,
      choice: { kind: 'librarySearch', picks: [{ objectId: toHand!, to: 'hand' }, { objectId: toField!, to: 'battlefield' }, { objectId: toYard!, to: 'graveyard' }], shuffle: true },
    });
    const d = r.state;
    expect(d.open).toEqual([]);
    expect(d.zones[0]!.hand).toEqual([]);
    expect(d.zones[1]!.hand).toHaveLength(1);
    expect(d.zones[1]!.graveyard).toHaveLength(1);
    expect(d.zones[1]!.library).toHaveLength(p.cards.length - 3);
    const field = d.battlefield.map((id) => d.objects[id]!).find((o) => d.cards[o.cardId]!.owner === 1)!;
    expect(field.controller).toBe(0);
    expect(r.steps.map((x) => x.event)).toContainEqual({ type: 'libraryShuffled', seat: 1 });

    // the card that came to the owner's hand is named to the owner and to the searcher, who picked it; not to the third seat
    const i = r.steps.findIndex((x) => x.event.type === 'cardMoved' && x.event.to === 'hand');
    const [before, step] = [r.steps[i - 1]!.state, r.steps[i]!];
    const cardId = d.objects[d.zones[1]!.hand[0]!]!.cardId;
    expect(projectEvent(step.event, 1, before, step.state)).toMatchObject({ cardId });
    expect(projectEvent(step.event, 0, before, step.state)).toMatchObject({ cardId });
    expect(projectEvent(step.event, 2, before, step.state)).toMatchObject({ cardId: null });
    expect(d.reveals).toEqual([]);
  });

  it("arranges the top of the other player's library, in that library", () => {
    const s0 = three();
    const s = act(s0, { type: 'manual.lookTop', seat: 2, player: 1, count: 3 }).state;
    const p = session(s, 2);
    expect(p).toMatchObject({ kind: 'arrangeTop', player: 1, cards: s0.zones[1]!.library.slice(0, 3) });
    const [bottom, ...top] = p.cards;
    const placements = [...top.map((objectId) => ({ objectId, to: 'top' as const })), { objectId: bottom!, to: 'bottom' as const }];
    const d = act(s, { type: 'decide', seat: 2, decisionId: p.id, choice: { kind: 'arrangeTop', placements } }).state;
    expect(d.zones[1]!.library.slice(0, 2)).toEqual(top);
    expect(d.zones[1]!.library.at(-1)).toBe(bottom);
    expect(d.zones[2]!.library).toEqual(s0.zones[2]!.library);
  });

  it('the owner looks at their own library alongside, each seeing only their own session', () => {
    let s = act(three(), { type: 'manual.lookTop', seat: 0, player: 1, count: 2 }).state;
    s = act(s, { type: 'manual.searchLibrary', seat: 1 }).state;
    expect(project(s, 2).libraryLooks).toEqual([{ seat: 0, player: 1 }, { seat: 1, player: 1 }]);
    expect(project(s, 0).zones[1]!.libraryRevealed.map((x) => x.card.objectId)).toEqual(session(s, 0).cards);
    expect(project(s, 1).zones[1]!.libraryRevealed).toHaveLength(s.zones[1]!.library.length);
  });

  it('the cards are answered through the session, not handled one by one by the searcher', () => {
    const s = act(three(), { type: 'manual.searchLibrary', seat: 0, player: 1 }).state;
    const card = session(s, 0).cards[0]!;
    expect(apply(s, { type: 'manual.moveCard', seat: 0, objectId: card, to: 'graveyard' }).error).toContain("another player's cards");
    expect(apply(s, { type: 'manual.moveCard', seat: 1, objectId: card, to: 'graveyard' }).error).toContain('cannot see');
  });

  it('refuses a player who left or does not exist', () => {
    const s = act(three(), { type: 'concede', seat: 1 }).state;
    expect(apply(s, { type: 'manual.searchLibrary', seat: 0, player: 1 }).error).toContain('left the game');
    expect(apply(s, { type: 'manual.lookTop', seat: 0, player: 7 as Seat, count: 1 }).error).toContain('no such player');
  });

  it('closes when the owner leaves the game, and keeps the other sessions', () => {
    let s = act(three(), { type: 'manual.searchLibrary', seat: 0, player: 1 }).state;
    s = act(s, { type: 'manual.lookTop', seat: 2, count: 2 }).state;
    const kept = session(s, 2).id;
    s = act(s, { type: 'concede', seat: 1 }).state;
    expect(s.open.map((r) => [r.seat, r.id])).toEqual([[2, kept]]);
    expect(project(s, 0).libraryLooks).toEqual([{ seat: 2, player: 2 }]);
  });
});
