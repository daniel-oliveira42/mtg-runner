/**
 * How much the front door is allowed to move: the table's effect intensity
 * (SettingsPanel), capped at `reduced` when the OS asks for reduced motion.
 * Animation speed scales durations the same way it does on the table.
 */
import { useEffect, useState, useSyncExternalStore } from 'react';
import { getSettings, subscribeSettings, type EffectIntensity } from '../../game/settings';

const QUERY = '(prefers-reduced-motion: reduce)';

function prefersReduced(): boolean {
  return typeof window !== 'undefined' && typeof window.matchMedia === 'function' && window.matchMedia(QUERY).matches;
}

export interface Fx {
  level: EffectIntensity;
  /** seconds → seconds at the chosen animation speed */
  dur: (seconds: number) => number;
}

export function useFx(): Fx {
  const settings = useSyncExternalStore(subscribeSettings, getSettings);
  const [reduced, setReduced] = useState(prefersReduced);
  useEffect(() => {
    if (typeof window.matchMedia !== 'function') return;
    const mq = window.matchMedia(QUERY);
    const on = () => setReduced(mq.matches);
    mq.addEventListener('change', on);
    return () => mq.removeEventListener('change', on);
  }, []);
  const level: EffectIntensity = reduced && settings.effectIntensity === 'full' ? 'reduced' : settings.effectIntensity;
  const speed = settings.animationSpeed;
  return { level, dur: (s) => s / speed };
}
