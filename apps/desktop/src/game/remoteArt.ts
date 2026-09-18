/**
 * Art of the decklists other seats pasted into an online room (ADR-055).
 *
 * The client ships the seven committed bundles, so the only art it cannot know
 * is a pasted list's — the room hands that over on `GET /rooms/:id/art`, using
 * the seat token this client already joined with. Best effort by design: a
 * failure leaves the table exactly as it plays today, with the card's text box
 * instead of its picture.
 */
import { useEffect } from 'react';
import { edgeHttpBase } from './edgeBase';
import { registerArt, type ArtPatch } from './artRegistry';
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
    registerArt((await res.json()) as ArtPatch);
  } catch {
    // offline, Access expired, room gone: the table still plays
  }
}

export function useRemoteArt(source: TableSource | null): void {
  useEffect(() => {
    if (!source || source.mode !== 'network') return;
    const controller = new AbortController();
    void loadRemoteArt(source, controller.signal);
    return () => controller.abort();
  }, [source]);
}
