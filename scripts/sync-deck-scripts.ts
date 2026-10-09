/** Refresh only the scripts in existing bundles, offline; preserve lists, Oracle and art. */
import { readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { unsupportedScriptFeatures, type CardDefinition } from '@mtg-runner/engine';
import { CARD_SCRIPTS } from '../packages/cards/src/scripts';

const dir = fileURLToPath(new URL('../apps/desktop/src/decks/', import.meta.url));
const updates: { path: string; text: string }[] = [];
// Validate every bundle before writing any of them.
for (const file of readdirSync(dir).filter(f => f.endsWith('.json')).sort()) {
  const path = resolve(dir, file);
  const original = readFileSync(path, 'utf8');
  const b = JSON.parse(original) as { defs: CardDefinition[]; stats: { scripted: number; unscripted: number } };
  for (const d of b.defs) {
    const entry = CARD_SCRIPTS[d.faces[0]!.name];
    if (!entry) continue;
    for (const [i, source] of [entry, entry.back].entries()) {
      if (!source) continue;
      const f = d.faces[i];
      if (!f || source.oracleText !== f.oracleText) throw new Error(`${d.name}, face ${i}: Oracle mismatch`);
      const problems = unsupportedScriptFeatures(source.script);
      if (problems.length) throw new Error(`${d.name}: ${problems.join(', ')}`);
      f.script = source.script;
    }
  }
  const nonlands = b.defs.filter(d => !d.faces[0]!.types.includes('Land'));
  b.stats.scripted = nonlands.filter(d => d.faces[0]!.script && !d.faces[0]!.script!.manualOnly).length;
  b.stats.unscripted = nonlands.length - b.stats.scripted;
  const text = JSON.stringify(b, null, 2) + '\n';
  if (text !== original) updates.push({ path, text });
}
if (process.argv.includes('--write')) for (const u of updates) writeFileSync(u.path, u.text);
else if (updates.length) process.exitCode = 1;
console.log(`${updates.length} bundle(s) ${process.argv.includes('--write') ? 'atualizado(s)' : 'divergente(s)'}.`);
