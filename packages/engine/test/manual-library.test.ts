import { describe, expect, it } from 'vitest';
import { produce } from 'immer';
import { apply, createGame, fixtures, project, type ArrangeDestination, type DecisionRequest, type GameState } from '@mtg-runner/engine';
import { act, decide, mono, start, twoPlayerConfig } from './helpers';

const config = () => twoPlayerConfig(mono(fixtures.FOREST, 100), mono(fixtures.MOUNTAIN), { play: 'table', handSize: 0 });
const game = () => start(config()).state;
/** Scripted game, where a library session parks the decision it interrupts. */
const scripted = () => start(twoPlayerConfig(mono(fixtures.FOREST, 100), mono(fixtures.MOUNTAIN), { handSize: 0 })).state;
function look(s: GameState, count?: number) {
  return act(s, count === undefined ? { type: 'manual.lookLibrary', seat: 0 } : { type: 'manual.lookTop', seat: 0, count }).state;
}
function request(s: GameState) {
  if (s.pending?.kind !== 'arrangeTop') throw new Error('missing library look');
  return s.pending;
}
const keep = (s: GameState) => request(s).cards.map((objectId) => ({ objectId, to: 'top' as const }));

describe('ordered manual library looks', () => {
  it('opens all 100 cards in actual order, privately, without changing the library or RNG', () => {
    const before = game();
    const r = act(before, { type: 'manual.lookLibrary', seat: 0 });
    const p = request(r.state);
    expect(p).toMatchObject({ origin: 'manual', manualLook: 'all', player: 0 });
    expect(p.cards).toEqual(before.zones[0]!.library);
    expect(p.cards).toHaveLength(100);
    expect(p.destinations).toContain('battlefield');
    expect(r.state.rng).toEqual(before.rng);
    expect(r.state.zones).toEqual(before.zones);
    for (const s of [r.state, r.steps.at(-1)!.state]) {
      expect(project(s, 0).zones[0]!.libraryRevealed.map((x) => [x.index, x.card.objectId])).toEqual(p.cards.map((id, i) => [i, id]));
      expect(project(s, 1).zones[0]!.libraryRevealed).toEqual([]);
      expect(project(s, 1).pending).toEqual({ id: s.pending!.id, kind: 'arrangeTop', seat: 0 });
    }
    expect(r.steps.some((x) => x.event.type === 'revealed' || x.event.type === 'libraryShuffled')).toBe(false);
    expect(r.steps[0]!.event).toMatchObject({ type: 'libraryOpened', look: 'all', count: 100 });
  });

  it('reorders the whole library only on confirmation and retains object identities', () => {
    const before = game();
    const opened = look(before);
    const reversed = [...request(opened).cards].reverse();
    const r = decide(opened, { kind: 'arrangeTop', placements: reversed.map((objectId) => ({ objectId, to: 'top' })) });
    expect(r.state.zones[0]!.library).toEqual(reversed);
    expect(r.state.objects).toEqual(before.objects);
    expect(r.state.rng).toEqual(before.rng);
    expect(r.state.pending).toBeNull();
    expect(r.state.suspended).toBeNull();
    expect(project(r.steps.at(-1)!.state, 0).zones[0]!.libraryRevealed).toEqual([]);
  });

  it('moves looked-at cards to every destination, including tapped and untapped battlefield entry', () => {
    const before = game();
    const opened = look(before, 8);
    const ids = request(opened).cards;
    const destinations: ArrangeDestination[] = ['top', 'top', 'bottom', 'hand', 'battlefield', 'battlefield', 'graveyard', 'exile'];
    const picks = ids.map((objectId, i) => ({ objectId, to: destinations[i]!, ...(i === 4 ? { tapped: true } : {}) }));
    [picks[0], picks[1]] = [picks[1]!, picks[0]!];
    const r = decide(opened, { kind: 'arrangeTop', placements: picks });
    expect(r.state.zones[0]!.library).toEqual([ids[1], ids[0], ...before.zones[0]!.library.slice(8), ids[2]]);
    const moved = (i: number) => Object.values(r.state.objects).find((o) => o.cardId === before.objects[ids[i]!]!.cardId)!;
    expect(moved(3).zone).toBe('hand');
    expect(moved(4)).toMatchObject({ zone: 'battlefield', tapped: true, controller: 0 });
    expect(moved(5)).toMatchObject({ zone: 'battlefield', tapped: false });
    expect(moved(6).zone).toBe('graveyard');
    expect(moved(7).zone).toBe('exile');
    expect(r.steps.some((x) => x.event.type === 'libraryShuffled')).toBe(false);
  });

  it('shuffles the remaining library after applying moves, with deterministic RNG', () => {
    const opened = look(game(), 3);
    const ids = request(opened).cards;
    const picks = ids.map((objectId, i) => ({ objectId, to: i === 0 ? 'hand' as const : 'top' as const }));
    const ordered = decide(opened, { kind: 'arrangeTop', placements: picks }).state;
    const expected = act(ordered, { type: 'manual.shuffle', seat: 0, player: 0 }).state;
    const r = decide(opened, { kind: 'arrangeTop', placements: picks, shuffle: true });
    expect(r.state.zones[0]!.library).toEqual(expected.zones[0]!.library);
    expect(r.state.zones[0]!.library).not.toContain(ids[0]);
    expect(r.state.rng).toEqual(expected.rng);
    const events = r.steps.map((x) => x.event.type);
    expect(events.indexOf('cardMoved')).toBeLessThan(events.indexOf('libraryShuffled'));
  });

  it('cancels without reverting another player’s actions or retaining private visibility', () => {
    let opened = look(game());
    const removed = request(opened).cards[0]!;
    opened = act(opened, { type: 'manual.draw', seat: 0, player: 0, count: 1 }).state;
    opened = act(opened, { type: 'manual.adjustLife', seat: 1, player: 1, delta: -2 }).state;
    expect(request(opened).cards).not.toContain(removed);
    const r = decide(opened, { kind: 'cancel' });
    expect(r.state.zones).toEqual(opened.zones);
    expect(r.state.objects).toEqual(opened.objects);
    expect(r.state.players).toEqual(opened.players);
    expect(r.state.rng).toEqual(opened.rng);
    expect(r.state.pending).toBeNull();
    expect(r.state.suspended).toBeNull();
    expect(r.steps.at(-1)!.event).toMatchObject({ type: 'libraryClosed', cancelled: true });
    expect(project(r.steps.at(-1)!.state, 0).zones[0]!.libraryRevealed).toEqual([]);
  });

  it.each(['confirm', 'cancel'])('resumes the suspended priority on %s without changing order or prior reveals', (how: string) => {
    let before = start(twoPlayerConfig(mono(fixtures.FOREST), mono(fixtures.MOUNTAIN))).state;
    before = act(before, { type: 'manual.revealTop', seat: 0, count: 1 }).state;
    const priority = before.pending!;
    const opened = look(before);
    expect(opened.suspended).toEqual(priority);
    const r = decide(opened, how === 'cancel' ? { kind: 'cancel' } : { kind: 'arrangeTop', placements: keep(opened) });
    expect(r.state.pending?.kind).toBe('priority');
    expect(r.state.pending?.seat).toBe(priority.seat);
    expect(r.state.pending?.id).not.toBe(priority.id);
    expect(r.state.zones).toEqual(before.zones);
    expect(r.state.reveals).toEqual(before.reveals);
    expect(project(r.steps.at(-1)!.state, 0).pending).toEqual(project(r.state, 0).pending);
  });

  it('reconciles removed cards and rejects stale decisions, outsiders and duplicate placements atomically', () => {
    const opened = look(game(), 3);
    const old = request(opened);
    const changed = act(opened, { type: 'manual.draw', seat: 0, player: 0, count: 1 }).state;
    expect(request(changed).cards).toEqual(old.cards.slice(1));
    expect(apply(changed, { type: 'decide', seat: 0, decisionId: old.id, choice: { kind: 'arrangeTop', placements: keep(opened) } }).error).toContain('stale');
    expect(() => decide(changed, { kind: 'arrangeTop', placements: keep(opened) })).toThrow('place every');
    const picks = keep(changed);
    for (const invalid of [[], [picks[0]!, picks[0]!], [{ objectId: changed.zones[1]!.library[0]!, to: 'top' as const }, picks[1]!]]) {
      const r = apply(changed, { type: 'decide', seat: 0, decisionId: request(changed).id, choice: { kind: 'arrangeTop', placements: invalid } });
      expect(r.error).toBeDefined();
      expect(r.state).toBe(changed);
    }
    const r = decide(changed, { kind: 'arrangeTop', placements: picks });
    expect(r.state.zones[0]!.library).toEqual(changed.zones[0]!.library);
  });

  it('limits top looks to available cards and accepts an empty library without opening a decision', () => {
    const s = game();
    expect(request(look(s, 500)).cards).toHaveLength(100);
    for (const count of [0, -1, 1.5, NaN]) expect(() => look(s, count)).toThrow('one card');
    const empty = produce(s, (d) => { d.zones[0]!.library = []; });
    for (const action of [{ type: 'manual.lookLibrary' as const, seat: 0 }, { type: 'manual.lookTop' as const, seat: 0, count: 3 }]) {
      const r = act(empty, action);
      expect(r.state.pending).toBeNull();
      expect(r.steps).toEqual([]);
    }
  });

  it('refuses opening without permission, in pregame, after game over, or during incompatible decisions', () => {
    const s = game();
    expect(apply(createGame(config()).state, { type: 'manual.lookLibrary', seat: 0 }).error).toBeDefined();
    const blocked = [
      produce(s, (d) => { d.players[0]!.manualAllowed = false; }),
      produce(s, (d) => { d.over = { winner: 1 }; }),
      ...(['targets', 'payment', 'chooseX', 'chooseModes'] as const).map((kind) => produce(scripted(), (d) => { d.pending = { id: 5, seat: 0, kind } as DecisionRequest; })),
      look(s),
    ];
    for (const state of blocked) expect(apply(state, { type: 'manual.lookLibrary', seat: 0 }).error).toBeDefined();
  });

  it('keeps effect looks mandatory and refuses manual capabilities', () => {
    const opened = look(scripted(), 2);
    const effect = produce(opened, (d) => {
      if (d.pending?.kind !== 'arrangeTop') throw new Error('missing look');
      d.pending.origin = 'effect';
      delete d.pending.manualLook;
      d.pending.destinations = ['top', 'bottom'];
    });
    expect(() => decide(effect, { kind: 'cancel' })).toThrow('must be completed');
    expect(() => decide(effect, { kind: 'arrangeTop', placements: keep(effect), shuffle: true })).toThrow('only a manual');
    expect(() => decide(effect, { kind: 'arrangeTop', placements: keep(effect).map((x) => ({ ...x, tapped: true })) })).toThrow('tapped');
    expect(() => decide(effect, { kind: 'arrangeTop', placements: keep(effect).map((x) => ({ ...x, to: 'battlefield' })) })).toThrow('cannot put');
  });
});
