import { describe, expect, it } from 'vitest';
import { deckEmblems, toRows, toTokenRow, type ScryfallCard } from '@mtg-runner/cards';
import { emblemsOfDeck, getCardByName, getDefinition, insertBatch, loadEmblemParts, loadTokenParts, openDatabase } from '../src/db';

const source: ScryfallCard = {
  id: 'print-keeper', oracle_id: 'keeper', name: 'Memory Keeper', layout: 'normal', type_line: 'Creature — Wizard',
  all_parts: [
    { id: 'crest-print', component: 'combo_piece', name: 'Keeper Emblem', type_line: 'Emblem — Keeper' },
    { id: 'guide-print', component: 'combo_piece', name: 'Guide // Memory Emblem', type_line: 'Card // Emblem' },
    { id: 'unrelated', component: 'combo_piece', name: 'Memory Stone', type_line: 'Artifact' },
  ],
};
const crest: ScryfallCard = {
  id: 'crest-print', oracle_id: 'crest', name: 'Keeper Emblem', layout: 'emblem', type_line: 'Emblem — Keeper',
  oracle_text: 'Creatures you control have vigilance.', image_uris: { normal: 'https://cdn/crest.jpg' },
};
const memory: ScryfallCard = {
  id: 'guide-print', name: 'Guide // Memory Emblem', layout: 'double_faced_token',
  card_faces: [
    { name: 'Guide', type_line: 'Card', image_uris: { normal: 'https://cdn/guide.jpg' } },
    { name: 'Memory Emblem', type_line: 'Emblem', oracle_text: 'Remember the chosen creature.', image_uris: { normal: 'https://cdn/memory.jpg' } },
  ],
};

describe('related emblems', () => {
  it('imports combo-piece emblems with their own face art, separately from tokens and playable cards', () => {
    const db = openDatabase(':memory:');
    try {
      expect(toRows(source)!.tokenParts.map((p) => p.token_print_id)).toEqual(['crest-print', 'guide-print']);
      insertBatch(db, [toRows(source)!, toTokenRow(crest)!, toTokenRow(memory)!]);
      const parts = loadEmblemParts(db).get('keeper')!;
      expect(parts.map((p) => [p.spec.name, p.spec.text, p.art])).toEqual([
        ['Keeper Emblem', crest.oracle_text, 'https://cdn/crest.jpg'],
        ['Memory Emblem', 'Remember the chosen creature.', 'https://cdn/memory.jpg'],
      ]);
      expect(loadTokenParts(db).get('keeper')).toBeUndefined();
      expect(getCardByName(db, 'Keeper Emblem')).toBeNull();
      const result = emblemsOfDeck(db, [getDefinition(db, 'keeper')!]);
      expect(result.emblems).toHaveLength(2);
      for (const spec of result.emblems) expect(result.art[spec.artId!]).toBeTruthy();
      expect(deckEmblems([parts, parts])).toEqual(result);
    } finally { db.close(); }
  });

  it('retains the free-form token filter for unrelated and typeless auxiliaries', () => {
    expect(toTokenRow({ ...crest, type_line: 'Card' })).toBeNull();
    expect(toTokenRow({ ...crest, digital: true })).toBeNull();
  });
});
