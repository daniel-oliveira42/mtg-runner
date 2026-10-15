import { describe, expect, it } from 'vitest';
import { parseTypeLine, toCardDefinition, toRows, type ScryfallCard } from '@mtg-runner/cards';

const legendary: ScryfallCard = {
  id: 'print-1',
  oracle_id: 'oracle-1',
  name: 'Example Warlord',
  layout: 'normal',
  mana_cost: '{1}{R}{G}',
  type_line: 'Legendary Creature — Human Warrior',
  oracle_text: 'Haste',
  power: '3',
  toughness: '3',
  colors: ['R', 'G'],
  color_identity: ['R', 'G'],
  keywords: ['Haste'],
  legalities: { commander: 'legal' },
  set: 'tst',
  collector_number: '1',
  image_uris: { normal: 'https://example.invalid/1.jpg' },
};

const mdfc: ScryfallCard = {
  id: 'print-2',
  oracle_id: 'oracle-2',
  name: 'Front // Back',
  layout: 'modal_dfc',
  color_identity: ['U'],
  keywords: [],
  card_faces: [
    { name: 'Front', mana_cost: '{1}{U}', type_line: 'Instant', oracle_text: 'Draw a card.', image_uris: { normal: 'https://example.invalid/2a.jpg' } },
    { name: 'Back', type_line: 'Land', oracle_text: 'Back enters tapped.', image_uris: { normal: 'https://example.invalid/2b.jpg' } },
  ],
};

describe('scryfall conversion', () => {
  it('parses type lines into supertypes, types and subtypes', () => {
    expect(parseTypeLine('Legendary Creature — Human Warrior')).toEqual({ supertypes: ['Legendary'], types: ['Creature'], subtypes: ['Human', 'Warrior'] });
    expect(parseTypeLine('Basic Land — Forest')).toEqual({ supertypes: ['Basic'], types: ['Land'], subtypes: ['Forest'] });
    expect(parseTypeLine('Artifact Creature — Golem')).toEqual({ supertypes: [], types: ['Artifact', 'Creature'], subtypes: ['Golem'] });
    expect(parseTypeLine('Tribal Instant — Elf').types).toEqual(['Kindred', 'Instant']);
  });

  it('builds an unscripted definition with numeric P/T and lowercase keywords', () => {
    const def = toCardDefinition(legendary);
    expect(def.oracleId).toBe('oracle-1');
    expect(def.faces[0]!.power).toBe(3);
    expect(def.faces[0]!.keywords).toEqual(['haste']);
    expect(def.faces[0]!.supertypes).toEqual(['Legendary']);
    expect(def.faces[0]!.script).toBeUndefined();
    expect(def.colorIdentity).toEqual(['R', 'G']);
  });

  it('keeps every face of a multi-face card (OracleId → script is 1:N)', () => {
    const def = toCardDefinition(mdfc);
    expect(def.layout).toBe('modal_dfc');
    expect(def.faces.map((f) => f.name)).toEqual(['Front', 'Back']);
    expect(def.faces[1]!.types).toEqual(['Land']);
    const rows = toRows(mdfc)!;
    expect(rows.printing.image_url_back).toBe('https://example.invalid/2b.jpg');
    expect(rows.faces).toHaveLength(2);
  });

  it("does not leak a keyword onto a face whose own oracle text doesn't have it (transform cards, Sephiroth-shaped)", () => {
    const transformCard: ScryfallCard = {
      id: 'print-3',
      oracle_id: 'oracle-3',
      name: 'Front Soldier // Back Angel',
      layout: 'transform',
      color_identity: ['B'],
      // Scryfall's card-level keywords union both faces' abilities.
      keywords: ['Transform', 'Flying'],
      card_faces: [
        { name: 'Front Soldier', mana_cost: '{2}{B}', type_line: 'Creature — Soldier', oracle_text: 'Whenever this creature attacks, transform it.' },
        { name: 'Back Angel', type_line: 'Creature — Angel', oracle_text: 'Flying' },
      ],
    };
    const def = toCardDefinition(transformCard);
    expect(def.faces[0]!.keywords).not.toContain('flying');
    expect(def.faces[0]!.keywords).toContain('transform');
    expect(def.faces[1]!.keywords).toEqual(['flying']);
  });

  it('non-numeric power (*) is left undefined instead of NaN', () => {
    const def = toCardDefinition({ ...legendary, power: '*', toughness: '1+*' });
    expect(def.faces[0]!.power).toBeUndefined();
    expect(def.faces[0]!.toughness).toBeUndefined();
  });

  it('skips digital-only cards', () => {
    expect(toRows({ ...legendary, digital: true, legalities: { commander: 'not_legal' } })).toBeNull();
    expect(toRows({ ...legendary, digital: true, legalities: {} })).toBeNull();
  });

  it('keeps a paper card whose representative printing is digital', () => {
    expect(toRows({ ...legendary, digital: true })?.cards.name).toBe('Example Warlord');
    expect(toRows({ ...legendary, digital: true, legalities: { commander: 'banned' } })).not.toBeNull();
  });
});

describe('junk filtering', () => {
  const junk = (name: string, typeLine: string): ScryfallCard => ({
    id: `print-${name}`,
    oracle_id: `oracle-${name}`,
    name,
    layout: 'normal',
    type_line: typeLine,
    color_identity: [],
    keywords: [],
    set: 'sld',
    collector_number: '1',
  });

  it('drops products that are not playable cards', () => {
    // real rows seen in the Scryfall bulk (Secret Lair, promos)
    expect(toRows(junk('Sticker sheet', 'Stickers'))).toBeNull();
    expect(toRows(junk('Red Mana', 'Card'))).toBeNull();
    expect(toRows(junk('Storm Counter', 'Card'))).toBeNull();
    expect(toRows(junk('A Plane', 'Plane — Kaldheim'))).toBeNull();
  });

  it('keeps a vanilla creature with no oracle text', () => {
    // Terrian, World Tyrant really does have empty oracle text — empty is not junk
    const vanilla = { ...junk('Vanilla Beater', 'Legendary Creature — Ooze'), power: '9', toughness: '7', mana_cost: '{2}{G}{G}{G}' };
    expect(toRows(vanilla)?.cards.name).toBe('Vanilla Beater');
  });

  it('drops tokens, emblems and art-only objects from the general bulk import (token art comes through a separate fetch, ADR-053)', () => {
    // has a real recognized type, so only the layout check (not the junk-type filter) is what excludes it here
    expect(toRows({ ...junk('Treasure', 'Token Artifact — Treasure'), layout: 'token', image_uris: { normal: 'https://example.invalid/treasure.jpg' } })).toBeNull();
    expect(toRows({ ...junk('Monarch', 'Emblem'), layout: 'emblem' })).toBeNull();
    expect(toRows({ ...junk('Some Art', 'Card'), layout: 'art_series' })).toBeNull();
    expect(toRows({ ...junk('Some Token Front // Back', 'Token Creature — Human'), layout: 'double_faced_token' })).toBeNull();
  });
});
