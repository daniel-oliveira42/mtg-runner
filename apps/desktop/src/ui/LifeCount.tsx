/**
 * A life total that counts to its new value instead of swapping. The view
 * already holds the new total when the damage event starts animating; the
 * count waits a beat (the impact's wind-up, ImpactLayer.tsx) so the number
 * starts moving on contact, then ticks through every value in between.
 * Effect intensity `off` swaps straight to the new value.
 */
import { useEffect, useRef, useState, useSyncExternalStore } from 'react';
import { getSettings, subscribeSettings } from '../game/settings';

const DELAY_MS = 150;
const COUNT_MS = 560;

export function LifeCount({ value }: { value: number }) {
  const settings = useSyncExternalStore(subscribeSettings, getSettings);
  const [shown, setShown] = useState(value);
  const shownRef = useRef(value);
  const [dir, setDir] = useState<'falling' | 'rising' | null>(null);

  useEffect(() => {
    const from = shownRef.current;
    if (from === value) {
      setDir(null);
      return;
    }
    if (settings.effectIntensity === 'off') {
      shownRef.current = value;
      setShown(value);
      setDir(null);
      return;
    }
    const speed = settings.animationSpeed;
    const delay = DELAY_MS / speed;
    const span = Math.min(COUNT_MS, 160 + Math.abs(value - from) * 60) / speed;
    let raf = 0;
    let start = 0;
    const tick = (now: number) => {
      if (!start) start = now;
      const t = Math.min(1, Math.max(0, now - start - delay) / span);
      // ease-out: fast on contact, settling into the final digit
      const eased = 1 - (1 - t) ** 3;
      const next = Math.round(from + (value - from) * eased);
      if (next !== shownRef.current) {
        shownRef.current = next;
        setShown(next);
      }
      if (t < 1) raf = requestAnimationFrame(tick);
      else setDir(null);
    };
    setDir(value < from ? 'falling' : 'rising');
    raf = requestAnimationFrame(tick);
    return () => {
      cancelAnimationFrame(raf);
      // a newer total (or unmount) takes over from wherever the count got to
    };
  }, [value, settings.effectIntensity, settings.animationSpeed]);

  return <span className={`life-count${dir ? ` is-${dir}` : ''}`}>{shown}</span>;
}
