import { isTerminalClose } from './reconnect';

/** Own the lobby's background work so terminal responses also cancel queued retries. */
export class LobbyLifetime {
  expired = false;
  private retry: ReturnType<typeof setTimeout> | null = null;
  private poll: ReturnType<typeof setInterval> | null = null;

  constructor(private readonly onExpired: () => void) {}

  private expire(): void {
    if (this.expired) return;
    this.expired = true;
    this.stop();
    this.onExpired();
  }

  acceptStatus(status: number): boolean {
    if (status === 404) this.expire();
    return !this.expired;
  }

  retryClose(code: number, reason: string): boolean {
    if (code === 1001 && reason === 'room expired') this.expire();
    return !this.expired && !isTerminalClose(code, reason);
  }

  cancelRetry(): void {
    if (this.retry !== null) clearTimeout(this.retry);
    this.retry = null;
  }

  scheduleRetry(fn: () => void, ms: number): void {
    this.cancelRetry();
    if (this.expired) return;
    this.retry = setTimeout(() => {
      this.retry = null;
      if (!this.expired) fn();
    }, ms);
  }

  startPolling(fn: () => void, ms: number): void {
    this.stopPolling();
    if (!this.expired) this.poll = setInterval(() => { if (!this.expired) fn(); }, ms);
  }

  stopPolling(): void {
    if (this.poll !== null) clearInterval(this.poll);
    this.poll = null;
  }

  stop(): void {
    this.cancelRetry();
    this.stopPolling();
  }
}
