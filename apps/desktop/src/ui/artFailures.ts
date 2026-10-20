/**
 * Art that failed to load (Scryfall CDN blocked, bad URL, offline). A failed
 * URL renders as the text frame instead of a broken-image icon, and is probed
 * again a couple of times in the background: when a probe loads, every card
 * using that URL goes back to the scan. Shared by URL, so a hundred copies of
 * one basic land fail and recover together.
 */
import { useSyncExternalStore } from 'react';

/** delays before each background retry; after the last one the URL stays failed */
export const ART_RETRY_MS = [3_000, 20_000];

type Probe = (src: string, ok: () => void, fail: () => void) => void;

const browserProbe: Probe = (src, ok, fail) => {
  const img = new Image();
  img.onload = ok;
  img.onerror = fail;
  img.src = src;
};

let probe: Probe = browserProbe;
const failed = new Map<string, { tries: number; timer: ReturnType<typeof setTimeout> | null }>();
const listeners = new Set<() => void>();
const notify = () => listeners.forEach((l) => l());

function schedule(src: string): void {
  const entry = failed.get(src);
  if (!entry) return;
  const delay = ART_RETRY_MS[entry.tries];
  if (delay === undefined) return;
  entry.timer = setTimeout(() => {
    entry.timer = null;
    probe(
      src,
      () => {
        if (failed.delete(src)) notify();
      },
      () => {
        entry.tries++;
        schedule(src);
      },
    );
  }, delay);
}

/** the `<img>` for `src` fired `onError` */
export function markArtFailed(src: string): void {
  if (failed.has(src)) return;
  failed.set(src, { tries: 0, timer: null });
  notify();
  schedule(src);
}

export function isArtFailed(src: string | undefined): boolean {
  return src !== undefined && failed.has(src);
}

function subscribe(l: () => void): () => void {
  listeners.add(l);
  return () => listeners.delete(l);
}

export function useArtFailed(src: string | undefined): boolean {
  return useSyncExternalStore(subscribe, () => isArtFailed(src));
}

/** tests: swap the image probe and forget every failure */
export function resetArtFailures(next: Probe = browserProbe): void {
  for (const e of failed.values()) if (e.timer) clearTimeout(e.timer);
  failed.clear();
  probe = next;
}
