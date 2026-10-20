import { tr } from '../i18n';
/**
 * The one way into a goldfish, whichever door the player used: a catalog
 * deck from the solo gallery or a workshop deck from the Oficina. Both end in
 * the same `TableSource` and carry where to return when the player leaves, so
 * the game itself never knows which door it came through.
 *
 * A catalog deck ships in the build and starts offline. A workshop deck needs
 * its card definitions from the edge (`resolveDeckOnEdge`), so it can fail;
 * the failure comes back as a value for the door to show.
 */
import type { DeckBundle } from './deck';
import { toDecklistText, type BuildDeck } from './deckBuild';
import { resolveDeckOnEdge, type DeckResolveResult } from './deckResolve';
import type { TableSource } from './useTable';

export type GoldfishDeck = { kind: 'catalog'; index: number } | { kind: 'workshop'; deck: BuildDeck };

/** Where the lobby opens when the player leaves the table. */
export type LobbyReturn = { screen: 'solo' } | { screen: 'workshop'; deck: BuildDeck };

export type GoldfishStart =
  | { ok: true; source: TableSource; returnTo: LobbyReturn }
  | { ok: false; error: string; missing?: string[] };

export async function prepareGoldfish(
  deck: GoldfishDeck,
  seed?: number,
  resolve: (decklistText: string) => Promise<DeckResolveResult> = resolveDeckOnEdge,
): Promise<GoldfishStart> {
  if (deck.kind === 'catalog') {
    return { ok: true, source: goldfishSource(deck.index, seed), returnTo: { screen: 'solo' } };
  }
  if (deck.deck.commanders.length === 0) return { ok: false, error: tr("Escolha um comandante para salvar ou jogar Goldfish.") };
  const res = await resolve(toDecklistText(deck.deck));
  if (!res.ok) return { ok: false, error: res.error, ...(res.missing ? { missing: res.missing } : {}) };
  const bundle: DeckBundle = { ...res.deck, name: deck.deck.name };
  return { ok: true, source: goldfishSource(bundle, seed), returnTo: { screen: 'workshop', deck: deck.deck } };
}

function goldfishSource(deck: number | DeckBundle, seed: number | undefined): TableSource {
  return {
    mode: 'solo',
    goldfish: true,
    ...(typeof deck === 'number' ? { yourDeckIndex: deck } : { yourDeckIndex: -1, customDeck: deck }),
    ...(seed === undefined ? {} : { seed }),
  };
}
