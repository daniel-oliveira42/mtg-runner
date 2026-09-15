/**
 * Online edge URLs: HTTP goes same-origin via `/api/edge` on Pages (and Vite
 * proxy in dev) so Access cookies are not third-party. WebSocket / “open host”
 * links still use the real Worker hostname (`VITE_EDGE_URL`).
 */
const WORKER_URL =
  (import.meta.env.VITE_EDGE_URL as string | undefined)?.replace(/\/$/, '') ||
  (import.meta.env.DEV ? 'http://127.0.0.1:8787' : '');

/** Absolute Worker origin (wss join links, Access login tab). Empty if unset in prod. */
export function edgeWorkerUrl(): string {
  return WORKER_URL;
}

/**
 * Base for `fetch` to create/lobby/claim/start. Prefers same-origin proxy when
 * the Worker URL is configured (published Pages or `pnpm dev` with Vite proxy).
 */
export function edgeHttpBase(): string {
  if (!WORKER_URL) return '';
  if (typeof window !== 'undefined') {
    const host = window.location.hostname;
    if (host.endsWith('.pages.dev') || host === 'localhost' || host === '127.0.0.1') {
      return `${window.location.origin}/api/edge`;
    }
  }
  if (import.meta.env.DEV) return '/api/edge';
  return WORKER_URL;
}
