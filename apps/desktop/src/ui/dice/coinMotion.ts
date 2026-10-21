/** Shared toss timeline: the lightweight coin and WebGL pick up the same pose. */
export function coinPose(progress: number, value: number, durationMs: number, dolly = false) {
  const t = Math.max(0, Math.min(1, progress));
  const turns = Math.max(2, Math.round(durationMs / 500));
  const travel = 1 - Math.pow(1 - t, 2.2);
  const settle = Math.max(0, (t - 0.82) / 0.18);
  const rock = 0.055 * Math.sin(settle * Math.PI * 2) * (1 - settle);
  const flight = Math.min(1, t / 0.82);
  return {
    flip: -(turns * Math.PI * 2 + (value === 2 ? Math.PI : 0)) * travel + rock,
    yaw: 0.16 + 0.06 * Math.sin(t * Math.PI),
    wobble: 0.045 * Math.sin(t * Math.PI * 10) * (1 - t) ** 2,
    height: 0.26 * 4 * flight * (1 - flight) + 0.035 * Math.sin(settle * Math.PI),
    cameraZ: dolly ? 5.4 - 0.9 * t * t * (3 - 2 * t) : 5.4,
  };
}
