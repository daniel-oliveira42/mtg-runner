import { describe, expect, it, vi } from 'vitest';
import { resolveDecklist, resolveResponse } from '../src/decklist';

interface FakeRow {
  oracle_id: string;
  name: string;
  definition_json: string;
  art: string | null;
  art_back: string | null;
}

/** Minimal D1Database double: `card_names` keyed by lowercase name → row. */
function fakeD1(byNameLower: Record<string, FakeRow>): D1Database {
  // `.bind()` must return a NEW statement (real D1 statements are immutable) —
  // `resolveDecklist` calls `.bind()` once per name on the same prepared
  // statement, so a shared mutable object here would make every bound
  // statement in the batch see only the last bind.
  const prepare = (_sql: string) => {
    const make = (bound: unknown[]) =>
      ({
        bind: (...args: unknown[]) => make(args),
        boundArgs: () => bound,
      }) as unknown as D1PreparedStatement & { boundArgs: () => unknown[] };
    return make([]);
  };
  return {
    prepare,
    batch: async <T = unknown>(stmts: D1PreparedStatement[]) => {
      return stmts.map((s) => {
        const [key] = (s as unknown as { boundArgs: () => unknown[] }).boundArgs();
        const row = byNameLower[String(key)];
        return { results: (row ? [row] : []) as T[], success: true, meta: {} as never } as D1Result<T>;
      });
    },
  } as unknown as D1Database;
}

function row(overrides: Partial<FakeRow> & { name: string; oracleId: string; definition: unknown }): FakeRow {
  return {
    oracle_id: overrides.oracleId,
    name: overrides.name,
    definition_json: JSON.stringify(overrides.definition),
    art: overrides.art ?? null,
    art_back: overrides.art_back ?? null,
  };
}

const SOL_RING = {
  oracleId: 'sol-ring',
  name: 'Sol Ring',
  faces: [{ name: 'Sol Ring', types: ['Artifact'], subtypes: [], supertypes: [], typeLine: 'Artifact' }],
};

const PLAINS = {
  oracleId: 'plains',
  name: 'Plains',
  faces: [{ name: 'Plains', types: ['Land'], subtypes: ['Plains'], supertypes: ['Basic'], typeLine: 'Basic Land — Plains' }],
};

const COMMANDER = {
  oracleId: 'aragorn',
  name: 'Aragorn, King of Gondor',
  faces: [{ name: 'Aragorn, King of Gondor', types: ['Legendary', 'Creature'], subtypes: [], supertypes: ['Legendary'], typeLine: 'Legendary Creature' }],
};

describe('resolveDecklist', () => {
  it('reports unconfigured when the D1 binding is missing', async () => {
    expect(await resolveDecklist(undefined, '1 Sol Ring')).toEqual({ ok: false, error: 'unconfigured' });
  });

  it('reports empty for blank text', async () => {
    const db = fakeD1({});
    expect(await resolveDecklist(db, '   \n\n')).toEqual({ ok: false, error: 'empty' });
  });

  it('resolves a commander + deck decklist into a bundle', async () => {
    const db = fakeD1({
      'sol ring': row({ oracleId: SOL_RING.oracleId, name: SOL_RING.name, definition: SOL_RING, art: 'https://cdn/sol-ring.jpg' }),
      plains: row({ oracleId: PLAINS.oracleId, name: PLAINS.name, definition: PLAINS }),
      'aragorn, king of gondor': row({ oracleId: COMMANDER.oracleId, name: COMMANDER.name, definition: COMMANDER }),
    });
    const text = '// commander\n1 Aragorn, King of Gondor\n// deck\n1 Sol Ring\n7 Plains';
    const result = await resolveDecklist(db, text);
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.deck.name).toBe('Aragorn, King of Gondor');
    expect(result.deck.list.commanders).toEqual(['aragorn']);
    expect(result.deck.list.cards).toEqual([
      { oracleId: 'sol-ring', count: 1 },
      { oracleId: 'plains', count: 7 },
    ]);
    expect(result.deck.art['sol-ring']).toBe('https://cdn/sol-ring.jpg');
    expect(result.deck.stats.distinct).toBe(3);
  });

  it('never calls Scryfall for a list that names no printing', async () => {
    const db = fakeD1({ 'sol ring': row({ oracleId: SOL_RING.oracleId, name: SOL_RING.name, definition: SOL_RING }) });
    const fetchImpl = vi.fn();
    await resolveDecklist(db, '1 Sol Ring', { fetchImpl: fetchImpl as unknown as typeof fetch });
    expect(fetchImpl).not.toHaveBeenCalled();
  });

  it('lists every unresolved card name without touching the database further', async () => {
    const db = fakeD1({
      'sol ring': row({ oracleId: SOL_RING.oracleId, name: SOL_RING.name, definition: SOL_RING }),
    });
    const result = await resolveDecklist(db, '1 Sol Ring\n1 Totally Fake Card\n1 Another Fake One');
    expect(result).toEqual({
      ok: false,
      error: 'missing',
      missing: ['Totally Fake Card', 'Another Fake One'],
    });
  });
});

/** Scryfall double: answers `/cards/collection` with the cards it was given. */
function fakeScryfall(cards: Record<string, unknown>[]) {
  return vi.fn(async (_url: string, init?: RequestInit) => {
    const body = JSON.parse(String(init?.body)) as { identifiers: Record<string, string>[] };
    const data = body.identifiers
      .map((id) => cards.find((c) => c['set'] === id['set'] && c['collector_number'] === id['collector_number']))
      .filter(Boolean);
    return new Response(JSON.stringify({ data }), { status: 200 });
  });
}

const SOL_RING_LTR = {
  id: 'print-sol-ltr',
  oracle_id: 'sol-ring',
  name: 'Sol Ring',
  set: 'ltr',
  collector_number: '123',
  image_uris: { normal: 'https://cdn/sol-ltr.jpg' },
};

describe('resolveDecklist, printing chosen by the list (ADR-055)', () => {
  const db = () =>
    fakeD1({
      'sol ring': row({ oracleId: SOL_RING.oracleId, name: SOL_RING.name, definition: SOL_RING, art: 'https://cdn/sol-default.jpg' }),
      'aragorn, king of gondor': row({ oracleId: COMMANDER.oracleId, name: COMMANDER.name, definition: COMMANDER, art: 'https://cdn/aragorn-default.jpg' }),
    });

  it('dresses the card in the named printing and remembers its print id', async () => {
    const fetchImpl = fakeScryfall([SOL_RING_LTR]);
    const result = await resolveDecklist(db(), '1 Sol Ring (LTR) 123', { fetchImpl: fetchImpl as unknown as typeof fetch });
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.deck.list.cards).toEqual([{ oracleId: 'sol-ring', count: 1, printId: 'print-sol-ltr' }]);
    expect(result.deck.art['sol-ring']).toBe('https://cdn/sol-ltr.jpg');
    expect(result.deck.printArt).toEqual({ 'print-sol-ltr': 'https://cdn/sol-ltr.jpg' });
  });

  it('gives a commander its printing through the oracle-keyed art', async () => {
    const fetchImpl = fakeScryfall([
      { id: 'print-aragorn', oracle_id: 'aragorn', name: 'Aragorn, King of Gondor', set: 'ltr', collector_number: '192', image_uris: { normal: 'https://cdn/aragorn-ltr.jpg' } },
    ]);
    const text = '// commander\n1 Aragorn, King of Gondor (LTR) 192';
    const result = await resolveDecklist(db(), text, { fetchImpl: fetchImpl as unknown as typeof fetch });
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.deck.list.commanders).toEqual(['aragorn']);
    expect(result.deck.art['aragorn']).toBe('https://cdn/aragorn-ltr.jpg');
  });

  it('ignores a printing that belongs to another card', async () => {
    const fetchImpl = fakeScryfall([{ ...SOL_RING_LTR, oracle_id: 'something-else' }]);
    const result = await resolveDecklist(db(), '1 Sol Ring (LTR) 123', { fetchImpl: fetchImpl as unknown as typeof fetch });
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.deck.art['sol-ring']).toBe('https://cdn/sol-default.jpg');
    expect(result.deck.list.cards).toEqual([{ oracleId: 'sol-ring', count: 1 }]);
    expect(result.deck.printArt).toBeUndefined();
  });

  it('keeps the paste working when Scryfall is down', async () => {
    const fetchImpl = vi.fn(async () => {
      throw new Error('scryfall down');
    });
    const result = await resolveDecklist(db(), '1 Sol Ring (LTR) 123', { fetchImpl: fetchImpl as unknown as typeof fetch });
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.deck.art['sol-ring']).toBe('https://cdn/sol-default.jpg');
  });

  it('bounds how many printings one paste may look up', async () => {
    const names: Record<string, ReturnType<typeof row>> = {};
    const lines: string[] = [];
    for (let i = 0; i < 300; i++) {
      names[`card ${i}`] = row({ oracleId: `oracle-${i}`, name: `Card ${i}`, definition: { ...SOL_RING, oracleId: `oracle-${i}` } });
      lines.push(`1 Card ${i} (LTR) ${i}`);
    }
    const fetchImpl = fakeScryfall([]);
    await resolveDecklist(fakeD1(names), lines.join('\n'), { fetchImpl: fetchImpl as unknown as typeof fetch });
    expect(fetchImpl.mock.calls.length).toBeLessThanOrEqual(2);
  });
});

describe('resolveResponse (POST /decks/resolve)', () => {
  it('answers a resolved deck with 200 and the bundle', async () => {
    const db = fakeD1({ 'sol ring': row({ oracleId: SOL_RING.oracleId, name: SOL_RING.name, definition: SOL_RING }) });
    const res = resolveResponse(await resolveDecklist(db, '1 Sol Ring'));
    expect(res.status).toBe(200);
    expect((res.body as { deck: { list: unknown } }).deck.list).toEqual({ cards: [{ oracleId: 'sol-ring', count: 1 }] });
  });

  it('answers unknown names and empty lists with 422, a missing D1 with 501', async () => {
    const db = fakeD1({});
    expect(resolveResponse(await resolveDecklist(db, '1 Nope'))).toEqual({ status: 422, body: { ok: false, error: 'missing', missing: ['Nope'] } });
    expect(resolveResponse(await resolveDecklist(db, '')).status).toBe(422);
    expect(resolveResponse(await resolveDecklist(undefined, '1 Sol Ring'))).toEqual({ status: 501, body: { error: 'unconfigured' } });
  });
});
