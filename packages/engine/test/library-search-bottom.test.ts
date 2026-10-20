/**
 * A hand search at the table (polimento 2.2): a found card can go to the
 * bottom as well as the top, both placed after the shuffle; and the search can
 * be cancelled, closing it with nothing taken and no shuffle.
 */
import { describe, expect, it } from 'vitest';
import { apply, fixtures, librarySessionOf, type GameState } from '@mtg-runner/engine';
import { act, mono, start, twoPlayerConfig } from './helpers';

const searching = (): GameState => {
  const s = start(twoPlayerConfig(mono(fixtures.FOREST, 20), mono(fixtures.MOUNTAIN, 20), { play: 'table', handSize: 0 })).state;
  return act(s, { type: 'manual.searchLibrary', seat: 0 }).state;
};

describe('hand search: bottom and cancel', () => {
  it('offers the bottom and puts the cards there after the shuffle, the top ones on top', () => {
    const s = searching();
    const p = librarySessionOf(s, 0)!;
    expect(p.kind === 'librarySearch' && p.destinations).toContain('bottom');
    const [first, second, third] = p.cards;
    const r = act(s, {
      type: 'decide', seat: 0, decisionId: p.id,
      choice: { kind: 'librarySearch', picks: [{ objectId: first!, to: 'bottom' }, { objectId: second!, to: 'top' }, { objectId: third!, to: 'hand' }], shuffle: true },
    });
    const lib = r.state.zones[0]!.library;
    expect(lib).toHaveLength(19);
    expect(lib[0]).toBe(second);
    expect(lib.at(-1)).toBe(first);
    expect(r.state.zones[0]!.hand).toHaveLength(1);
    const types = r.steps.map((x) => x.event.type);
    expect(types.indexOf('libraryShuffled')).toBeLessThan(types.indexOf('libraryArranged'));
    expect(r.steps.map((x) => x.event).find((e) => e.type === 'libraryArranged')).toMatchObject({ top: 1, bottom: 1 });
  });

  it('cancel closes the search untouched', () => {
    const s = searching();
    const p = librarySessionOf(s, 0)!;
    const r = act(s, { type: 'decide', seat: 0, decisionId: p.id, choice: { kind: 'cancel' } });
    expect(r.state.open).toEqual([]);
    expect(r.state.pending).toBeNull();
    expect(r.state.zones[0]!.library).toEqual(s.zones[0]!.library);
    expect(r.steps.map((x) => x.event.type)).not.toContain('libraryShuffled');
    expect(r.steps.map((x) => x.event).find((e) => e.type === 'libraryClosed')).toMatchObject({ seat: 0, cancelled: true });
  });

  it('only the searching seat cancels', () => {
    const s = searching();
    const p = librarySessionOf(s, 0)!;
    expect(apply(s, { type: 'decide', seat: 1, decisionId: p.id, choice: { kind: 'cancel' } }).error).toBe('not your decision');
  });
});
