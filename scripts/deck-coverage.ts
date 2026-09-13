/**
 * How much of each friend deck the table automates.   `pnpm cards:coverage [deck]`
 *
 * Reads the bundles in git (no database needed) and sorts every distinct card:
 *   script   — resolves by itself (may still carry manualText for a side part)
 *   atalhos  — manualOnly: papelão with shortcuts and the text the table does
 *   papelão  — no script at all
 * Basic lands are not counted. The goal of each F6 PR is zero papelão.
 */
import { readdirSync, readFileSync } from 'node:fs';
import { basename, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import type { CardDefinition } from '@mtg-runner/engine';

const ROOT = resolve(fileURLToPath(new URL('..', import.meta.url)));
const DIR = resolve(ROOT, 'apps/desktop/src/decks');
const only = process.argv[2];

let bad = 0;
for (const file of readdirSync(DIR).filter((f) => f.endsWith('.json')).sort()) {
  const deck = basename(file, '.json');
  if (only && deck !== only) continue;
  const { defs } = JSON.parse(readFileSync(resolve(DIR, file), 'utf8')) as { defs: CardDefinition[] };
  const rows = defs.filter((d) => !d.faces[0]!.supertypes.includes('Basic'));
  const scripted = rows.filter((d) => d.faces[0]!.script && !d.faces[0]!.script.manualOnly);
  const partial = scripted.filter((d) => d.faces[0]!.script!.manualText?.length);
  const assists = rows.filter((d) => d.faces[0]!.script?.manualOnly);
  const paper = rows.filter((d) => !d.faces[0]!.script);
  bad += paper.length;
  console.log(
    `${deck.padEnd(11)} ${rows.length} cartas · script ${scripted.length} (${partial.length} com texto manual) · atalhos ${assists.length} · papelão ${paper.length}`,
  );
  if (paper.length) console.log(`  papelão: ${paper.map((d) => d.name).join(' | ')}`);
}
if (only && bad) process.exit(1);
