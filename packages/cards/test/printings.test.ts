import { describe, expect, it, vi } from 'vitest';
import { fetchPrintingArt, printKey, type PrintingHint } from '../src/printings';

interface FakeCard {
  id: string;
  oracle_id: string;
  name: string;
  set: string;
  collector_number: string;
  image_uris?: { normal: string };
  card_faces?: { name: string; oracle_id?: string; image_uris?: { normal: string } }[];
}

function card(overrides: Partial<FakeCard> & { id: string; name: string; set: string; collector_number: string }): FakeCard {
  return {
    oracle_id: `oracle-${overrides.id}`,
    image_uris: { normal: `https://cdn/${overrides.id}.jpg` },
    ...overrides,
  };
}

/** A fetch double that answers with whatever cards match the posted identifiers. */
function fakeFetch(pool: FakeCard[]) {
  return vi.fn(async (_url: string, init?: RequestInit) => {
    const body = JSON.parse(String(init?.body)) as { identifiers: Record<string, string>[] };
    const data = body.identifiers
      .map((id) =>
        pool.find(
          (c) =>
            c.set === id['set'] &&
            (id['collector_number'] ? c.collector_number === id['collector_number'] : c.name === id['name']),
        ),
      )
      .filter(Boolean);
    return new Response(JSON.stringify({ data }), { status: 200 });
  }) as unknown as typeof fetch & { mock: { calls: unknown[][] } };
}

const hint = (set: string, number?: string, name = 'Sol Ring'): PrintingHint => ({ name, set, ...(number ? { number } : {}) });

describe('printKey', () => {
  it('keys by set and collector number, case-insensitively', () => {
    expect(printKey(hint('LTR', '123'))).toBe(printKey(hint('ltr', '123')));
  });

  it('falls back to the name when the line has no collector number', () => {
    expect(printKey(hint('M11'))).toBe('m11/name:sol ring');
  });
});

describe('fetchPrintingArt', () => {
  it('never calls out when there is nothing to look up', async () => {
    const fetchImpl = fakeFetch([]);
    const result = await fetchPrintingArt([], { fetchImpl });
    expect(fetchImpl.mock.calls).toHaveLength(0);
    expect(result).toEqual({ byKey: new Map(), failed: 0 });
  });

  it('resolves a printing into its id, oracle id and art', async () => {
    const fetchImpl = fakeFetch([card({ id: 'sol-ltr', name: 'Sol Ring', set: 'ltr', collector_number: '123' })]);
    const { byKey, failed } = await fetchPrintingArt([hint('LTR', '123')], { fetchImpl });
    expect(failed).toBe(0);
    expect(byKey.get('ltr/123')).toEqual({
      printId: 'sol-ltr',
      oracleId: 'oracle-sol-ltr',
      art: 'https://cdn/sol-ltr.jpg',
    });
  });

  it('carries the back face art of a double-faced printing', async () => {
    const fetchImpl = fakeFetch([
      card({
        id: 'dfc',
        name: 'Delver of Secrets',
        set: 'isd',
        collector_number: '51',
        image_uris: undefined,
        card_faces: [
          { name: 'Delver of Secrets', image_uris: { normal: 'https://cdn/front.jpg' } },
          { name: 'Insectile Aberration', image_uris: { normal: 'https://cdn/back.jpg' } },
        ],
      }),
    ]);
    const { byKey } = await fetchPrintingArt([hint('ISD', '51', 'Delver of Secrets')], { fetchImpl });
    expect(byKey.get('isd/51')).toMatchObject({ art: 'https://cdn/front.jpg', artBack: 'https://cdn/back.jpg' });
  });

  it('deduplicates repeated printings and batches 75 per request', async () => {
    const pool = Array.from({ length: 80 }, (_, i) =>
      card({ id: `c${i}`, name: `Card ${i}`, set: 'ltr', collector_number: String(i) }),
    );
    const fetchImpl = fakeFetch(pool);
    const hints = [
      ...pool.map((c) => hint('LTR', c.collector_number, c.name)),
      ...pool.slice(0, 10).map((c) => hint('LTR', c.collector_number, c.name)),
    ];
    const { byKey, failed } = await fetchPrintingArt(hints, { fetchImpl });
    expect(fetchImpl.mock.calls).toHaveLength(2);
    expect(byKey.size).toBe(80);
    expect(failed).toBe(0);
  });

  it('stops at the lookup ceiling instead of hammering Scryfall', async () => {
    const pool = Array.from({ length: 200 }, (_, i) =>
      card({ id: `c${i}`, name: `Card ${i}`, set: 'ltr', collector_number: String(i) }),
    );
    const fetchImpl = fakeFetch(pool);
    const { byKey, failed } = await fetchPrintingArt(
      pool.map((c) => hint('LTR', c.collector_number, c.name)),
      { fetchImpl },
    );
    expect(fetchImpl.mock.calls).toHaveLength(2);
    expect(byKey.size).toBe(150);
    expect(failed).toBe(50);
  });

  it('counts a printing Scryfall does not know as failed', async () => {
    const fetchImpl = fakeFetch([]);
    const { byKey, failed } = await fetchPrintingArt([hint('ZZZ', '999')], { fetchImpl });
    expect(byKey.size).toBe(0);
    expect(failed).toBe(1);
  });

  it('degrades when Scryfall answers with an error', async () => {
    const fetchImpl = vi.fn(async () => new Response('nope', { status: 503 })) as unknown as typeof fetch;
    const { byKey, failed } = await fetchPrintingArt([hint('LTR', '123')], { fetchImpl });
    expect(byKey.size).toBe(0);
    expect(failed).toBe(1);
  });

  it('degrades when the request throws', async () => {
    const fetchImpl = vi.fn(async () => {
      throw new Error('network down');
    }) as unknown as typeof fetch;
    const { byKey, failed } = await fetchPrintingArt([hint('LTR', '123')], { fetchImpl });
    expect(byKey.size).toBe(0);
    expect(failed).toBe(1);
  });
});
