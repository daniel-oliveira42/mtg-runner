/**
 * Who Cloudflare Access let in, and the way out. Login is Access's (Google +
 * email allowlist in front of Pages); the app keeps no account or session.
 * The identity supplies profile defaults — match authority stays with the seat token.
 *
 * Off Access (Vite dev, a preview without it) the identity endpoint is missing
 * or answers with the SPA's HTML, so the identity is null and the UI hides.
 */
import { useEffect, useState } from 'react';

export const ACCESS_IDENTITY_URL = '/cdn-cgi/access/get-identity';
export const ACCESS_LOGOUT_URL = '/cdn-cgi/access/logout';

export interface AccessIdentity {
  email: string;
  /** display name from the identity provider, when it sends one */
  name?: string;
  /** HTTPS profile photo, when Access forwards it from the provider. */
  picture?: string;
  /** e.g. 'google' */
  provider?: string;
}

type FetchFn = (url: string, init?: RequestInit) => Promise<Response>;

export async function readAccessIdentity(
  fetchFn: FetchFn = (url, init) => fetch(url, init),
): Promise<AccessIdentity | null> {
  try {
    const res = await fetchFn(ACCESS_IDENTITY_URL, {
      credentials: 'same-origin',
      // An expired session redirects to the login page; that is "nobody", not an error.
      redirect: 'manual',
      headers: { Accept: 'application/json' },
    });
    if (!res.ok) return null;
    const body = (await res.json()) as {
      email?: unknown; name?: unknown; picture?: unknown;
      oidc_fields?: { picture?: unknown }; idp?: { type?: unknown };
    } | null;
    const email = body?.email;
    if (typeof email !== 'string' || !email.includes('@')) return null;
    const name = typeof body?.name === 'string' && body.name.trim() ? body.name.trim() : undefined;
    const provider = typeof body?.idp?.type === 'string' ? body.idp.type : undefined;
    const picture = profilePicture(body?.picture) ?? profilePicture(body?.oidc_fields?.picture);
    return { email, name, provider, ...(picture ? { picture } : {}) };
  } catch {
    return null;
  }
}

function profilePicture(value: unknown): string | undefined {
  if (typeof value !== 'string') return undefined;
  try {
    const url = new URL(value);
    return url.protocol === 'https:' && !url.username && !url.password ? url.href : undefined;
  } catch {
    return undefined;
  }
}

/** What the avatar shows: the name's first letter, else the email's. */
export function identityInitial(identity: AccessIdentity): string {
  return (identity.name ?? identity.email).trim().charAt(0).toLocaleUpperCase();
}

let cached: Promise<AccessIdentity | null> | null = null;

export function getAccessIdentity(): Promise<AccessIdentity | null> {
  return cached ??= readAccessIdentity();
}

/** One identity read per page load; the session can't change without a navigation. */
export function useAccessIdentity(): AccessIdentity | null {
  const [identity, setIdentity] = useState<AccessIdentity | null>(null);
  useEffect(() => {
    let live = true;
    void getAccessIdentity().then((id) => {
      if (live) setIdentity(id);
    });
    return () => {
      live = false;
    };
  }, []);
  return identity;
}

export function signOutOfAccess(): void {
  window.location.assign(ACCESS_LOGOUT_URL);
}
