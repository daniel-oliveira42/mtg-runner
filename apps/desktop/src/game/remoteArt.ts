/**
 * Art of the decklists other seats pasted into an online room (ADR-055).
 *
 * The client ships the seven committed bundles, so the only art it cannot know
 * is a pasted list's — the room hands that over on `GET /rooms/:id/art`, using
 * the seat token this client already joined with. The room sends only the art
 * this seat may see: its own deck, and the other cards already in view — so
 * the client asks again whenever a card shows up without a picture. Best
 * effort by design: a failure leaves the table exactly as it plays today, with
 * the card's text box instead of its picture. The same answer carries the
 * tokens this seat's deck makes, for the token window (deckTokens.ts).
 */
import { useEffect, useRef } from 'react';
import { visibleObjects, type EmblemSpec, type PlayerView, type TokenSpec } from '@mtg-runner/engine';
import { edgeHttpBase } from './edgeBase';
import { artOf, registerArt, type ArtPatch } from './artRegistry';
import { artWarmup } from './artWarmup';
import { resolveArtSrc } from './deck';
import { setRemoteDeckCounters, setRemoteDeckEmblems, setRemoteDeckTokens } from './deckTokens';
import type { TableSource } from './useTable';

/** `wss://…/rooms/<id>?seat=0&token=…` → the same room's HTTP art endpoint. */
export function artUrlFor(source: TableSource | null): string | null {
  if (!source || source.mode !== 'network') return null;
  const base = edgeHttpBase();
  if (!base) return null;
  let url: URL;
  try {
    url = new URL(source.url.replace(/^ws/i, 'http'));
  } catch {
    return null;
  }
  const roomId = /\/rooms\/([^/?]+)/.exec(url.pathname)?.[1];
  const token = url.searchParams.get('token');
  // A LAN host (`pnpm host`) has no rooms and no tokens — nothing to fetch.
  if (!roomId || !token) return null;
  return `${base}/rooms/${roomId}/art?seat=${source.seat}&token=${encodeURIComponent(token)}`;
}

export async function loadRemoteArt(source: TableSource | null, signal?: AbortSignal): Promise<void> {
  const url = artUrlFor(source);
  if (!url) return;
  try {
    const res = await fetch(url, { ...(signal ? { signal } : {}), credentials: 'include' });
    if (!res.ok) return;
    const body = (await res.json()) as ArtPatch & { tokens?: TokenSpec[]; emblems?: EmblemSpec[]; counters?: string[] };
    registerArt(body);
    // this seat's own pasted deck and the cards just shown: fetch the pictures now, not when they paint
    artWarmup.warm(patchUrls(body), 1);
    if (source?.mode === 'network' && Array.isArray(body.tokens)) setRemoteDeckTokens(source.url, body.tokens);
    if (source?.mode === 'network' && Array.isArray(body.emblems)) setRemoteDeckEmblems(source.url, body.emblems);
    if (source?.mode === 'network' && Array.isArray(body.counters)) setRemoteDeckCounters(source.url, body.counters);
  } catch {
    // offline, Access expired, room gone: the table still plays
  }
}

function patchUrls(patch: ArtPatch): (string | undefined)[] {
  return [patch.printArt, patch.art, patch.printArtBack, patch.artBack].flatMap((m) => Object.values(m ?? {}).map(resolveArtSrc));
}

/** Cards in view with no picture yet, keyed as the room keys art: the printing when the deck named one. */
export function missingArt(view: PlayerView | null): string[] {
  if (!view) return [];
  const keys = new Set<string>();
  for (const o of visibleObjects(view)) if (!artOf(o.oracleId, 0, o.printId)) keys.add(o.printId ?? o.oracleId);
  for (const emblem of view.emblems) if (emblem.artId && !artOf(emblem.artId)) keys.add(emblem.artId);
  return [...keys].sort();
}

/** Waits for a burst of cards (a draw, a board wipe) to settle before asking. */
const ASK_AGAIN_MS = 120;

export function useRemoteArt(source: TableSource | null, view: PlayerView | null): void {
  // each card is asked for once: one the room has no art for stays a text box
  const asked = useRef(new Set<string>());
  useEffect(() => {
    asked.current = new Set();
    if (!source || source.mode !== 'network') return;
    const controller = new AbortController();
    void loadRemoteArt(source, controller.signal);
    return () => controller.abort();
  }, [source]);

  const pending = missingArt(view).filter((k) => !asked.current.has(k)).join('|');
  useEffect(() => {
    if (!pending || !source || source.mode !== 'network') return;
    const timer = setTimeout(() => {
      for (const k of pending.split('|')) asked.current.add(k);
      void loadRemoteArt(source);
    }, ASK_AGAIN_MS);
    return () => clearTimeout(timer);
  }, [source, pending]);
}
