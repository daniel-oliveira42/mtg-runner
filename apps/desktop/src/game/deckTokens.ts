/**
 * The tokens your deck makes, for the token window's "Do seu deck" row
 * (polimento 1.4b). They come from `DeckBundle.tokens` (Scryfall's related
 * tokens plus what the scripts create): in solo, from the bundle you play; in
 * an online room, from `GET /rooms/:id/art`, which sends a seat its own deck's
 * tokens — the client may not hold the bundle of a pasted decklist.
 */
import { useMemo, useSyncExternalStore } from 'react';
import { BEAR_TOKEN, COMMON_COUNTER_KINDS, deckCounterKinds, tokenOracleId, type EmblemSpec, type TokenSpec } from '@mtg-runner/engine';
import { BUNDLES, hasRealDecks } from './setup';
import type { TableSource } from './useTable';

const remote = new Map<string, TokenSpec[]>();
const remoteEmblems = new Map<string, EmblemSpec[]>();
const remoteCounters = new Map<string, string[]>();
const listeners = new Set<() => void>();
let version = 0;

/** What the room said the seat behind `url` makes; a new list repaints the window. */
export function setRemoteDeckTokens(url: string, tokens: readonly TokenSpec[]): void {
  const next = dedupe(tokens);
  if (JSON.stringify(remote.get(url) ?? null) === JSON.stringify(next)) return;
  remote.set(url, next);
  version++;
  for (const l of listeners) l();
}

function subscribe(listener: () => void): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

function dedupe(tokens: readonly TokenSpec[]): TokenSpec[] {
  const seen = new Set<string>();
  return tokens.filter((t) => {
    const id = tokenOracleId(t);
    if (seen.has(id)) return false;
    seen.add(id);
    return true;
  });
}

/** The training table's deck makes the Bear the tutorial asks for. */
const TRAINING_TOKENS: TokenSpec[] = [BEAR_TOKEN];

export function deckTokensFor(source: TableSource | null): TokenSpec[] {
  if (!source) return [];
  if (source.mode === 'network') return remote.get(source.url) ?? [];
  if (source.training) return TRAINING_TOKENS;
  if (source.customDeck) return dedupe(source.customDeck.tokens ?? []);
  return hasRealDecks ? dedupe(BUNDLES[source.yourDeckIndex]?.tokens ?? []) : [];
}

export function useDeckTokens(source: TableSource | null): TokenSpec[] {
  useSyncExternalStore(subscribe, () => version);
  return deckTokensFor(source);
}

export function setRemoteDeckEmblems(url: string, emblems: readonly EmblemSpec[]): void {
  if (JSON.stringify(remoteEmblems.get(url) ?? null) === JSON.stringify(emblems)) return;
  remoteEmblems.set(url, [...emblems]);
  version++;
  for (const l of listeners) l();
}

export function deckEmblemsFor(source: TableSource | null): EmblemSpec[] {
  if (!source || (source.mode === 'solo' && source.training)) return [];
  if (source.mode === 'network') return remoteEmblems.get(source.url) ?? [];
  if (source.customDeck) return source.customDeck.emblems ?? [];
  return hasRealDecks ? BUNDLES[source.yourDeckIndex]?.emblems ?? [] : [];
}

export function useDeckEmblems(source: TableSource | null): EmblemSpec[] {
  useSyncExternalStore(subscribe, () => version);
  return deckEmblemsFor(source);
}

/** What the room said the seat behind `url` names in its oracle text (`GET /rooms/:id/art`, `counters`). */
export function setRemoteDeckCounters(url: string, counters: readonly string[]): void {
  const next = counters.filter((c): c is string => typeof c === 'string');
  if (JSON.stringify(remoteCounters.get(url) ?? null) === JSON.stringify(next)) return;
  remoteCounters.set(url, next);
  version++;
  for (const l of listeners) l();
}

/**
 * "Outro marcador…" suggestions (polimento 2.2): the common kinds first, then
 * the ones your deck's oracle text names. A deck without data still gets the
 * common ones; the free text field is always there.
 */
export function deckCountersFor(source: TableSource | null): string[] {
  let deck: string[] = [];
  if (source?.mode === 'network') deck = remoteCounters.get(source.url) ?? [];
  else if (source && !source.training) {
    const bundle = source.customDeck ?? (hasRealDecks ? BUNDLES[source.yourDeckIndex] : undefined);
    deck = bundle ? deckCounterKinds(bundle.defs) : [];
  }
  return [...new Set([...COMMON_COUNTER_KINDS, ...deck])];
}

export function useDeckCounters(source: TableSource | null): string[] {
  const v = useSyncExternalStore(subscribe, () => version);
  // the bundle's oracle text is read once per source, not on every render
  return useMemo(() => deckCountersFor(source), [source, v]);
}
