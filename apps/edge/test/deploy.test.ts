/**
 * What CI deploys: on a push to develop the edge Worker is published only
 * when a path it bundles changed. Pages publishes the client on every push,
 * so a bundled path the filter misses ships a client against an old Room.
 */
import { readdirSync, readFileSync } from 'node:fs';
import { posix } from 'node:path';
import { describe, expect, it } from 'vitest';

// a Windows checkout may hold the workflow with CRLF; the patterns below are written for LF
const ci = readFileSync('.github/workflows/ci.yml', 'utf8').replace(/\r\n/g, '\n');
const pattern = new RegExp(/PATTERN='([^']+)'/.exec(ci)![1]!);

const manifest = (path: string) =>
  JSON.parse(readFileSync(path, 'utf8')) as { name: string; dependencies?: Record<string, string> };
const packageDirs = new Map(
  readdirSync('packages').map((dir) => [manifest(`packages/${dir}/package.json`).name, `packages/${dir}`]),
);

/** Workspace packages the Worker bundles: its own dependencies and theirs. */
function bundledPackages(): string[] {
  const out = new Set<string>();
  const visit = (deps: Record<string, string> = {}) => {
    for (const [name, version] of Object.entries(deps)) {
      if (!version.startsWith('workspace:') || out.has(name)) continue;
      out.add(name);
      visit(manifest(`${packageDirs.get(name)}/package.json`).dependencies);
    }
  };
  visit(manifest('apps/edge/package.json').dependencies);
  return [...out].map((name) => packageDirs.get(name)!);
}

/** Files outside apps/edge that its sources import by relative path (the catalog decks). */
function importedFromOutside(): string[] {
  const out: string[] = [];
  for (const file of readdirSync('apps/edge/src')) {
    const source = readFileSync(`apps/edge/src/${file}`, 'utf8');
    for (const [, spec] of source.matchAll(/from '(\.\.\/[^']+)'/g)) {
      const path = posix.normalize(posix.join('apps/edge/src', spec!));
      if (!path.startsWith('apps/edge/')) out.push(path);
    }
  }
  return out;
}

describe('the edge deploy filter in CI', () => {
  it('covers every workspace package the Worker bundles', () => {
    const packages = bundledPackages();
    expect(packages).toContain('packages/cards');
    for (const dir of packages) expect(`${dir}/src/index.ts`).toMatch(pattern);
  });

  it('covers the Worker itself, its config, the lockfile and the decks the Room imports', () => {
    const outside = importedFromOutside();
    expect(outside.length).toBeGreaterThan(0);
    for (const path of [...outside, 'apps/edge/src/room.ts', 'apps/edge/wrangler.toml', 'pnpm-lock.yaml']) expect(path).toMatch(pattern);
  });

  it('leaves client-only and doc changes to Pages', () => {
    for (const path of ['apps/desktop/src/ui/Table.tsx', 'docs/ARCHITECTURE.md', 'README.md']) expect(path).not.toMatch(pattern);
  });

  it('diffs from the last green run, not from a push whose run may never have deployed', () => {
    expect(ci).not.toMatch(/git diff[^\n]*github\.event\.before/);
    expect(ci).toMatch(/status=success/);
    // the release notes start where the deploy diff does
    expect(ci).toMatch(/BEFORE_SHA: \$\{\{ needs\.edge-paths\.outputs\.base \|\| github\.event\.before \}\}/);
    // a push to develop is never cancelled mid-deploy; only PR checks are
    expect(ci).toMatch(/cancel-in-progress: \$\{\{ github\.event_name == 'pull_request' \}\}/);
  });

  it('gates the deploy on the same typecheck and tests a contributor runs', () => {
    const check = /\n {2}check:\n([\s\S]*?)\n {2}\S/.exec(ci)![1]!;
    expect(check).toMatch(/- run: pnpm typecheck/);
    expect(check).toMatch(/- run: pnpm test/);
    expect(ci).toMatch(/deploy-edge:\n\s+needs: \[check, edge-paths\]/);
  });
});

describe('scheduled work on the Worker', () => {
  it('has none, and the deploy clears the old vote cron instead of leaving it to fire', () => {
    const toml = readFileSync('apps/edge/wrangler.toml', 'utf8');
    // `wrangler deploy` keeps an existing schedule when [triggers] is left out
    expect(toml).toMatch(/\[triggers\]\s*\ncrons = \[\]/);
    expect(readFileSync('apps/edge/src/index.ts', 'utf8')).not.toMatch(/\bscheduled\b/);
  });
});
