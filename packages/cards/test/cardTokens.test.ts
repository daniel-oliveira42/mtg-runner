/**
 * A deck's token suggestions: script specs plus Scryfall relations
 * (`all_parts`), through the pure core and the local database the catalog
 * export (`pnpm cards:deck`) reads. Every card and token here is invented.
 */
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { cardTokens, deckTokens, isWantedPrinting, toRows, toTokenRow, type ScryfallCard } from '@mtg-runner/cards';
import { TREASURE_TOKEN, tokenArtId, tokenOracleId, type CardDefinition, type FaceScript, type TokenSpec } from '@mtg-runner/engine';
import { getCardByName, getDefinition, insertBatch, loadTokenParts, openDatabase, putScript, searchCards, tokensOfDeck, type Db } from '../src/db';

const SQUIRE: TokenSpec = { name: 'Squire', colors: ['W'], types: ['Creature'], subtypes: ['Squire'], power: 1, toughness: 1, keywords: ['flying'] };

const makes = (token: TokenSpec) => ({ abilities: [{ kind: 'activated', effect: { op: 'createToken', token } }] }) as unknown as FaceScript;

const card = (oracleId: string, name: string, script?: FaceScript): CardDefinition => ({
  oracleId,
  name,
  layout: 'normal',
  colorIdentity: [],
  faces: [{ name, typeLine: 'Creature', supertypes: [], types: ['Creature'], subtypes: [], colors: [], keywords: [], oracleText: '', ...(script ? { script } : {}) }],
});

describe('cardTokens', () => {
  it('keeps the script spec when a relation names the same token', () => {
    const def = card('marshal', 'Banner Marshal', makes(SQUIRE));
    const related = { spec: { ...SQUIRE, keywords: [] }, art: 'https://cdn/squire.jpg' };
    expect(cardTokens(def, [related])).toEqual([{ spec: SQUIRE, art: 'https://cdn/squire.jpg' }]);
  });

  it('gives a related Treasure the engine mana ability', () => {
    const plain: TokenSpec = { name: 'Treasure', colors: [], types: ['Artifact'], subtypes: ['Treasure'], keywords: [] };
    const [t] = cardTokens(card('hoard', 'Coinhoard Drake'), [{ spec: plain }]);
    expect(t!.spec).toEqual(TREASURE_TOKEN);
  });

  it('prefers curated art over the relation printing', () => {
    const def = card('marshal', 'Banner Marshal');
    const curated = (id: string) => (id === tokenArtId(SQUIRE) ? 'https://cdn/curated.jpg' : undefined);
    expect(cardTokens(def, [{ spec: SQUIRE, art: 'https://cdn/print.jpg' }], curated)[0]!.art).toBe('https://cdn/curated.jpg');
  });
});

describe('deckTokens', () => {
  it('dedupes across cards and files art under the full id and the art key', () => {
    const { tokens, art } = deckTokens([[{ spec: SQUIRE }], [{ spec: SQUIRE, art: 'https://cdn/squire.jpg' }]]);
    expect(tokens).toEqual([SQUIRE]);
    expect(art).toEqual({ [tokenOracleId(SQUIRE)]: 'https://cdn/squire.jpg', [tokenArtId(SQUIRE)]: 'https://cdn/squire.jpg' });
  });
});

const printing = (id: string, n: string) => ({ set: 'tst', collector_number: n, legalities: { commander: 'legal' }, id });

const mystic: ScryfallCard = {
  ...printing('print-mystic', '1'),
  oracle_id: 'oracle-mystic',
  name: 'Sproutcaller Mystic',
  layout: 'normal',
  type_line: 'Creature — Elf Druid',
  oracle_text: 'When this enters, create a 1/1 green Sprout creature token.',
  colors: ['G'],
  all_parts: [
    { id: 'print-mystic', component: 'combo_piece', name: 'Sproutcaller Mystic' },
    { id: 'print-sprout', component: 'token', name: 'Sprout' },
    { id: 'print-ember-spark', component: 'token', name: 'Ember' },
    { id: 'print-copy', component: 'token', name: 'Copy' },
  ],
};

const sprout: ScryfallCard = {
  ...printing('print-sprout', 'T1'),
  oracle_id: 'oracle-sprout',
  name: 'Sprout',
  layout: 'token',
  type_line: 'Token Creature — Sprout',
  power: '1',
  toughness: '1',
  colors: ['G'],
  image_uris: { normal: 'https://cdn/sprout.jpg' },
};

/** a double-faced token: two tokens back to back, each with its own oracle id */
const sparkEmber: ScryfallCard = {
  ...printing('print-ember-spark', 'T2'),
  name: 'Spark // Ember',
  layout: 'double_faced_token',
  card_faces: [
    { name: 'Spark', oracle_id: 'oracle-spark', type_line: 'Token Creature — Elemental', power: '1', toughness: '1', colors: ['R'], image_uris: { normal: 'https://cdn/spark.jpg' } },
    { name: 'Ember', oracle_id: 'oracle-ember', type_line: 'Token Artifact — Ember', colors: [], image_uris: { normal: 'https://cdn/ember.jpg' } },
  ],
};

/** a Role pair: Scryfall's layout is `flip`, only the "Token …" type line tells it apart */
const gloomHex: ScryfallCard = {
  ...printing('print-gloom-hex', 'T4'),
  oracle_id: 'oracle-gloom-hex',
  name: 'Gloom // Hex',
  layout: 'flip',
  type_line: 'Token Enchantment — Aura Role // Token Enchantment — Aura Role',
  image_uris: { normal: 'https://cdn/gloom-hex.jpg' },
  card_faces: [
    { name: 'Gloom', type_line: 'Token Enchantment — Aura Role', oracle_text: 'Enchant creature\nEnchanted creature gets +1/+1.' },
    { name: 'Hex', type_line: 'Token Enchantment — Aura Role', oracle_text: 'Enchant creature\nEnchanted creature has base power and toughness 1/1.' },
  ],
};

const hexer: ScryfallCard = {
  ...printing('print-hexer', '2'),
  oracle_id: 'oracle-hexer',
  name: 'Gloomwood Hexer',
  layout: 'normal',
  type_line: 'Creature — Human Warlock',
  oracle_text: 'When this enters, create a Hex Role token attached to target creature.',
  colors: ['B'],
  all_parts: [{ id: 'print-gloom-hex', component: 'token', name: 'Gloom // Hex' }],
};

const copy: ScryfallCard ={ ...printing('print-copy', 'T3'), oracle_id: 'oracle-copy', name: 'Copy', layout: 'token', type_line: 'Token' };

describe('token relations in the card database', () => {
  let db: Db;
  beforeEach(() => {
    db = openDatabase(':memory:');
    insertBatch(db, [toRows(mystic)!]);
    insertBatch(db, [sprout, sparkEmber, copy].map(toTokenRow).filter((r) => r !== null));
  });
  afterEach(() => db.close());

  it('turns every related token printing into a spec with its art', () => {
    const parts = loadTokenParts(db).get('oracle-mystic')!;
    expect(parts.map((p) => [p.spec.name, p.art])).toEqual([
      ['Sprout', 'https://cdn/sprout.jpg'],
      ['Ember', 'https://cdn/ember.jpg'],
    ]);
    expect(parts[0]!.spec).toEqual({ name: 'Sprout', colors: ['G'], types: ['Creature'], subtypes: ['Sprout'], power: 1, toughness: 1, keywords: [] });
  });

  it('gives a deck of unscripted cards its tokens (catalog export)', () => {
    const { tokens, art } = tokensOfDeck(db, [getDefinition(db, 'oracle-mystic')!]);
    expect(tokens.map((t) => t.name)).toEqual(['Sprout', 'Ember']);
    for (const t of tokens) expect(art[tokenOracleId(t)]).toBeTruthy();
  });

  it('adds script tokens the relations do not name', () => {
    putScript(db, 'oracle-mystic', 0, makes(SQUIRE));
    const { tokens } = tokensOfDeck(db, [getDefinition(db, 'oracle-mystic')!]);
    expect(tokens.map((t) => t.name)).toEqual(['Squire', 'Sprout', 'Ember']);
  });

  it('keeps token printings out of name lookups and search', () => {
    expect(getCardByName(db, 'Sprout')).toBeNull();
    expect(searchCards(db, 'Sprout').map((r) => r.name)).toEqual(['Sproutcaller Mystic']);
  });

  it('offers both faces of a Role pair Scryfall files as a flip card', () => {
    insertBatch(db, [toRows(hexer)!]);
    insertBatch(db, [toTokenRow(gloomHex)!]);
    const { tokens, art } = tokensOfDeck(db, [getDefinition(db, 'oracle-hexer')!]);
    expect(tokens.map((t) => [t.name, t.types, t.subtypes])).toEqual([
      ['Gloom', ['Enchantment'], ['Aura', 'Role']],
      ['Hex', ['Enchantment'], ['Aura', 'Role']],
    ]);
    expect(art[tokenOracleId(tokens[0]!)]).toBe('https://cdn/gloom-hex.jpg');
  });

  it('keeps a flip Role pair out of the playable cards', () => {
    expect(isWantedPrinting(gloomHex)).toBe(false);
    expect(toRows(gloomHex)).toBeNull();
    insertBatch(db, [toTokenRow(gloomHex)!]);
    expect(getCardByName(db, 'Gloom // Hex')).toBeNull();
    expect(searchCards(db, 'Gloom')).toEqual([]);
  });

  it('re-importing a card replaces its relations', () => {
    insertBatch(db, [toRows({ ...mystic, all_parts: [{ id: 'print-sprout', component: 'token', name: 'Sprout' }] })!]);
    expect(loadTokenParts(db).get('oracle-mystic')!.map((p) => p.spec.name)).toEqual(['Sprout']);
  });
});
