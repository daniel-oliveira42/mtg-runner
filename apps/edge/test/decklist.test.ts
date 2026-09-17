import { describe, expect, it } from 'vitest';
import { resolveDecklist } from '../src/decklist';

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
