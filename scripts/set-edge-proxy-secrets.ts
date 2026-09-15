/**
 * Generate EDGE_PROXY_SECRET once, set on Worker + Pages Functions (never log value).
 */
import { execFileSync } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { writeFileSync, unlinkSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const secret = randomBytes(32).toString('base64url');
const edgeUrl = 'https://mtg-runner-edge.dazible-xd.workers.dev';
const tmp = join(tmpdir(), `mesao-edge-proxy-${process.pid}.txt`);
writeFileSync(tmp, secret, { encoding: 'utf8', mode: 0o600 });

function putWorkerSecret() {
  execFileSync(
    'pnpm',
    ['--filter', '@mtg-runner/edge', 'exec', 'wrangler', 'secret', 'put', 'EDGE_PROXY_SECRET'],
    { input: secret, stdio: ['pipe', 'inherit', 'inherit'], shell: true },
  );
}

function putPagesSecret(name: string, value: string) {
  execFileSync(
    'pnpm',
    ['--filter', '@mtg-runner/edge', 'exec', 'wrangler', 'pages', 'secret', 'put', name, '--project-name', 'mtg-runner'],
    { input: value, stdio: ['pipe', 'inherit', 'inherit'], shell: true },
  );
}

try {
  console.log('Setting Worker EDGE_PROXY_SECRET…');
  putWorkerSecret();
  console.log('Setting Pages EDGE_PROXY_SECRET…');
  putPagesSecret('EDGE_PROXY_SECRET', secret);
  console.log('Setting Pages EDGE_URL…');
  putPagesSecret('EDGE_URL', edgeUrl);
  console.log('Done (secret not printed).');
} finally {
  try {
    unlinkSync(tmp);
  } catch {
    /* ignore */
  }
}
