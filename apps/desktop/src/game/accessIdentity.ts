/**
 * Who Cloudflare Access let in, and the way out. Login is Access's (Google +
 * email allowlist in front of Pages); the app keeps no account or session.
 * The email is only shown — match authority stays with the seat token.
 *
 * Off Access (Vite dev, a preview without it) the identity endpoint is missing
 * or answers with the SPA's HTML, so the email is null and the UI hides.
 */
import { useEffect, useState } from 'react';

export const ACCESS_IDENTITY_URL = '/cdn-cgi/access/get-identity';
export const ACCESS_LOGOUT_URL = '/cdn-cgi/access/logout';

type FetchFn = (url: string, init?: RequestInit) => Promise<Response>;

export async function readAccessEmail(fetchFn: FetchFn = (url, init) => fetch(url, init)): Promise<string | null> {
  try {
    const res = await fetchFn(ACCESS_IDENTITY_URL, {
      credentials: 'same-origin',
      // An expired session redirects to the login page; that is "nobody", not an error.
      redirect: 'manual',
      headers: { Accept: 'application/json' },
    });
    if (!res.ok) return null;
    const body = (await res.json()) as { email?: unknown } | null;
    const email = body?.email;
    return typeof email === 'string' && email.includes('@') ? email : null;
  } catch {
    return null;
  }
}

let cached: Promise<string | null> | null = null;

/** One identity read per page load; the session can't change without a navigation. */
export function useAccessEmail(): string | null {
  const [email, setEmail] = useState<string | null>(null);
  useEffect(() => {
    let live = true;
    cached ??= readAccessEmail();
    void cached.then((e) => {
      if (live) setEmail(e);
    });
    return () => {
      live = false;
    };
  }, []);
  return email;
}

export function signOutOfAccess(): void {
  window.location.assign(ACCESS_LOGOUT_URL);
}
