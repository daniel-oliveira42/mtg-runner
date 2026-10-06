/**
 * A short sting over the middle of the table when the turn step changes: a
 * band of light in the active seat's hue with the step's name. It runs beside
 * play and never holds the AnimationQueue.
 *
 * Driven by the RENDERED view's step, not by `stepBegan`: zero-duration events
 * never notify React (animationQueue.ts `next()`), so a step change is only
 * seen when the board actually paints it. A new step cancels the running sting
 * (the `key` remounts it). Step changes arriving close together — a yield
 * burst, F6 through someone's turn — show at most one sting, then stay quiet
 * until the table calms down.
 */
import { motion } from 'motion/react';
import { useEffect, useRef, useState, useSyncExternalStore } from 'react';
import type { Seat, Step } from '@mtg-runner/engine';
import { STEP_LABEL } from './format';
import { getSettings, subscribeSettings } from '../game/settings';

const STING_MS = 380;
/** Another step change within this window is part of a burst, whatever the speed. */
const BURST_MS = 900;

export function PhaseSting({ step, turn, active, queued }: { step: Step; turn: number; active: Seat; queued: number }) {
  const settings = useSyncExternalStore(subscribeSettings, getSettings);
  const [sting, setSting] = useState<{ key: number; step: Step; hue: Seat; faint: boolean } | null>(null);
  const last = useRef<{ step: Step; turn: number; at: number } | null>(null);
  const counter = useRef(0);

  useEffect(() => {
    const prev = last.current;
    if (prev && prev.step === step && prev.turn === turn) return;
    const now = performance.now();
    last.current = { step, turn, at: now };
    if (!prev || turn === 0) return;
    // wall-clock, not scaled by speed: at 4x a burst is still a burst
    const burst = now - prev.at < BURST_MS;
    if (burst) {
      // a flurry of steps: cancel whatever is up, show nothing more
      setSting(null);
      return;
    }
    setSting({ key: ++counter.current, step, hue: active, faint: queued > 3 || step === 'cleanup' });
  }, [step, turn, active, queued]);

  useEffect(() => {
    if (!sting) return;
    const t = setTimeout(() => setSting(null), STING_MS / settings.animationSpeed);
    return () => clearTimeout(t);
  }, [sting, settings.animationSpeed]);

  if (!sting) return null;
  const d = STING_MS / settings.animationSpeed / 1000;
  const sweep = settings.effectIntensity === 'full' ? 60 : settings.effectIntensity === 'reduced' ? 24 : 0;
  return (
    <div className={`phase-sting${sting.faint ? ' phase-sting--faint' : ''}`} data-hue={sting.hue} aria-hidden key={sting.key}>
      <motion.div
        className="phase-sting__band"
        initial={{ opacity: 0, scaleX: 0.3 }}
        animate={{ opacity: [0, 1, 0], scaleX: [0.3, 1, 1.15] }}
        transition={{ duration: d, times: [0, 0.35, 1], ease: 'easeOut' }}
      />
      {!sting.faint && (
        <motion.span
          className="phase-sting__label"
          initial={{ opacity: 0, x: -sweep, letterSpacing: '0.32em' }}
          animate={{ opacity: [0, 1, 1, 0], x: [-sweep, 0, 6, sweep / 2], letterSpacing: ['0.32em', '0.14em', '0.12em', '0.12em'] }}
          transition={{ duration: d, times: [0, 0.3, 0.7, 1], ease: 'easeOut' }}
        >
          {STEP_LABEL[sting.step]}
        </motion.span>
      )}
    </div>
  );
}
