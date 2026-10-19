/**
 * One player's optimistic life total, held until host reply and animation agree.
 *
 * Presses are debounced: each one moves the score at once and restarts the
 * wait, so a burst of −1s reaches the host as a single delta — one event, one
 * floating number with the total, instead of one per press.
 */
let nextRequest = 0;
export const LIFE_DEBOUNCE_MS = 400;

export class LifeBurst {
  private pending = 0;
  private inFlight = new Set<string>();
  private timer: ReturnType<typeof setTimeout> | null = null;
  preview: number | null = null;

  constructor(private send: (delta: number, requestId: string) => void, private show: (value: number | null) => void, private delay = LIFE_DEBOUNCE_MS) {}

  click(delta: number, current: number): void {
    this.pending += delta;
    this.preview = (this.preview ?? current) + delta;
    this.show(this.preview);
    if (this.timer) clearTimeout(this.timer);
    this.timer = setTimeout(() => this.flush(), this.delay);
  }

  flush(): void {
    if (this.timer) clearTimeout(this.timer);
    this.timer = null;
    const delta = this.pending;
    this.pending = 0;
    if (delta) {
      const id = `life-${++nextRequest}`;
      this.inFlight.add(id);
      this.send(delta, id);
    } else if (!this.inFlight.size && this.preview !== null) {
      // −1 then +1: nothing to send, and no step will come to settle the preview
      this.preview = null;
      this.show(null);
    }
  }

  reconcile(current: number): void {
    if (this.inFlight.size) return;
    if (this.pending) this.preview = current + this.pending;
    else if (this.preview !== null) this.preview = current;
    if (this.preview !== null) this.show(this.preview);
  }

  set(value: number): string {
    this.cancel();
    const id = `life-${++nextRequest}`;
    this.inFlight.add(id);
    this.preview = value;
    this.show(value);
    return id;
  }

  confirm(id: string, ok: boolean, current?: number): void {
    if (!this.inFlight.delete(id)) return;
    if (!ok || current === undefined) { this.cancel(); return; }
    if (!this.inFlight.size) {
      this.preview = current + this.pending;
      this.show(this.preview);
    }
  }

  settle(displayed: number | undefined, authoritative: number | undefined, queueIdle: boolean): void {
    if (this.preview === null || this.pending || this.inFlight.size || !queueIdle) return;
    if (displayed === authoritative && authoritative === this.preview) {
      this.preview = null;
      this.show(null);
    }
  }

  cancel(): void {
    if (this.timer) clearTimeout(this.timer);
    this.timer = null;
    this.pending = 0;
    this.inFlight.clear();
    this.preview = null;
    this.show(null);
  }
}
