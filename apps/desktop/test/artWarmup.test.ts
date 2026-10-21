import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ArtWarmup, bundleByCommander, deckArtUrls, warmDecks } from '../src/game/artWarmup';
import type { DeckBundle } from '../src/game/deck';

type FakeImage = { src: string; fetchPriority?: string; decoding?: string; onload: (() => void) | null; onerror: (() => void) | null };

function fixture(concurrency = 4) {
  const images: FakeImage[] = [];
  const queue = new ArtWarmup(
    () => {
      const image: FakeImage = { src: '', onload: null, onerror: null };
      images.push(image);
      return image as unknown as HTMLImageElement;
    },
    (run) => run(),
    concurrency,
  );
  return { queue, images, srcs: () => images.map((i) => i.src) };
}

const def = (oracleId: string, types: string[], manaCost?: string) => ({ oracleId, name: oracleId, faces: [{ types, manaCost }] }) as never;

const bundle = (name: string, commanders: string[], over: Partial<DeckBundle> = {}): DeckBundle => ({
  name,
  list: { commanders, cards: [{ oracleId: 'bolt', count: 1, printId: 'bolt-p' }, { oracleId: 'bear', count: 2 }, { oracleId: 'moon', count: 1 }] },
  defs: [def('bolt', ['Instant'], '{R}'), def('bear', ['Creature'], '{1}{G}'), def('moon', ['Land'])],
  art: { [commanders[0]!]: 'https://x/cmd.jpg', bolt: 'https://x/bolt.jpg', bear: 'https://x/bear.jpg', moon: 'https://x/moon.jpg', 'token:goblin-1-1': 'https://x/goblin.jpg' },
  artBack: { moon: 'https://x/moon-back.jpg' },
  printArt: { 'bolt-p': 'https://x/bolt-print.jpg' },
  stats: { total: 0, distinct: 0, scripted: 0, unscripted: 0 },
  ...over,
});

describe('art warm-up queue', () => {
  beforeEach(() => vi.useFakeTimers());
  afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllGlobals();
  });

  it('fetches a few at a time, at low network priority, each URL once', () => {
    const { queue, images, srcs } = fixture(2);
    queue.warm(['/a', '/b', '/c', '/a', undefined], 1);
    expect(srcs()).toEqual(['/a', '/b']);
    expect(images[0]!.fetchPriority).toBe('low');
    images[0]!.onload!();
    expect(srcs()).toEqual(['/a', '/b', '/c']);
    queue.warm(['/a', '/b', '/c'], 0);
    expect(images).toHaveLength(3);
    images[1]!.onerror!();
    images[2]!.onload!();
    expect(queue.stats).toMatchObject({ queued: 3, warmed: 2, failed: 1 });
  });

  it('serves the higher priority first, and moves up a URL asked for again sooner', () => {
    const { queue, images, srcs } = fixture(1);
    queue.warm(['/busy'], 0);
    queue.warm(['/opponent-1', '/opponent-2'], 3);
    queue.warm(['/own'], 1);
    queue.warm(['/opponent-2'], 0);
    for (let i = 0; i < 3; i++) images[i]!.onload!();
    expect(srcs()).toEqual(['/busy', '/opponent-2', '/own', '/opponent-1']);
  });

  it('frees the slot of a request that hangs', () => {
    const { queue, srcs } = fixture(1);
    queue.warm(['/hung', '/next'], 1);
    expect(srcs()).toEqual(['/hung']);
    vi.advanceTimersByTime(15_000);
    expect(srcs()).toEqual(['/hung', '/next']);
    expect(queue.stats.failed).toBe(1);
  });

  it('takes the other seats’ decks in turns, after this seat’s own', () => {
    const { queue, images, srcs } = fixture(1);
    const mine = bundle('Mine', ['me'], { art: { me: 'https://x/me', bolt: 'https://x/m-bolt' }, artBack: {}, printArt: {} });
    const left = bundle('Left', ['l'], { art: { l: 'https://x/l', bolt: 'https://x/l-bolt' }, artBack: {}, printArt: {} });
    const right = bundle('Right', ['r'], { art: { r: 'https://x/r', bolt: 'https://x/r-bolt' }, artBack: {}, printArt: {} });
    queue.warm(['/busy'], 0);
    warmDecks(mine, [left, right, undefined], queue);
    expect(queue.stats.queued).toBe(7);
    for (let i = 0; i < images.length; i++) images[i]!.onload!();
    expect(srcs()).toEqual(['/busy', ...['me', 'm-bolt', 'l', 'r', 'l-bolt', 'r-bolt'].map((k) => `https://x/${k}`)]);
  });

  it('skips other seats’ decks on data saver, never this seat’s own', () => {
    vi.stubGlobal('navigator', { connection: { saveData: true } });
    const { queue, srcs } = fixture(10);
    warmDecks(undefined, [bundle('Theirs', ['them'])], queue);
    expect(srcs()).toEqual([]);
    warmDecks(bundle('Mine', ['me']), [bundle('Theirs', ['them'])], queue);
    expect(srcs()).toEqual(deckArtUrls(bundle('Mine', ['me'])));
  });
});

describe('deckArtUrls', () => {
  it('lists the commander, lands, then spells by cost, back faces, then tokens', () => {
    expect(deckArtUrls(bundle('Deck', ['cmd']))).toEqual([
      'https://x/cmd.jpg',
      'https://x/moon.jpg',
      'https://x/bolt-print.jpg',
      'https://x/bear.jpg',
      'https://x/moon-back.jpg',
      'https://x/goblin.jpg',
    ]);
  });
});

describe('bundleByCommander', () => {
  const pool = [bundle('Solo', ['a']), bundle('Partners', ['b', 'c'])];

  it('finds the catalog deck its commanders lead, partners in any order', () => {
    expect(bundleByCommander(['a'], pool)?.name).toBe('Solo');
    expect(bundleByCommander(['c', 'b'], pool)?.name).toBe('Partners');
  });

  it('never matches a pasted list, half a partnership or no commander', () => {
    expect(bundleByCommander(['pasted'], pool)).toBeUndefined();
    expect(bundleByCommander(['b'], pool)).toBeUndefined();
    expect(bundleByCommander([], pool)).toBeUndefined();
  });
});
