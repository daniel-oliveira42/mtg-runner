import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  displayVersion,
  fetchChangelog,
  markSeen,
  seenVersion,
  unseenEntries,
  type ChangelogEntry,
} from '../src/game/changelog';

function memoryStorage(): Storage {
  const data = new Map<string, string>();
  return {
    getItem: (k) => data.get(k) ?? null,
    setItem: (k, v) => void data.set(k, v),
    removeItem: (k) => void data.delete(k),
    clear: () => data.clear(),
    key: (i) => Array.from(data.keys())[i] ?? null,
    get length() {
      return data.size;
    },
  } as Storage;
}

const entries: ChangelogEntry[] = [
  { version: '0.3.0+ccc', date: '2026-09-15T00:00:00.000Z', highlights: ['C'], fixes: [], compareUrl: null },
  { version: '0.2.0+bbb', date: '2026-09-08T00:00:00.000Z', highlights: ['B'], fixes: [], compareUrl: null },
  { version: '0.1.0+aaa', date: '2026-09-01T00:00:00.000Z', highlights: ['A'], fixes: [], compareUrl: null },
];

afterEach(() => vi.unstubAllGlobals());

describe('unseenEntries', () => {
  it('returns nothing for an empty changelog', () => {
    expect(unseenEntries([], null)).toEqual([]);
  });

  it('gives a never-seen browser only the latest entry', () => {
    expect(unseenEntries(entries, null)).toEqual([entries[0]]);
  });

  it('returns everything newer than the last seen version', () => {
    expect(unseenEntries(entries, '0.1.0+aaa')).toEqual([entries[0], entries[1]]);
  });

  it('returns nothing once the newest version has been seen', () => {
    expect(unseenEntries(entries, '0.3.0+ccc')).toEqual([]);
  });

  it('falls back to a capped tail when the seen version aged out of the list', () => {
    expect(unseenEntries(entries, 'ancient+000')).toEqual(entries);
  });
});

describe('displayVersion', () => {
  it('strips the sha suffix for display', () => {
    expect(displayVersion('0.0.1+de43643')).toBe('v0.0.1');
  });

  it('still works when there is no suffix', () => {
    expect(displayVersion('1.0.0')).toBe('v1.0.0');
  });
});

describe('seenVersion / markSeen', () => {
  it('round-trips through localStorage', () => {
    vi.stubGlobal('localStorage', memoryStorage());
    expect(seenVersion()).toBeNull();
    markSeen('0.3.0+ccc');
    expect(seenVersion()).toBe('0.3.0+ccc');
  });

  it('degrades to null/no-op when storage throws', () => {
    vi.stubGlobal('localStorage', {
      getItem: () => {
        throw new Error('blocked');
      },
      setItem: () => {
        throw new Error('blocked');
      },
    });
    expect(seenVersion()).toBeNull();
    expect(() => markSeen('0.3.0+ccc')).not.toThrow();
  });
});

describe('fetchChangelog', () => {
  it('returns the parsed array on success', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => new Response(JSON.stringify(entries), { status: 200 })),
    );
    expect(await fetchChangelog()).toEqual(entries);
  });

  it('normalizes a legacy `notes` entry so the landing does not crash', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(
        async () =>
          new Response(
            JSON.stringify([{ version: '0.0.1+old', date: '2026-09-16T00:00:00.000Z', notes: ['refactor: foo'], compareUrl: null }]),
            { status: 200 },
          ),
      ),
    );
    expect(await fetchChangelog()).toEqual([
      { version: '0.0.1+old', date: '2026-09-16T00:00:00.000Z', highlights: ['Refactor: foo'], fixes: [], compareUrl: null },
    ]);
  });

  it('normalizes current notes to sentence case', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(
        async () =>
          new Response(
            JSON.stringify([
              {
                version: '0.0.2+new',
                date: '2026-09-18T00:00:00.000Z',
                highlights: ['nova opção'],
                fixes: ['corrige o combate'],
                compareUrl: null,
              },
            ]),
            { status: 200 },
          ),
      ),
    );
    expect(await fetchChangelog()).toEqual([
      {
        version: '0.0.2+new',
        date: '2026-09-18T00:00:00.000Z',
        highlights: ['Nova opção'],
        fixes: ['Corrige o combate'],
        compareUrl: null,
      },
    ]);
  });

  it('returns an empty list on a non-OK response, bad JSON, or a network error', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => new Response('nope', { status: 404 })),
    );
    expect(await fetchChangelog()).toEqual([]);

    vi.stubGlobal(
      'fetch',
      vi.fn(async () => new Response('not json', { status: 200 })),
    );
    expect(await fetchChangelog()).toEqual([]);

    vi.stubGlobal(
      'fetch',
      vi.fn(async () => {
        throw new Error('offline');
      }),
    );
    expect(await fetchChangelog()).toEqual([]);
  });
});
