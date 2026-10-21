/**
 * Download card art before the card reaches the table.
 *
 * Scryfall serves every image with a year-long `max-age` on a stable URL, so a
 * picture the browser fetched once paints at once. What used to show the
 * placeholder was the first time: the request only started when the card was
 * already on screen. This queue fetches the bytes ahead — the seat's own deck
 * first, then the commanders' crops, then the catalog decks the other seats
 * play — at low network priority, a few at a time, without holding the
 * decoded bitmap (`preparedArt` decodes the few cards about to be revealed).
 *
 * Hidden information stays hidden (D6): an opponent's pasted list is never
 * fetched ahead. A catalog deck is found by its commander, which is public,
 * and its bundle already ships with the client.
 */
import { visibleObjects, type ObjectView, type OracleId, type PlayerView, type Seat } from '@mtg-runner/engine';
import { artOf } from './artRegistry';
import { resolveArtSrc, type DeckBundle } from './deck';
import { artCrop, manaValue } from './deckGallery';
import { BUNDLES } from './setup';

/** 0: needed now · 1: this seat's deck · 2: commander crops · 3: other seats' catalog decks */
export type WarmPriority = 0 | 1 | 2 | 3;

const PRIORITIES = 4;
const CONCURRENCY = 4;
const TIMEOUT_MS = 15_000;

export interface ArtWarmupStats {
  queued: number;
  warmed: number;
  failed: number;
  /** a table card that mounted before its picture had arrived (dev measurement) */
  late: number;
}

type Schedule = (run: () => void) => void;

const idle: Schedule = (run) => {
  if (typeof requestIdleCallback === 'function') requestIdleCallback(() => run(), { timeout: 500 });
  else setTimeout(run, 0);
};

export class ArtWarmup {
  readonly stats: ArtWarmupStats = { queued: 0, warmed: 0, failed: 0, late: 0 };
  private seen = new Set<string>();
  private buckets: string[][] = Array.from({ length: PRIORITIES }, () => []);
  private active = 0;
  private scheduled = false;

  constructor(
    private createImage: () => HTMLImageElement = () => new Image(),
    private schedule: Schedule = idle,
    private concurrency = CONCURRENCY,
  ) {}

  /** Queue URLs once each; a URL already queued at a lower priority moves up. */
  warm(urls: Iterable<string | undefined>, priority: WarmPriority): void {
    let added = false;
    for (const url of urls) {
      if (!url) continue;
      if (this.seen.has(url)) {
        this.promote(url, priority);
        continue;
      }
      this.seen.add(url);
      this.buckets[priority]!.push(url);
      this.stats.queued++;
      added = true;
    }
    if (added) this.kick();
  }

  private promote(url: string, priority: WarmPriority): void {
    for (let p = priority + 1; p < PRIORITIES; p++) {
      const i = this.buckets[p]!.indexOf(url);
      if (i < 0) continue;
      this.buckets[p]!.splice(i, 1);
      this.buckets[priority]!.push(url);
      this.kick();
      return;
    }
  }

  private kick(): void {
    if (this.scheduled) return;
    this.scheduled = true;
    this.schedule(() => {
      this.scheduled = false;
      this.pump();
    });
  }

  private next(): string | undefined {
    for (const bucket of this.buckets) if (bucket.length) return bucket.shift();
    return undefined;
  }

  private pump(): void {
    while (this.active < this.concurrency) {
      const url = this.next();
      if (!url) return;
      this.active++;
      this.load(url);
    }
  }

  private load(url: string): void {
    const image = this.createImage();
    let finished = false;
    const finish = (ok: boolean) => {
      if (finished) return;
      finished = true;
      clearTimeout(timeout);
      // drop the element: the bytes stay in the HTTP cache, the bitmap is not pinned
      image.onload = image.onerror = null;
      if (ok) this.stats.warmed++;
      else this.stats.failed++;
      this.active--;
      this.pump();
    };
    const timeout = setTimeout(() => finish(false), TIMEOUT_MS);
    // behind whatever the table is painting right now
    (image as { fetchPriority?: string }).fetchPriority = 'low';
    image.decoding = 'async';
    image.onload = () => finish(true);
    image.onerror = () => finish(false);
    image.src = url;
  }
}

export const artWarmup = new ArtWarmup();

if (import.meta.env.DEV && typeof window !== 'undefined') (window as { __artStats?: ArtWarmupStats }).__artStats = artWarmup.stats;

/** Dev measurement: a table card whose `<img>` mounted before its bytes were there. */
export function noteArtMount(image: HTMLImageElement | null): void {
  if (import.meta.env.DEV && image && !image.complete) artWarmup.stats.late++;
}

/** Data saver or a 2G link: only this seat's own deck is worth the bytes. */
export function saveData(): boolean {
  const connection = (globalThis.navigator as { connection?: { saveData?: boolean; effectiveType?: string } } | undefined)?.connection;
  return !!connection?.saveData || connection?.effectiveType === '2g' || connection?.effectiveType === 'slow-2g';
}

const deckUrls = new WeakMap<DeckBundle, string[]>();

/**
 * Every picture a deck can put on the table, in the order a game needs them:
 * commanders, then lands and cheap spells before expensive ones (more copies
 * first on a tie), back faces, then the tokens and emblems filed under `art`.
 * Each card as `artOf` would pick it: the named printing over the oracle's.
 */
export function deckArtUrls(bundle: DeckBundle): string[] {
  const cached = deckUrls.get(bundle);
  if (cached) return cached;
  const defs = new Map(bundle.defs.map((d) => [d.oracleId, d]));
  const early = (oracleId: OracleId) => {
    const face = defs.get(oracleId)?.faces[0];
    return face?.types.includes('Land') ? 0 : 1 + manaValue(face?.manaCost);
  };
  const cards = [...bundle.list.cards].sort((a, b) => early(a.oracleId) - early(b.oracleId) || b.count - a.count);
  const urls = new Set<string | undefined>();
  const played = new Set<OracleId>();
  for (const id of bundle.list.commanders ?? []) {
    played.add(id);
    urls.add(bundle.art[id]);
  }
  for (const card of cards) {
    played.add(card.oracleId);
    const printed = card.printId ? bundle.printArt?.[card.printId] : undefined;
    urls.add(printed ?? bundle.art[card.oracleId]);
  }
  for (const id of bundle.list.commanders ?? []) urls.add(bundle.artBack?.[id]);
  for (const card of cards) {
    const printedBack = card.printId ? bundle.printArtBack?.[card.printId] : undefined;
    urls.add(printedBack ?? bundle.artBack?.[card.oracleId]);
  }
  for (const [id, url] of Object.entries(bundle.art)) if (!played.has(id)) urls.add(url);
  const resolved = [...urls].map(resolveArtSrc).filter((u): u is string => !!u);
  const unique = [...new Set(resolved)];
  deckUrls.set(bundle, unique);
  return unique;
}

/** The catalog deck these commanders lead, if any — a pasted list never matches. */
export function bundleByCommander(commanders: readonly OracleId[], pool: readonly DeckBundle[] = BUNDLES): DeckBundle | undefined {
  if (!commanders.length) return undefined;
  const wanted = [...commanders].sort().join('|');
  return pool.find((b) => [...(b.list.commanders ?? [])].sort().join('|') === wanted);
}

/** One card from each list in turn, so every deck's early cards come before anyone's late ones. */
function interleave(lists: readonly string[][]): string[] {
  const out: string[] = [];
  for (let i = 0; lists.some((l) => i < l.length); i++) for (const l of lists) if (i < l.length) out.push(l[i]!);
  return out;
}

/**
 * Queue the decks at the table: this seat's own at priority 1, the others'
 * at 3, taken in turns (skipped on data saver).
 */
export function warmDecks(own: DeckBundle | undefined, others: readonly (DeckBundle | undefined)[], queue = artWarmup): void {
  if (own) queue.warm(deckArtUrls(own), 1);
  if (saveData()) return;
  const lists = others.filter((b): b is DeckBundle => !!b && b !== own).map(deckArtUrls);
  if (lists.length) queue.warm(interleave(lists), 3);
}

/** The deck gallery: a commander is the first card a new game paints, whichever deck is picked. */
export function warmCommanders(bundles: readonly DeckBundle[], queue = artWarmup): void {
  queue.warm(bundles.flatMap((b) => (b.list.commanders ?? []).map((id) => resolveArtSrc(b.art[id]))), 2);
}

/** The commanders each seat shows: they are public wherever they are. */
function commandersBySeat(view: PlayerView): Map<Seat, ObjectView[]> {
  const bySeat = new Map<Seat, ObjectView[]>();
  const objects = visibleObjects(view);
  view.players.forEach((player, seat) => {
    const shown = objects.filter((o) => player.commanders.includes(o.cardId));
    if (shown.length) bySeat.set(seat as Seat, shown);
  });
  return bySeat;
}

/**
 * Called with every view the host sends; cheap to repeat (the queue dedupes).
 * `own` is this seat's bundle when the client already holds it (solo); online,
 * the seat's commander finds a catalog deck and the room's `/art` answer
 * brings a pasted one (`remoteArt.ts`).
 */
export function warmTableArt(view: PlayerView | null | undefined, seat: Seat, own?: DeckBundle, queue = artWarmup): void {
  if (!view) return;
  const faces: string[] = [];
  const others: (DeckBundle | undefined)[] = [];
  for (const [s, shown] of commandersBySeat(view)) {
    for (const o of shown) {
      const face = artOf(o.oracleId, 0, o.printId);
      if (face) faces.push(face);
    }
    const bundle = bundleByCommander([...new Set(shown.map((o) => o.oracleId))]);
    if (s === seat) own ??= bundle;
    else others.push(bundle);
  }
  queue.warm(faces, 0);
  warmDecks(own, others, queue);
  queue.warm(faces.map(artCrop), 2);
}
