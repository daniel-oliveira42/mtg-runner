/**
 * Middle click on a card, a pile or a player's bar points it out to the whole
 * table (PingLayer.tsx draws it). Anywhere inside `.table`, sidebar included.
 *
 * The middle button has browser defaults of its own — Windows autoscroll on
 * mousedown, opening a link in a new tab on auxclick — so all three events
 * are swallowed inside the table, even when nothing pingable is under it.
 */
import { useEffect, useRef } from 'react';
import type { PlayerView } from '@mtg-runner/engine';
import type { PingTarget } from '../game/protocol';
import { pingHitOf, pingTargetFor } from './pingTarget';

export function usePing({ view, enabled, onPing }: { view: PlayerView | null; enabled: boolean; onPing: (target: PingTarget) => void }): void {
  const live = useRef({ view, enabled, onPing });
  live.current = { view, enabled, onPing };

  useEffect(() => {
    const inTable = (e: MouseEvent) => e.button === 1 && e.target instanceof Element && !!e.target.closest('.table');
    const swallow = (e: MouseEvent) => {
      if (inTable(e)) e.preventDefault();
    };
    const onDown = (e: PointerEvent) => {
      if (!inTable(e)) return;
      e.preventDefault();
      const { view, enabled, onPing } = live.current;
      if (!enabled || !view) return;
      const hit = pingHitOf(e.target as Element);
      const target = hit && pingTargetFor(hit, view);
      if (target) onPing(target);
    };
    window.addEventListener('pointerdown', onDown, true);
    window.addEventListener('mousedown', swallow, true);
    window.addEventListener('auxclick', swallow, true);
    return () => {
      window.removeEventListener('pointerdown', onDown, true);
      window.removeEventListener('mousedown', swallow, true);
      window.removeEventListener('auxclick', swallow, true);
    };
  }, []);
}
