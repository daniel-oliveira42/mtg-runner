/**
 * The token window's search over the token catalog. The tokens are invented;
 * the catalog file itself is checked only for its shape.
 */
import { describe, expect, it } from 'vitest';
import { tokenOracleId, type TokenSpec } from '@mtg-runner/engine';
import { artOf, registerArt, registerMissingArt } from '../src/game/artRegistry';
import { loadTokenCatalog, searchTokens, type CatalogToken } from '../src/game/tokenCatalog';

const spec = (name: string, subtypes: string[], pt?: [number, number], types: TokenSpec['types'] = pt ? ['Creature'] : ['Artifact']): TokenSpec => ({
  name,
  colors: [],
  types,
  subtypes,
  keywords: [],
  ...(pt ? { power: pt[0], toughness: pt[1] } : {}),
});

const CATALOG: CatalogToken[] = [
  { spec: spec('Gloom', ['Aura', 'Role'], undefined, ['Enchantment']) },
  { spec: spec('Gloomwing Moth', ['Insect'], [1, 1]) },
  { spec: spec('Sentinel', ['Golem'], [2, 2]) },
  { spec: spec('Gloomy Sentinel', ['Golem'], [3, 3]) },
  { spec: spec('Mire Spirit', ['Spirit'], [1, 1]) },
  { spec: spec('Água-viva', ['Jellyfish'], [0, 2]) },
];

const names = (q: string, limit?: number) => searchTokens(CATALOG, q, limit).map((t) => t.spec.name);

describe('token search', () => {
  it('puts the exact name first, then names that start with it, then names that hold it', () => {
    expect(names('gloom')).toEqual(['Gloom', 'Gloomwing Moth', 'Gloomy Sentinel']);
    expect(names('sentinel')).toEqual(['Sentinel', 'Gloomy Sentinel']);
  });

  it('matches subtypes and types', () => {
    expect(names('role')).toEqual(['Gloom']);
    expect(names('golem')).toEqual(['Gloomy Sentinel', 'Sentinel']);
  });

  it('needs every term, and a term can be the P/T', () => {
    expect(names('1/1 spirit')).toEqual(['Mire Spirit']);
    expect(names('golem 2/2')).toEqual(['Sentinel']);
  });

  it('ignores case and accents', () => {
    expect(names('AGUA')).toEqual(['Água-viva']);
    expect(names('vivá')).toEqual(['Água-viva']);
  });

  it('caps the list and answers nothing to an empty query', () => {
    expect(names('g', 2)).toHaveLength(2);
    expect(names('   ')).toEqual([]);
    expect(names('dragon')).toEqual([]);
  });
});

describe('token catalog', () => {
  it('fills missing art without repainting a deck token', () => {
    registerArt({ art: { 'token-deck': 'https://cdn/deck.jpg' } });
    registerMissingArt({ 'token-deck': 'https://cdn/catalog.jpg', 'token-new': 'https://cdn/new.jpg' });
    expect(artOf('token-deck')).toBe('https://cdn/deck.jpg');
    expect(artOf('token-new')).toBe('https://cdn/new.jpg');
  });

  it('loads once, with specs and art for every entry it files', async () => {
    const tokens = await loadTokenCatalog();
    expect(await loadTokenCatalog()).toBe(tokens);
    expect(tokens.length).toBeGreaterThan(0);
    for (const t of tokens) {
      expect(typeof t.spec.name).toBe('string');
      if (t.art) expect(artOf(tokenOracleId(t.spec))).toBeTruthy();
    }
  });
});
