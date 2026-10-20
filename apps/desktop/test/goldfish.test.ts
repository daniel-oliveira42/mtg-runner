import { describe, expect, it } from 'vitest';
import { prepareGoldfish } from '../src/game/goldfish';
import { emptyDeck, type BuildDeck } from '../src/game/deckBuild';
import type { DeckBundle } from '../src/game/deck';

const deck = (commanders: BuildDeck['commanders']): BuildDeck => ({
  ...emptyDeck('d1', 0),
  name: 'Meu deck',
  commanders,
  cards: [{ name: 'Test Forest', count: 99 }],
});

describe('prepareGoldfish', () => {
  it('starts a catalog deck offline, back to the solo gallery', async () => {
    const resolve = () => { throw new Error('a catalog deck never asks the edge'); };
    const start = await prepareGoldfish({ kind: 'catalog', index: 2 }, 7, resolve);
    expect(start).toEqual({ ok: true, source: { mode: 'solo', goldfish: true, yourDeckIndex: 2, seed: 7 }, returnTo: { screen: 'solo' } });
  });

  it('resolves a workshop deck on the edge and returns to that deck in the Oficina', async () => {
    const built = deck([{ name: 'Test Commander', count: 1 }]);
    const resolved = { name: 'resolved', list: [], defs: [] } as unknown as DeckBundle;
    const start = await prepareGoldfish({ kind: 'workshop', deck: built }, undefined, async () => ({ ok: true, deck: resolved }));
    expect(start.ok).toBe(true);
    if (!start.ok) return;
    expect(start.source).toMatchObject({ mode: 'solo', goldfish: true, yourDeckIndex: -1, customDeck: { name: 'Meu deck' } });
    expect(start.source).not.toHaveProperty('seed');
    expect(start.returnTo).toEqual({ screen: 'workshop', deck: built });
  });

  it('refuses a workshop deck without a commander before asking the edge', async () => {
    let asked = false;
    const start = await prepareGoldfish({ kind: 'workshop', deck: deck([]) }, undefined, async () => { asked = true; return { ok: false, error: 'x' }; });
    expect(start.ok).toBe(false);
    expect(asked).toBe(false);
  });

  it('passes the edge failure through, missing cards included', async () => {
    const start = await prepareGoldfish({ kind: 'workshop', deck: deck([{ name: 'Test Commander', count: 1 }]) }, undefined,
      async () => ({ ok: false, error: 'faltam cartas', missing: ['Nope'] }));
    expect(start).toEqual({ ok: false, error: 'faltam cartas', missing: ['Nope'] });
  });
});
