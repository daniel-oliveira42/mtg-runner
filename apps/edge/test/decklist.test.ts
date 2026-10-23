import { describe, expect, it, vi } from 'vitest';
import { DECKLIST_MAX_CARDS, DECKLIST_MAX_CHARS, resolveDecklist, resolveResponse } from '../src/decklist';

interface FakeRow {
  oracle_id: string;
  name: string;
  definition_json: string;
  art: string | null;
  art_back: string | null;
}

interface FakeTokenRow {
  spec_json: string;
  art: string | null;
}

/**
 * Minimal D1Database double: `card_names` keyed by lowercase name → row, and
 * `card_tokens` keyed by oracle id → rows. `tokens: null` is a D1 synced
 * before `card_tokens` existed: the query throws.
 */
function fakeD1(byNameLower: Record<string, FakeRow>, tokens: Record<string, FakeTokenRow[]> | null = {}, emblems: Record<string, FakeTokenRow[]> | null = {}): D1Database {
  // `.bind()` must return a NEW statement (real D1 statements are immutable) —
  // `resolveDecklist` calls `.bind()` once per name on the same prepared
  // statement, so a shared mutable object here would make every bound
  // statement in the batch see only the last bind.
  type Fake = D1PreparedStatement & { sql: string; boundArgs: () => unknown[] };
  const prepare = (sql: string) => {
    const make = (bound: unknown[]) =>
      ({
        sql,
        bind: (...args: unknown[]) => make(args),
        boundArgs: () => bound,
      }) as unknown as Fake;
    return make([]);
  };
  return {
    prepare,
    batch: async <T = unknown>(stmts: D1PreparedStatement[]) => {
      return stmts.map((s) => {
        const { sql, boundArgs } = s as Fake;
        const [key] = boundArgs();
        if (sql.includes('card_emblems')) {
          if (!emblems) throw new Error('D1_ERROR: no such table: card_emblems');
          return { results: (emblems[String(key)] ?? []) as T[], success: true, meta: {} as never } as D1Result<T>;
        }
        if (sql.includes('card_tokens')) {
          if (!tokens) throw new Error('D1_ERROR: no such table: card_tokens');
          return { results: (tokens[String(key)] ?? []) as T[], success: true, meta: {} as never } as D1Result<T>;
        }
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

  it('takes the card on top of a blank line as the commander of a pasted list', async () => {
    const db = fakeD1({
      'sol ring': row({ oracleId: SOL_RING.oracleId, name: SOL_RING.name, definition: SOL_RING }),
      plains: row({ oracleId: PLAINS.oracleId, name: PLAINS.name, definition: PLAINS }),
      'aragorn, king of gondor': row({ oracleId: COMMANDER.oracleId, name: COMMANDER.name, definition: COMMANDER }),
    });
    const result = await resolveDecklist(db, '1 Aragorn, King of Gondor\n\n1 Sol Ring\n7 Plains');
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.deck.name).toBe('Aragorn, King of Gondor');
    expect(result.deck.list.commanders).toEqual(['aragorn']);
    expect(result.deck.list.cards).toEqual([
      { oracleId: 'sol-ring', count: 1 },
      { oracleId: 'plains', count: 7 },
    ]);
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

  it('refuses a paste that is not a deck before asking D1 anything', async () => {
    const untouched = { prepare: () => { throw new Error('D1 was asked'); }, batch: () => { throw new Error('D1 was asked'); } } as unknown as D1Database;
    // a slipped count, a whole collection, a wall of text
    const counted = `1 Capitã Inventada\n${DECKLIST_MAX_CARDS} Pântano Inventado`;
    const collection = Array.from({ length: DECKLIST_MAX_CARDS + 1 }, (_, i) => `1 Carta Inventada ${i}`).join('\n');
    const wall = `1 Carta Inventada\n// ${'x'.repeat(DECKLIST_MAX_CHARS)}`;
    for (const text of [counted, collection, wall]) {
      expect(await resolveDecklist(untouched, text)).toEqual({ ok: false, error: 'too-large' });
    }
    expect(resolveResponse({ ok: false, error: 'too-large' }).status).toBe(422);
  });

  it('still takes a full list with its commander and a few spare lines', async () => {
    const forest = { oracleId: 'forest', name: 'Bosque Inventado', faces: [{ name: 'Bosque Inventado', types: ['Land'], subtypes: [], supertypes: ['Basic'], typeLine: 'Basic Land' }] };
    const db = fakeD1({ 'bosque inventado': row({ oracleId: forest.oracleId, name: forest.name, definition: forest }) });
    const result = await resolveDecklist(db, `${DECKLIST_MAX_CARDS} Bosque Inventado`);
    expect(result.ok).toBe(true);
  });
});

const SPROUT = { name: 'Sprout', colors: ['G'], types: ['Creature'], subtypes: ['Sprout'], power: 1, toughness: 1, keywords: [] };
const COIN = { name: 'Coin', colors: [], types: ['Artifact'], subtypes: ['Coin'], keywords: [] };

const MYSTIC = {
  oracleId: 'mystic',
  name: 'Sproutcaller Mystic',
  faces: [{ name: 'Sproutcaller Mystic', types: ['Creature'], subtypes: [], supertypes: [], typeLine: 'Creature' }],
};

describe('resolveDecklist, tokens the cards make', () => {
  const cards = {
    'sproutcaller mystic': row({ oracleId: MYSTIC.oracleId, name: MYSTIC.name, definition: MYSTIC }),
    'sol ring': row({ oracleId: SOL_RING.oracleId, name: SOL_RING.name, definition: SOL_RING }),
  };

  it('resolves related emblems with text and art alongside tokens, and tolerates an old D1', async () => {
    const emblem = { name: 'Keeper Emblem', text: 'Remember the chosen creature.', artId: 'emblem:keeper:0' };
    const result = await resolveDecklist(fakeD1(cards, {}, { mystic: [{ spec_json: JSON.stringify(emblem), art: 'https://cdn/keeper.jpg' }] }), '1 Sproutcaller Mystic');
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.deck.emblems).toEqual([emblem]);
    expect(result.deck.art[emblem.artId]).toBe('https://cdn/keeper.jpg');
    expect(result.deck.tokens).toBeUndefined();
    const old = await resolveDecklist(fakeD1(cards, {}, null), '1 Sproutcaller Mystic');
    expect(old.ok && old.deck.emblems).toBeUndefined();
  });

  it('gives every card with a token relation its token, with art under the token id', async () => {
    const db = fakeD1(cards, {
      mystic: [
        { spec_json: JSON.stringify(SPROUT), art: 'https://cdn/sprout.jpg' },
        { spec_json: JSON.stringify(COIN), art: null },
      ],
      'sol-ring': [{ spec_json: JSON.stringify(SPROUT), art: null }],
    });
    const result = await resolveDecklist(db, '1 Sproutcaller Mystic\n1 Sol Ring');
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.deck.tokens).toEqual([SPROUT, COIN]);
    expect(result.deck.art['token:sprout-1-1:creature-sprout-g']).toBe('https://cdn/sprout.jpg');
    expect(result.deck.art['token:sprout-1-1']).toBe('https://cdn/sprout.jpg');
  });

  it('resolves the deck without tokens on a D1 that has no card_tokens yet', async () => {
    const result = await resolveDecklist(fakeD1(cards, null), '1 Sproutcaller Mystic');
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.deck.tokens).toBeUndefined();
    expect(result.deck.list.cards).toEqual([{ oracleId: 'mystic', count: 1 }]);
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
