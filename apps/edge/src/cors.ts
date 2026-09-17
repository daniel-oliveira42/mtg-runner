/**
 * Credentialed CORS for the Pages SPA → edge Worker (ADR-043).
 * Never emit `Access-Control-Allow-Origin: *` with credentials — browsers reject it
 * (`CORS No Allow Credentials`). Access OPTIONS bypass may strip `Origin`; fall back
 * to the first configured allowlist entry so preflight still works.
 */
export const DEFAULT_CORS_ORIGINS = [
  'https://mtg-runner.pages.dev',
  '*.mtg-runner.pages.dev',
  'http://localhost:1420',
  'http://127.0.0.1:1420',
] as const;

export function parseCorsOrigins(raw: string | undefined): string[] {
  const list = (raw ?? '')
    .split(',')
    .map((s) => s.trim().replace(/\/$/, ''))
    .filter(Boolean);
  return list.length > 0 ? list : [...DEFAULT_CORS_ORIGINS];
}

/** Exact origin match, or host pattern `*.mtg-runner.pages.dev` (Pages previews). */
export function originAllowed(origin: string, allowed: string[]): boolean {
  const o = origin.replace(/\/$/, '');
  let host: string;
  try {
    host = new URL(o).host;
  } catch {
    return false;
  }
  for (const entry of allowed) {
    if (entry === o) return true;
    if (entry.startsWith('*.')) {
      const suffix = entry.slice(2);
      if (host === suffix || host.endsWith(`.${suffix}`)) return true;
    }
  }
  return false;
}

export function corsHeadersFor(
  request: Request,
  corsOriginsRaw?: string,
): Record<string, string> {
  const allowed = parseCorsOrigins(corsOriginsRaw);
  const requested = request.headers.get('Origin')?.trim().replace(/\/$/, '') || '';
  const base: Record<string, string> = {
    'Access-Control-Allow-Methods': 'GET, POST, OPTIONS',
    'Access-Control-Allow-Headers': 'Content-Type',
  };

  let reflect: string | null = null;
  if (requested && originAllowed(requested, allowed)) {
    reflect = requested;
  } else if (!requested && request.method === 'OPTIONS' && allowed[0]) {
    // Access "Bypass options to origin" often strips Origin; SPA still needs a concrete ACAO.
    reflect = allowed[0]!;
  }

  if (!reflect) {
    // Disallowed / missing origin: no ACAO (browser blocks). Do not use *.
    return base;
  }

  return {
    ...base,
    'Access-Control-Allow-Origin': reflect,
    'Access-Control-Allow-Credentials': 'true',
    Vary: 'Origin',
  };
}
