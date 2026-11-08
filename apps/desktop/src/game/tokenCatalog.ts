/**
 * Every token the card database knows, for the token window's search: what
 * a deck import missed is still one search away. `pnpm cards:token-catalog`
 * writes `src/tokens/catalog.json` from the same `cardTokens` the decks use,
 * so a Treasure found here has its mana ability and the curated art.
 *
 * The file loads on demand (its own chunk) and once. Loading it also files
 * its art, filling only the gaps: a token another seat made through the search
 * is in no deck this client holds, and the room's `/art` sends deck art only.
 * That is why the table preloads it while idle.
 */
import { tokenOracleId, type TokenSpec } from '@mtg-runner/engine';
import { registerMissingArt } from './artRegistry';

export interface CatalogToken {
  spec: TokenSpec;
  art?: string;
}

let loading: Promise<CatalogToken[]> | null = null;
let loaded: CatalogToken[] | null = null;

export function tokenCatalogNow(): CatalogToken[] | null {
  return loaded;
}

export function loadTokenCatalog(): Promise<CatalogToken[]> {
  loading ??= import('../tokens/catalog.json')
    .then((m) => {
      const tokens = (m.default as { tokens: CatalogToken[] }).tokens;
      const art: Record<string, string> = {};
      for (const t of tokens) if (t.art) art[tokenOracleId(t.spec)] = t.art;
      registerMissingArt(art);
      loaded = tokens;
      return tokens;
    })
    .catch((e: unknown) => {
      // a failed chunk (offline after a deploy) may load on the next try
      loading = null;
      throw e;
    });
  return loading;
}

/** Once, when the browser has nothing better to do. */
let preloadScheduled = false;
export function preloadTokenCatalog(): void {
  if (loading || preloadScheduled) return;
  preloadScheduled = true;
  const run = () => void loadTokenCatalog().catch(() => {});
  if (typeof requestIdleCallback === 'function') requestIdleCallback(run, { timeout: 5_000 });
  else setTimeout(run, 0);
}

const fold = (s: string) => s.normalize('NFD').replace(/\p{Diacritic}/gu, '').toLowerCase().trim();

/** How well one query term fits a token: lower is better, null is no match. */
function termRank(term: string, name: string, words: readonly string[], pt: string | null): number | null {
  if (name === term) return 0;
  if (name.startsWith(term)) return 1;
  if (pt === term) return 2;
  if (words.some((w) => w.startsWith(term))) return 2;
  if (name.includes(term)) return 3;
  return null;
}

/**
 * Tokens whose name, subtypes or P/T match every term of `query`, best first:
 * the name itself, then a name that starts with it, then a word or "2/2" that
 * does, then a name that holds it. Case and accents don't count.
 */
export function searchTokens(tokens: readonly CatalogToken[], query: string, limit = 24): CatalogToken[] {
  const terms = fold(query).split(/\s+/).filter(Boolean);
  if (terms.length === 0) return [];
  const hits: { t: CatalogToken; rank: number }[] = [];
  for (const t of tokens) {
    const name = fold(t.spec.name);
    const words = [...name.split(/[\s,'-]+/), ...t.spec.subtypes.map(fold), ...t.spec.types.map(fold)];
    const pt = t.spec.power !== undefined && t.spec.toughness !== undefined ? `${t.spec.power}/${t.spec.toughness}` : null;
    let rank = 0;
    for (const term of terms) {
      const r = termRank(term, name, words, pt);
      if (r === null) {
        rank = -1;
        break;
      }
      rank += r;
    }
    if (rank >= 0) hits.push({ t, rank });
  }
  hits.sort((a, b) => a.rank - b.rank || a.t.spec.name.localeCompare(b.t.spec.name));
  return hits.slice(0, limit).map((h) => h.t);
}
