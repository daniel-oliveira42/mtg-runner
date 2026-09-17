/**
 * List/delete Access app for mtg-runner-edge workers.dev.
 * Prefer CLOUDFLARE_API_TOKEN with Access: Apps and Policies Edit.
 * Wrangler OAuth often returns an empty list (no Access scope).
 */
import fs from 'node:fs';
import path from 'node:path';

const ACCOUNT = 'ee1c424a90386a8a66075efef3ff9cfe';
const EDGE_HOST = 'mtg-runner-edge.dazible-xd.workers.dev';
const PAGES_HOST = 'mtg-runner.pages.dev';

type AccessApp = {
  id: string;
  name: string;
  domain?: string;
  destinations?: { uri?: string; hostname?: string }[];
};

function oauthToken(): string {
  const fromEnv = process.env.CLOUDFLARE_API_TOKEN?.trim();
  if (fromEnv) return fromEnv;
  const p = path.join(process.env.APPDATA || '', 'xdg.config', '.wrangler', 'config', 'default.toml');
  const t = fs.readFileSync(p, 'utf8');
  const m = t.match(/oauth_token\s*=\s*"([^"]+)"/);
  if (!m?.[1]) throw new Error('Set CLOUDFLARE_API_TOKEN (Access: Edit) or wrangler login');
  return m[1];
}

async function api(token: string, method: string, urlPath: string, body?: unknown): Promise<{ result: AccessApp[] | AccessApp | null }> {
  const res = await fetch(`https://api.cloudflare.com/client/v4/accounts/${ACCOUNT}${urlPath}`, {
    method,
    headers: {
      Authorization: `Bearer ${token}`,
      'Content-Type': 'application/json',
    },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const json = (await res.json()) as { success: boolean; errors?: unknown; result: AccessApp[] | AccessApp | null; messages?: unknown };
  if (!json.success) {
    throw new Error(`${method} ${urlPath}: ${JSON.stringify(json.errors || json)}`);
  }
  return json;
}

function appHosts(app: AccessApp): string {
  const hosts: string[] = [];
  if (typeof app.domain === 'string') hosts.push(app.domain);
  if (Array.isArray(app.destinations)) {
    for (const d of app.destinations) {
      if (d?.uri) hosts.push(d.uri);
      if (d?.hostname) hosts.push(d.hostname);
    }
  }
  return hosts.join(' ');
}

const mode = process.argv[2] || 'list';
const token = oauthToken();

if (mode === 'list') {
  const json = await api(token, 'GET', '/access/apps?per_page=50');
  const apps = Array.isArray(json.result) ? json.result : [];
  console.log(`count=${apps.length}${process.env.CLOUDFLARE_API_TOKEN ? ' (API token)' : ' (wrangler oauth — may be empty without Access scope)'}`);
  for (const a of apps) {
    console.log(`${a.id}\t${a.name}\t${appHosts(a)}`);
  }
} else if (mode === 'delete-edge') {
  const json = await api(token, 'GET', '/access/apps?per_page=50');
  const apps = Array.isArray(json.result) ? json.result : [];
  const edge = apps.filter((a) => appHosts(a).includes(EDGE_HOST));
  const pages = apps.filter((a) => appHosts(a).includes(PAGES_HOST));
  if (pages.length === 0) {
    console.warn('warning: no Pages Access app found in API list');
  }
  if (edge.length === 0) {
    console.log('no Access app for edge hostname in API list — delete manually in Zero Trust if curl still 302s');
    process.exit(0);
  }
  for (const a of edge) {
    if (appHosts(a).includes(PAGES_HOST)) {
      throw new Error(`refusing to delete app that also covers Pages: ${a.id} ${a.name}`);
    }
    await api(token, 'DELETE', `/access/apps/${a.id}`);
    console.log(`deleted Access app ${a.id} (${a.name}) for ${EDGE_HOST}`);
  }
} else {
  throw new Error(`unknown mode ${mode}`);
}
