/**
 * The workshop's Scryfall client: what it keeps of a card, the query it
 * sends, and that it asks once per question. `fetch` is a double — no
 * network in tests. Card names are invented.
 */
import { describe, expect, it, vi } from 'vitest';
import { createScryfallClient, searchQuery, toMeta, type ScryfallCard } from '../src/game/scryfallClient';

const ok = (body: unknown) => new Response(JSON.stringify(body), { status: 200, headers: { 'Content-Type': 'application/json' } });

describe('toMeta', () => {
  it('reads a plain card', () => {
    const card: ScryfallCard = {
      name: 'Quiet Orb',
      mana_cost: '{2}',
      cmc: 2,
      type_line: 'Artifact',
      oracle_text: 'Tap: add one mana.',
      color_identity: [],
      image_uris: { normal: 'https://img/orb.jpg' },
    };
    expect(toMeta(card)).toEqual({ name: 'Quiet Orb', manaCost: '{2}', cmc: 2, typeLine: 'Artifact', colorIdentity: [], oracleText: 'Tap: add one mana.', image: 'https://img/orb.jpg' });
  });

  it('takes cost, type and image from the front face of a double-faced card', () => {
    const card: ScryfallCard = {
      name: 'Tide Seer // Tide Wraith',
      cmc: 3,
      color_identity: ['U', 'B'],
      card_faces: [
        { name: 'Tide Seer', mana_cost: '{2}{U}', type_line: 'Creature — Human', oracle_text: 'front', image_uris: { normal: 'https://img/front.jpg' } },
        { name: 'Tide Wraith', mana_cost: '', type_line: 'Creature — Spirit', oracle_text: 'back' },
      ],
    };
    const m = toMeta(card);
    expect(m.manaCost).toBe('{2}{U}');
    expect(m.typeLine).toBe('Creature — Human');
    expect(m.image).toBe('https://img/front.jpg');
    expect(m.colorIdentity).toEqual(['U', 'B']);
  });
});

describe('searchQuery', () => {
  it('limits to the color identity and to paper cards', () => {
    expect(searchQuery(' bear ', ['W', 'G'])).toBe('bear game:paper id<=WG');
    expect(searchQuery('rock', [])).toBe('rock game:paper id<=C');
    expect(searchQuery('rock', null)).toBe('rock game:paper');
  });
});

describe('client', () => {
  it('caches a search and treats a 404 as no results', async () => {
    const fetchImpl = vi.fn(async (url: string) =>
      url.includes('nothing') ? new Response('{}', { status: 404 }) : ok({ data: [{ name: 'Gloam Cub', cmc: 2, type_line: 'Creature', color_identity: ['G'] }] }),
    );
    const client = createScryfallClient(fetchImpl as unknown as typeof fetch, () => 0);
    expect((await client.search('cub', null)).map((m) => m.name)).toEqual(['Gloam Cub']);
    await client.search('cub', null);
    expect(fetchImpl).toHaveBeenCalledTimes(1);
    expect(await client.search('nothing', null)).toEqual([]);
  });

  it('turns a network failure into a readable error and does not cache it', async () => {
    let fail = true;
    const fetchImpl = vi.fn(async () => {
      if (fail) throw new TypeError('offline');
      return ok({ data: [] });
    });
    const client = createScryfallClient(fetchImpl as unknown as typeof fetch, () => 0);
    await expect(client.search('x', null)).rejects.toThrow(/Scryfall não respondeu/);
    fail = false;
    expect(await client.search('x', null)).toEqual([]);
  });

  it('collection keeps the spelling the list used for a front-face name and reports unknown names', async () => {
    const fetchImpl = vi.fn(async (_url: string, init?: RequestInit) => {
      const body = JSON.parse(String(init?.body)) as { identifiers: { name: string }[] };
      expect(body.identifiers).toEqual([{ name: 'Tide Seer' }, { name: 'Made Up' }]);
      return ok({
        data: [{ name: 'Tide Seer // Tide Wraith', cmc: 3, color_identity: ['U'], card_faces: [{ name: 'Tide Seer', mana_cost: '{2}{U}', type_line: 'Creature' }, { name: 'Tide Wraith' }] }],
        not_found: [{ name: 'Made Up' }],
      });
    });
    const client = createScryfallClient(fetchImpl as unknown as typeof fetch, () => 0);
    const { found, missing } = await client.collection(['Tide Seer', 'Made Up', 'tide seer']);
    expect(found.map((m) => m.name)).toEqual(['Tide Seer']);
    expect(missing).toEqual(['Made Up']);
  });
});
