/** Coalesce moves, but always hit-test the actual release/click before committing. */
export function pointerFrame(update: (x: number, y: number) => void) {
  let frame: number | null = null;
  let point = { x: 0, y: 0 };
  const cancel = () => {
    if (frame !== null) cancelAnimationFrame(frame);
    frame = null;
  };
  return {
    move(x: number, y: number) {
      point = { x, y };
      if (frame !== null) return;
      frame = requestAnimationFrame(() => {
        frame = null;
        update(point.x, point.y);
      });
    },
    finish(x: number, y: number) { cancel(); update(x, y); },
    cancel,
  };
}
