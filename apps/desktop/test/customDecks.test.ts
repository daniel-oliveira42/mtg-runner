import { describe, expect, it } from 'vitest';
import { hasUnsavedDeckChanges, loadCustomDecks, saveCustomDecks, upsertDeck } from '../src/game/customDecks';
import { emptyDeck, setCount } from '../src/game/deckBuild';

describe('explicit deck saving', () => {
  it('keeps edits out of storage until saved, preserving the previous version', () => {
    let raw: string | null = null;
    const store = { getItem: () => raw, setItem: (_key: string, value: string) => { raw = value; } };
    const saved = { ...emptyDeck('deck', 0), cards: [{ name: 'Island', count: 1 }] };
    saveCustomDecks([saved], store);
    const draft = setCount(saved, 'Island', 2, 1);
    expect(hasUnsavedDeckChanges(draft, saved)).toBe(true);
    expect(loadCustomDecks(store)[0]?.cards[0]?.count).toBe(1);
    expect(saveCustomDecks(upsertDeck([saved], draft), store)).toBe(true);
    expect(hasUnsavedDeckChanges(draft, loadCustomDecks(store)[0])).toBe(false);
    expect(loadCustomDecks(store)[0]?.cards[0]?.count).toBe(2);
  });

  it('flags new decks, names, commanders and printing changes but ignores hydration and timestamps', () => {
    const saved = emptyDeck('deck', 0);
    expect(hasUnsavedDeckChanges(saved)).toBe(true);
    expect(hasUnsavedDeckChanges({ ...saved, name: 'Renamed' }, saved)).toBe(true);
    expect(hasUnsavedDeckChanges({ ...saved, commanders: [{ name: 'Leader', count: 1 }] }, saved)).toBe(true);
    const withCard = { ...saved, cards: [{ name: 'Island', count: 1 }] };
    expect(hasUnsavedDeckChanges({ ...withCard, cards: [{ name: 'Island', count: 1, print: { set: 'abc' } }] }, withCard)).toBe(true);
    expect(hasUnsavedDeckChanges({ ...saved, updatedAt: 99, meta: {
      island: { name: 'Island', typeLine: 'Basic Land — Island', cmc: 0, colorIdentity: [] },
    } }, saved)).toBe(false);
    const edited = setCount(withCard, 'Island', 2, 1);
    expect(hasUnsavedDeckChanges(setCount(edited, 'Island', 1, 2), withCard)).toBe(false);
  });

  it('leaves changes pending when storage fails', () => {
    const saved = emptyDeck('deck', 0);
    const draft = { ...saved, name: 'Renamed' };
    const store = { getItem: () => JSON.stringify([saved]), setItem: () => { throw new Error('quota'); } };
    expect(saveCustomDecks([draft], store)).toBe(false);
    expect(hasUnsavedDeckChanges(draft, loadCustomDecks(store)[0])).toBe(true);
    expect(loadCustomDecks(store)[0]?.name).toBe(saved.name);
  });
});
