/**
 * The workshop's Scryfall client: what it keeps of a card, the query it
 * sends, and that it asks once per question. `fetch` is a double — no
 * network in tests. Card names are invented.
 */
import { describe, expect, it, vi } from 'vitest';
import { createScryfallClient, filterPrintings, searchQuery, toMeta, type CardPrinting, type ScryfallCard } from '../src/game/scryfallClient';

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

  it('collection asks for the front face of a full "Front // Back" name, which Scryfall would not find', async () => {
    const fetchImpl = vi.fn(async (_url: string, init?: RequestInit) => {
      const body = JSON.parse(String(init?.body)) as { identifiers: { name: string }[] };
      expect(body.identifiers).toEqual([{ name: 'Tide Seer' }, { name: 'Made Up' }]);
      return ok({
        data: [{ name: 'Tide Seer // Tide Shoals', cmc: 2, color_identity: ['U'], card_faces: [{ name: 'Tide Seer', mana_cost: '{1}{U}', type_line: 'Instant' }, { name: 'Tide Shoals', type_line: 'Land' }] }],
        not_found: [{ name: 'Made Up' }],
      });
    });
    const client = createScryfallClient(fetchImpl as unknown as typeof fetch, () => 0);
    const { found, missing } = await client.collection(['Tide Seer // Tide Shoals', 'Made Up // Nowhere']);
    expect(found).toEqual([expect.objectContaining({ name: 'Tide Seer // Tide Shoals', typeLine: 'Instant' })]);
    expect(missing).toEqual(['Made Up // Nowhere']);
  });
});

describe('printings', () => {
  it('collection asks for the printing a line names and falls back to the name when Scryfall lacks it', async () => {
    const calls: unknown[] = [];
    const fetchImpl = vi.fn(async (_url: string, init?: RequestInit) => {
      const { identifiers } = JSON.parse(String(init?.body)) as { identifiers: Record<string, string>[] };
      calls.push(identifiers);
      if (identifiers.some((i) => i.collector_number)) {
        return ok({
          data: [
            { name: 'Quiet Orb', cmc: 2, type_line: 'Artifact', color_identity: [], set: 'abc', collector_number: '12', image_uris: { normal: 'https://img/abc.jpg' } },
            // a wrong number names another card of the set: not Gloam Cub's printing
            { name: 'Other Card', cmc: 5, type_line: 'Sorcery', color_identity: ['B'], set: 'zzz', collector_number: '9' },
          ],
        });
      }
      return ok({ data: [{ name: 'Gloam Cub', cmc: 1, type_line: 'Creature', color_identity: ['G'], set: 'def', collector_number: '3' }] });
    });
    const client = createScryfallClient(fetchImpl as unknown as typeof fetch, () => 0);
    const { found } = await client.collection([
      { name: 'quiet orb', print: { set: 'ABC', number: '12' } },
      { name: 'Gloam Cub', print: { set: 'ZZZ', number: '9' } },
    ]);
    expect(calls).toEqual([[{ set: 'abc', collector_number: '12' }, { set: 'zzz', collector_number: '9' }], [{ name: 'Gloam Cub' }]]);
    expect(found).toEqual([
      expect.objectContaining({ name: 'quiet orb', image: 'https://img/abc.jpg', print: { set: 'ABC', number: '12' } }),
      expect.objectContaining({ name: 'Gloam Cub', print: { set: 'DEF', number: '3' } }),
    ]);
  });

  it('prints offers only printings a decklist line can name', async () => {
    const img = { normal: 'https://img/x.jpg' };
    const fetchImpl = vi.fn(async (url: string) => {
      expect(decodeURIComponent(url)).toContain('q=!"Quiet Orb" game:paper');
      expect(url).toContain('unique=prints');
      return ok({
        data: [
          { name: 'Quiet Orb', set: 'abc', set_name: 'Alpha Bravo', collector_number: '12', released_at: '2024-01-01', image_uris: img },
          { name: 'Quiet Orb', set: 'abc', collector_number: '230†', image_uris: img },
          { name: 'Quiet Orb', set: 'def', collector_number: '7' },
        ],
      });
    });
    const client = createScryfallClient(fetchImpl as unknown as typeof fetch, () => 0);
    expect(await client.prints('Quiet Orb')).toEqual([{ set: 'ABC', number: '12', setName: 'Alpha Bravo', released: '2024-01-01', image: 'https://img/x.jpg' }]);
  });

  it('prints follows next_page, so a card printed in hundreds of sets shows them all', async () => {
    const img = { normal: 'https://img/x.jpg' };
    const urls: string[] = [];
    const fetchImpl = vi.fn(async (url: string) => {
      urls.push(url);
      if (url === 'https://api.scryfall.com/page2') {
        return ok({ has_more: false, data: [{ name: 'Quiet Orb', set: 'old', set_name: 'Old Echo', collector_number: '1', image_uris: img }] });
      }
      return ok({
        has_more: true,
        next_page: 'https://api.scryfall.com/page2',
        data: [{ name: 'Quiet Orb', set: 'new', set_name: 'New Dawn', collector_number: '9', image_uris: img }],
      });
    });
    const client = createScryfallClient(fetchImpl as unknown as typeof fetch, () => 0);
    expect((await client.prints('Quiet Orb')).map((p) => p.set)).toEqual(['NEW', 'OLD']);
    expect(urls).toHaveLength(2);
    // the whole card is one cached answer
    await client.prints('Quiet Orb');
    expect(urls).toHaveLength(2);
  });

  it('prints shows each page while the rest loads', async () => {
    const img = { normal: 'https://img/x.jpg' };
    const fetchImpl = vi.fn(async (url: string) =>
      url.endsWith('/page2')
        ? ok({ has_more: false, data: [{ name: 'Quiet Orb', set: 'old', collector_number: '1', image_uris: img }] })
        : ok({ has_more: true, next_page: 'https://api.scryfall.com/page2', data: [{ name: 'Quiet Orb', set: 'new', collector_number: '9', image_uris: img }] }),
    );
    const client = createScryfallClient(fetchImpl as unknown as typeof fetch, () => 0);
    const seen: string[][] = [];
    const all = await client.prints('Quiet Orb', (soFar) => seen.push(soFar.map((p) => p.set)));
    expect(seen).toEqual([['NEW']]);
    expect(all.map((p) => p.set)).toEqual(['NEW', 'OLD']);
  });

  it('prints keeps the pages that came when a later one fails, and asks again next time', async () => {
    const img = { normal: 'https://img/x.jpg' };
    let page2Fails = true;
    const fetchImpl = vi.fn(async (url: string) => {
      if (url.endsWith('/page2')) {
        return page2Fails ? new Response('', { status: 500 }) : ok({ has_more: false, data: [{ name: 'Quiet Orb', set: 'old', collector_number: '1', image_uris: img }] });
      }
      return ok({ has_more: true, next_page: 'https://api.scryfall.com/page2', data: [{ name: 'Quiet Orb', set: 'new', collector_number: '9', image_uris: img }] });
    });
    const client = createScryfallClient(fetchImpl as unknown as typeof fetch, () => 0);
    expect((await client.prints('Quiet Orb')).map((p) => p.set)).toEqual(['NEW']);
    page2Fails = false;
    expect((await client.prints('Quiet Orb')).map((p) => p.set)).toEqual(['NEW', 'OLD']);
  });
});

describe('filterPrintings', () => {
  const print = (set: string, setName: string, released?: string): CardPrinting => ({
    set,
    number: '1',
    setName,
    ...(released ? { released } : {}),
    image: 'https://img/x.jpg',
  });
  const all = [
    print('ABM', 'Alpha Bravo Masters', '2023-08-04'),
    print('ABM2', 'Alpha Bravo Masters Extras', '2023-08-04'),
    print('XLD', 'Xylo Drop', '2021-03-01'),
    print('CDE', 'Charlie Delta', '2021-06-18'),
    print('OLD', 'Old Echo'),
  ];
  const sets = (q: string) => filterPrintings(all, q).map((p) => p.set);

  it('matches part of the set name, ignoring case', () => {
    expect(sets('bravo mast')).toEqual(['ABM', 'ABM2']);
  });

  it('matches the set code and the year', () => {
    expect(sets('xld')).toEqual(['XLD']);
    expect(sets('2021')).toEqual(['XLD', 'CDE']);
  });

  it('needs every word to match', () => {
    expect(sets('drop 2021')).toEqual(['XLD']);
    expect(sets('drop 2023')).toEqual([]);
  });

  it('an empty query keeps everything, in order', () => {
    expect(sets('  ')).toEqual(['ABM', 'ABM2', 'XLD', 'CDE', 'OLD']);
  });
});
