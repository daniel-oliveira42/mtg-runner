/**
 * The front door's reading of a deck bundle (deckGallery.ts): hero art,
 * colour identity, the viewer's sections and the mana curve. Synthetic
 * bundles for the edge cases, plus one pass over the committed decks so a
 * new export that breaks the viewer's arithmetic fails here.
 */
import { describe, expect, it } from 'vitest';
import type { CardDefinition, Color, OracleId } from '@mtg-runner/engine';
import type { DeckBundle } from '../src/game/deck';
import { artCrop, bundleByName, deckCard, deckSections, manaCurve, manaValue } from '../src/game/deckGallery';
import { BUNDLES } from '../src/game/setup';

function def(id: string, types: string[], manaCost?: string, colorIdentity: Color[] = [], scripted = true): CardDefinition {
  return {
    oracleId: id as OracleId,
    name: id,
    layout: 'normal',
    colorIdentity,
    faces: [
      {
        name: id,
        manaCost,
        typeLine: types.join(' '),
        supertypes: [],
        types,
        subtypes: [],
        colors: [],
        keywords: [],
        oracleText: '',
        ...(scripted ? { script: { abilities: [] } } : {}),
      },
    ],
  } as unknown as CardDefinition;
}

function bundle(name: string, commanders: CardDefinition[], cards: [CardDefinition, number][]): DeckBundle {
  const total = commanders.length + cards.reduce((n, [, c]) => n + c, 0);
  return {
    name,
    list: { cards: cards.map(([d, count]) => ({ oracleId: d.oracleId, count })), commanders: commanders.map((d) => d.oracleId) },
    defs: [...commanders, ...cards.map(([d]) => d)],
    art: Object.fromEntries(commanders.map((d) => [d.oracleId, `https://cards.scryfall.io/normal/front/a/b/${d.oracleId}.jpg?1`])),
    stats: { total, distinct: commanders.length + cards.length, scripted: 0, unscripted: 0 },
  } as DeckBundle;
}

const BOSS = def('boss', ['Creature'], '{2}{G}{U}{R}', ['R', 'G', 'U']);
const PARTNER = def('partner', ['Creature'], '{1}{W}', ['W']);
const BEAR = def('bear', ['Creature'], '{1}{G}');
const BIG = def('big', ['Creature'], '{9}{G}');
const FIREBALL = def('fireball', ['Sorcery'], '{X}{R}', [], false);
const ROCK = def('rock', ['Artifact'], '{1}');
const GOLEM = def('golem', ['Artifact', 'Creature'], '{4}');
const FOREST = def('forest', ['Land'], undefined, [], false);

describe('artCrop', () => {
  it('turns a Scryfall card image into its illustration', () => {
    expect(artCrop('https://cards.scryfall.io/normal/front/1/c/x.jpg?1')).toBe('https://cards.scryfall.io/art_crop/front/1/c/x.jpg?1');
  });

  it('leaves anything else alone', () => {
    expect(artCrop('/cards/local.jpg')).toBe('/cards/local.jpg');
    expect(artCrop('https://example.com/normal/x.jpg')).toBe('https://example.com/normal/x.jpg');
    expect(artCrop(undefined)).toBeUndefined();
  });
});

describe('deckCard', () => {
  it('reads colour identity across commanders in WUBRG order', () => {
    const card = deckCard(bundle('Duo', [BOSS, PARTNER], [[BEAR, 1]]));
    expect(card.colorIdentity).toEqual(['W', 'U', 'R', 'G']);
    expect(card.commanderNames).toEqual(['boss', 'partner']);
    expect(card.heroArt).toContain('/art_crop/');
  });
});

describe('bundleByName', () => {
  const pool = [bundle('A', [BOSS], []), bundle('B', [PARTNER], [])];

  it('finds the local bundle a catalog entry names', () => {
    expect(bundleByName('B', pool)?.name).toBe('B');
  });

  it('misses a pasted deck or a placeholder label', () => {
    expect(bundleByName('Minha lista', pool)).toBeUndefined();
    expect(bundleByName('—', pool)).toBeUndefined();
    expect(bundleByName(undefined, pool)).toBeUndefined();
  });
});

describe('manaValue', () => {
  it('counts generic, coloured and hybrid symbols, X as zero', () => {
    expect(manaValue('{2}{G}{U}')).toBe(4);
    expect(manaValue('{X}{R}')).toBe(1);
    expect(manaValue('{W/U}{W/U}')).toBe(2);
    expect(manaValue(undefined)).toBe(0);
  });
});

describe('deckSections', () => {
  const b = bundle('Mix', [BOSS], [
    [BEAR, 2],
    [GOLEM, 1],
    [FIREBALL, 1],
    [ROCK, 1],
    [FOREST, 30],
  ]);

  it('puts the commander first, in a group of its own', () => {
    const sections = deckSections(b);
    expect(sections[0]).toMatchObject({ key: 'commander', count: 1 });
    expect(sections.map((s) => s.key)).toEqual(['commander', 'creature', 'sorcery', 'artifact', 'land']);
  });

  it('files an artifact creature as a creature', () => {
    const creatures = deckSections(b).find((s) => s.key === 'creature')!;
    expect(creatures.entries.map((e) => e.def.name)).toEqual(['bear', 'golem']);
  });

  it('flags unscripted spells as manual but never a land', () => {
    const all = deckSections(b).flatMap((s) => s.entries);
    expect(all.find((e) => e.def.name === 'fireball')?.manual).toBe(true);
    expect(all.find((e) => e.def.name === 'forest')?.manual).toBe(false);
  });

  it('adds up to the deck size for every committed deck', () => {
    for (const real of BUNDLES) {
      const sum = deckSections(real).reduce((n, s) => n + s.count, 0);
      expect(sum, real.name).toBe(real.stats.total);
    }
  });
});

describe('manaCurve', () => {
  it('buckets nonland cards 0..6 and 7+, leaving lands and the commander out', () => {
    const curve = manaCurve(bundle('Curve', [BOSS], [
      [BEAR, 2],
      [BIG, 1],
      [FIREBALL, 1],
      [ROCK, 3],
      [FOREST, 30],
    ]));
    expect(curve).toEqual([0, 4, 2, 0, 0, 0, 0, 1]);
  });
});
