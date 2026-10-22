/**
 * Structured edge logs (V1.2.1 I3). Never write GameState, views, pending,
 * seat tokens or the room seed: `pending` of a cast decision is the caster's
 * hand, join URLs carry the seat token, and the seed replays every shuffle. Callers pass a typed bag; `redact` is a backstop for
 * accidental spreads.
 */
export type EdgeLogFields = {
  roomId?: string;
  seat?: number;
  phase?: string;
  actionType?: string;
  playerCount?: number;
  botCount?: number;
  status?: number;
  reason?: string;
  method?: string;
  path?: string;
  retryAfterMs?: number;
  identityKind?: 'email' | 'ip';
  ok?: boolean;
  error?: string;
  /** GitHub issue number for a filed report — the free text never gets logged */
  issue?: number;
  /** lobby vs game WebSocket attachment */
  kind?: 'lobby' | 'game';
  /** release announcement (V1.6 fase 2) */
  version?: string;
  closed?: number;
  threadId?: string;
  /** reaction voting tally (V1.6 fase 3) */
  reports?: number;
  labeled?: number;
  ranked?: boolean;
};

const SECRET_KEY =
  /^(token|tokens|lobbyToken|seed|hand|pending|view|steps|state|choice|objects|zones|libraryRevealed|password|authorization|cookie|jwt)$/i;

export function redact(value: unknown, depth = 0): unknown {
  if (depth > 6) return '[truncated]';
  if (Array.isArray(value)) return value.map((v) => redact(v, depth + 1));
  if (value && typeof value === 'object') {
    const out: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(value as Record<string, unknown>)) {
      out[k] = SECRET_KEY.test(k) ? '[redacted]' : redact(v, depth + 1);
    }
    return out;
  }
  if (typeof value === 'string' && /[?&](token|lobby)=/i.test(value)) return '[redacted-url]';
  return value;
}

export function edgeLog(event: string, fields: EdgeLogFields = {}): void {
  const safe = redact(fields) as EdgeLogFields;
  console.log(JSON.stringify({ ts: Date.now(), event, ...safe }));
}
