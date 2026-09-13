import { describe, expect, it } from 'vitest';
import { artUrl, resolveArtSrc, type DeckBundle } from '../src/game/deck';
import { BUNDLES, hasRealDecks } from '../src/game/setup';

describe('resolveArtSrc', () => {
  it('passes Scryfall URLs through', () => {
    expect(resolveArtSrc('https://cards.scryfall.io/normal/front/a/b/ab.jpg')).toBe(
      'https://cards.scryfall.io/normal/front/a/b/ab.jpg',
    );
  });

  it('passes protocol-relative and data URLs through', () => {
    expect(resolveArtSrc('//cards.scryfall.io/x.jpg')).toBe('//cards.scryfall.io/x.jpg');
    expect(resolveArtSrc('data:image/gif;base64,R0lGODlhAQABAAAAACw=')).toBe(
      'data:image/gif;base64,R0lGODlhAQABAAAAACw=',
    );
  });

  it('maps a leftover local filename onto /cards/', () => {
    expect(resolveArtSrc('abc.jpg')).toBe('/cards/abc.jpg');
  });

  it('returns undefined when the bundle has no art for that card', () => {
    expect(resolveArtSrc(undefined)).toBeUndefined();
    const empty: DeckBundle = {
      name: 'empty',
      list: { cards: [] },
      defs: [],
      art: {},
      stats: { total: 0, distinct: 0, scripted: 0, unscripted: 0 },
    };
    expect(artUrl(empty, 'missing')).toBeUndefined();
  });
});

describe('example Commander bundles', () => {
  it('ship in git so a clone or Cloudflare build does not fall back to fixtures', () => {
    expect(hasRealDecks).toBe(true);
    expect(BUNDLES.map((b) => b.name).sort()).toEqual([
      'Aragorn, King of Gondor',
      'Cloud, Ex-SOLDIER',
      'Giada, Font of Hope',
      'Grist, Voracious Larva',
      'Hearthhull, the Worldseed',
      'Prosper, Tome-Bound',
      'Sephiroth, Fabled SOLDIER',
    ]);
    for (const bundle of BUNDLES) {
      expect(bundle.list.commanders).toHaveLength(1);
      expect(Object.keys(bundle.art).length).toBeGreaterThan(0);
      for (const url of Object.values(bundle.art)) {
        expect(url).toMatch(/^https:\/\//);
      }
    }
  });
});
