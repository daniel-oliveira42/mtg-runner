import { execFileSync } from 'node:child_process';
import { createRequire } from 'node:module';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

// Invoke the CLI installed by the edge workspace. Paths and arguments stay
// separate even on Windows, where the pnpm shim would need a command shell.
const edgePackage = new URL('../apps/edge/package.json', import.meta.url);
const require = createRequire(edgePackage);
const manifest = require.resolve('wrangler/package.json');
const cli = resolve(dirname(manifest), require(manifest).bin.wrangler);

export function runWrangler(args: string[], input?: string): void {
  execFileSync(process.execPath, [cli, ...args], {
    cwd: dirname(fileURLToPath(edgePackage)),
    input,
    stdio: [input === undefined ? 'inherit' : 'pipe', 'inherit', 'inherit'],
  });
}
