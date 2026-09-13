/**
 * The card database against a real (in-memory) SQLite: schema, upserts, FTS5
 * search and the script attachment that turns a row back into a CardDefinition.
 */
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { toRows, type ScryfallCard } from '@mtg-runner/cards';
import type { FaceScript } from '@mtg-runner/engine';
import { countCards, getCardByName, getDefinition, ftsQuery, insertBatch, openDatabase, putScript, searchCards, type Db } from '../src/db';

const bolt: ScryfallCard = {
  id: 'print-bolt',
  oracle_id: 'oracle-bolt',
  name: 'Sample Bolt',
  layout: 'normal',
  mana_cost: '{R}',
  type_line: 'Instant',
  oracle_text: 'Sample Bolt deals 3 damage to any target.',
  colors: ['R'],
  color_identity: ['R'],
  keywords: [],
  legalities: { commander: 'legal' },
  set: 'tst',
  collector_number: '1',
  image_uris: { normal: 'https://example.invalid/bolt.jpg' },
};

const bear: ScryfallCard = {
  id: 'print-bear',
  oracle_id: 'oracle-bear',
  name: 'Sample Bear',
  layout: 'normal',
  mana_cost: '{1}{G}',
  type_line: 'Creature — Bear',
  oracle_text: 'Vanilla.',
  power: '2',
  toughness: '2',
  colors: ['G'],
  color_identity: ['G'],
  keywords: [],
  legalities: { commander: 'legal' },
  set: 'tst',
  collector_number: '2',
  image_uris: { normal: 'https://example.invalid/bear.jpg' },
};

const rowsOf = (...cards: ScryfallCard[]) => cards.map((c) => toRows(c)!).filter(Boolean);

describe('card database', () => {
  let db: Db;
  beforeEach(() => {
    db = openDatabase(':memory:');
    insertBatch(db, rowsOf(bolt, bear));
  });
  afterEach(() => db.close());

  it('applies the schema and stores one row per oracle card', () => {
    expect(countCards(db)).toBe(2);
  });

  it('computes mana value from the mana cost', () => {
    expect(getCardByName(db, 'Sample Bolt')?.manaValue).toBe(1);
    expect(getCardByName(db, 'Sample Bear')?.manaValue).toBe(2);
  });

  it('keeps the printing and its image url', () => {
    const row = getCardByName(db, 'Sample Bear');
    expect(row?.printId).toBe('print-bear');
    expect(row?.imageUrl).toBe('https://example.invalid/bear.jpg');
  });

  it('finds cards by name, type line and oracle text', () => {
    expect(searchCards(db, 'bolt').map((r) => r.name)).toEqual(['Sample Bolt']);
    expect(searchCards(db, 'creature').map((r) => r.name)).toEqual(['Sample Bear']);
    expect(searchCards(db, 'damage').map((r) => r.name)).toEqual(['Sample Bolt']);
    expect(searchCards(db, 'sample').map((r) => r.name).sort()).toEqual(['Sample Bear', 'Sample Bolt']);
  });

  it('prefix-matches the term being typed', () => {
    expect(ftsQuery('sam bo')).toBe('"sam" "bo"*');
    expect(searchCards(db, 'sample bol').map((r) => r.name)).toEqual(['Sample Bolt']);
    expect(searchCards(db, '')).toEqual([]);
  });

  it('re-importing is idempotent and refreshes the search index', () => {
    insertBatch(db, rowsOf(bolt, bear));
    expect(countCards(db)).toBe(2);
    expect(searchCards(db, 'bolt')).toHaveLength(1); // not duplicated in FTS

    const renamed: ScryfallCard = { ...bolt, oracle_text: 'Sample Bolt deals 4 arrows to any target.' };
    insertBatch(db, rowsOf(renamed));
    expect(searchCards(db, 'arrows').map((r) => r.name)).toEqual(['Sample Bolt']);
    expect(searchCards(db, 'damage')).toHaveLength(0); // stale index row is gone
  });

  it('rebuilds the engine CardDefinition, unscripted by default', () => {
    const def = getDefinition(db, 'oracle-bear');
    expect(def?.name).toBe('Sample Bear');
    expect(def?.faces[0]?.power).toBe(2);
    expect(def?.faces[0]?.script).toBeUndefined(); // papelão até alguém scriptar (ADR-004)
    expect(getCardByName(db, 'Sample Bear')?.scripted).toBe(false);
  });

  it('attaches a script once one exists for that oracle id', () => {
    const script: FaceScript = {
      abilities: [{ kind: 'spell', targets: [{ kind: 'any' }], effect: { op: 'dealDamage', amount: 3, to: { target: 0 } } }],
    };
    putScript(db, 'oracle-bolt', 0, script);

    expect(getDefinition(db, 'oracle-bolt')?.faces[0]?.script).toEqual(script);
    expect(getCardByName(db, 'Sample Bolt')?.scripted).toBe(true);
    expect(getCardByName(db, 'Sample Bear')?.scripted).toBe(false);
  });

  it('returns null for an oracle id it does not have', () => {
    expect(getDefinition(db, 'nope')).toBeNull();
    expect(getCardByName(db, 'Nope')).toBeNull();
  });

  it('resolves a DFC by front-face name the way a decklist writes it', () => {
    const mdfc: ScryfallCard = {
      id: 'print-mdfc',
      oracle_id: 'oracle-mdfc',
      name: 'Front // Back',
      layout: 'modal_dfc',
      color_identity: ['U'],
      keywords: [],
      legalities: { commander: 'legal' },
      set: 'tst',
      collector_number: '3',
      card_faces: [
        { name: 'Front', mana_cost: '{1}{U}', type_line: 'Instant', oracle_text: 'Draw.', image_uris: { normal: 'https://example.invalid/2a.jpg' } },
        { name: 'Back', type_line: 'Land', oracle_text: 'Tapped.', image_uris: { normal: 'https://example.invalid/2b.jpg' } },
      ],
    };
    insertBatch(db, rowsOf(mdfc));
    expect(getCardByName(db, 'Front')?.oracleId).toBe('oracle-mdfc');
    expect(getCardByName(db, 'Front // Back')?.oracleId).toBe('oracle-mdfc');
  });
});
