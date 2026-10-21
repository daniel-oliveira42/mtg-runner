import { useEffect, useRef } from 'react';
import { CoinFace } from './CoinFace';
import { coinPose } from './coinMotion';

/** Starts immediately, even while the renderer chunk loads or WebGL is unavailable. */
export function CoinFallback({ value, durationMs, arrivedAt, dolly, onLanded }: {
  value: number;
  durationMs: number;
  arrivedAt: number;
  dolly?: boolean;
  onLanded: () => void;
}) {
  const ref = useRef<HTMLSpanElement>(null);
  const callback = useRef(onLanded);
  callback.current = onLanded;
  useEffect(() => {
    let frame = 0;
    const tick = (now: number) => {
      const t = Math.min(1, Math.max(0, (now - arrivedAt) / Math.max(1, durationMs)));
      const p = coinPose(t, value, durationMs, dolly);
      if (ref.current) {
        ref.current.style.transform = `translateY(${-p.height * 50}%) scale(${5.4 / p.cameraZ}) rotateX(-0.2rad) rotateY(${p.yaw}rad) rotateZ(${p.wobble}rad) rotateX(${p.flip}rad)`;
      }
      if (t < 1) frame = requestAnimationFrame(tick);
      else callback.current();
    };
    tick(performance.now());
    return () => cancelAnimationFrame(frame);
  }, [value, durationMs, arrivedAt, dolly]);
  return (
    <span className="coin-fallback" aria-hidden>
      <span ref={ref} className="coin-fallback__body">
        {[-2, -1, 0, 1, 2].map((z) => <span key={z} className="coin-fallback__edge" style={{ transform: `translateZ(${z}px)` }} />)}
        <span className="coin-fallback__face coin-fallback__face--front"><CoinFace value={1} /></span>
        <span className="coin-fallback__face coin-fallback__face--back"><CoinFace value={2} /></span>
      </span>
    </span>
  );
}
