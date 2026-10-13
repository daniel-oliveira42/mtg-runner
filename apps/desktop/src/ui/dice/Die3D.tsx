import { tr } from '../../i18n';
/**
 * A die on the table: the 3D scene (diceScene.ts) once its chunk has loaded,
 * the flat die (D20Svg.tsx) until then, when WebGL fails, or with effects off.
 *
 * `value` null means waiting for a roll. When a value arrives:
 * - with `tumble` set, the die rolls onto it — the full theatre;
 * - after waiting on this same mount, it drops onto it briefly;
 * - on a fresh mount without `tumble` (a reconnect, a later beat), it is just there.
 * A roll that was due while the chunk was still loading is shortened by the
 * time already lost, so the queue's hold still lines up with the landing.
 */
import { useEffect, useRef, useState } from 'react';
import { useFx } from '../frontdoor/useFx';
import { accentOf, dieLabel, type DieSides } from './dieLabels';
import type { DieScene, TumbleOptions } from './diceScene';
import { FlatDie } from './D20Svg';

let loader: Promise<typeof import('./diceScene')> | null = null;

/** Fetch three.js and compile the dice ahead of the first roll. */
export function preloadDice(): Promise<typeof import('./diceScene')> {
  loader ??= import('./diceScene').then(async (m) => {
    await m.warmDice().catch(() => undefined);
    return m;
  });
  loader.catch(() => (loader = null));
  return loader;
}

export function Die3D({
  sides,
  value,
  tumble,
  hot = false,
  className,
  onLanded,
}: {
  sides: DieSides;
  value: number | null;
  tumble?: TumbleOptions;
  hot?: boolean;
  className?: string;
  onLanded?: () => void;
}) {
  const fx = useFx();
  const flat = fx.level === 'off';
  const canvas = useRef<HTMLCanvasElement>(null);
  const [scene, setScene] = useState<DieScene | null>(null);
  const [failed, setFailed] = useState(false);
  const [landed, setLanded] = useState<number | null>(null);
  // the value the scene shows (undefined: nothing shown yet on this mount)
  const shown = useRef<number | null | undefined>(undefined);
  const arrivedAt = useRef(performance.now());
  const latest = useRef({ tumble, onLanded });
  latest.current = { tumble, onLanded };
  const prevValue = useRef(value);
  if (prevValue.current !== value) {
    prevValue.current = value;
    arrivedAt.current = performance.now();
  }

  useEffect(() => {
    if (flat || !canvas.current) return;
    let live = true;
    let made: DieScene | null = null;
    preloadDice()
      .then((m) => m.createDieScene(canvas.current!, { sides, motion: fx.level === 'full' ? 'full' : 'reduced' }))
      .then((s) => {
        if (live) setScene((made = s));
        else s.dispose();
      })
      .catch(() => live && setFailed(true));
    return () => {
      live = false;
      made?.dispose();
      setScene(null);
      shown.current = undefined;
    };
    // the motion level only changes how the scene idles; not worth a new context
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [flat, sides]);

  useEffect(() => {
    if (!scene || shown.current === value) return;
    const before = shown.current;
    shown.current = value;
    if (value === null) {
      setLanded(null);
      void scene.show(null, 'snap');
      return;
    }
    const { tumble: t } = latest.current;
    let how: TumbleOptions | 'drop' | 'snap' = 'snap';
    if (t && fx.level === 'full') {
      const left = t.durationMs - (performance.now() - arrivedAt.current);
      how = left > 400 ? { ...t, durationMs: left } : 'drop';
    } else if (t || before === null) {
      how = 'drop';
    }
    let live = true;
    void scene.show(value, how).then(() => {
      if (!live) return;
      setLanded(value);
      latest.current.onLanded?.();
    });
    return () => {
      live = false;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [scene, value]);

  // without the scene the roll has nothing to wait for
  useEffect(() => {
    if ((flat || failed) && value !== null) latest.current.onLanded?.();
  }, [flat, failed, value]);

  const accent = accentOf(sides, flat || failed ? value : landed);
  const classes = ['die3d', hot ? 'is-hot' : '', accent ? `is-${accent}` : '', className ?? ''].filter(Boolean).join(' ');
  if (flat || failed) {
    return (
      <span className={classes}>
        <FlatDie sides={sides} value={value} hot={hot} />
      </span>
    );
  }
  return (
    <span className={classes} role="img" aria-label={landed === null ? tr("dado") : dieLabel(sides, landed)}>
      {!scene && <FlatDie sides={sides} value={null} hot={hot} />}
      <canvas ref={canvas} className="die3d__canvas" />
    </span>
  );
}
