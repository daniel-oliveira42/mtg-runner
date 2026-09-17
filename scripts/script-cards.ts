/**
 * Installs scripts into data/cards.sqlite.   `pnpm cards:script`
 *
 * Two sources, both safe by construction:
 *   1. VANILLA for every creature whose oracle text is empty — no text, no
 *      abilities, so `{ abilities: [] }` cannot be wrong. This is what lets a
 *      bot pilot a whole deck of real cards today.
 *   2. CARD_SCRIPTS, hand-written, each checked against the oracle text it was
 *      written against. A mismatch is refused, never silently installed.
 */
import { existsSync } from 'node:fs';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { unsupportedScriptFeatures } from '@mtg-runner/engine';
import { CARD_SCRIPTS, VANILLA } from '../packages/cards/src/scripts';
import { TOKEN_ART } from '../packages/cards/src/tokenArt';
import { getCardByName, getPrinting, openDatabase, putScript, type Db } from '../packages/cards/src/db';

const ROOT = resolve(fileURLToPath(new URL('..', import.meta.url)));
const DB_PATH = resolve(ROOT, 'data/cards.sqlite');

function installVanilla(db: Db): number {
  const rows = db
    .prepare(
      `SELECT c.oracle_id FROM cards c
       JOIN faces f ON f.oracle_id = c.oracle_id AND f.face_index = 0
       WHERE f.oracle_text = '' AND f.type_line LIKE '%Creature%' AND c.layout != 'token'`,
    )
    .all() as unknown as { oracle_id: string }[];
  db.exec('BEGIN');
  try {
    for (const r of rows) putScript(db, r.oracle_id, 0, VANILLA, 'manual', true);
    db.exec('COMMIT');
  } catch (e) {
    db.exec('ROLLBACK');
    throw e;
  }
  return rows.length;
}

/**
 * A basic land taps for mana through its basic land type (CR 305.6), not a
 * script, and its whole oracle text is the reminder in parentheses —
 * `({T}: Add {G}.)` — so `{ abilities: [] }` is correct by construction, the
 * same argument `installVanilla` makes for an empty text.
 *
 * Wastes is the exception this condition exists for: a Basic Land with no basic
 * land type, whose text is a REAL ability (`{T}: Add {C}.`, no parentheses). It
 * has a hand-written entry, and this pass must not overwrite it with
 * `{ abilities: [] }` — that would make it tap for nothing (ADR-022).
 */
function installBasicLands(db: Db): number {
  const rows = db
    .prepare(
      `SELECT c.oracle_id FROM cards c
       JOIN faces f ON f.oracle_id = c.oracle_id AND f.face_index = 0
       WHERE f.type_line LIKE 'Basic Land%' AND (f.oracle_text = '' OR f.oracle_text LIKE '(%)')`,
    )
    .all() as unknown as { oracle_id: string }[];
  for (const r of rows) putScript(db, r.oracle_id, 0, VANILLA, 'manual', true);
  return rows.length;
}

function installHandWritten(db: Db): { installed: number; refused: string[] } {
  const refused: string[] = [];
  let installed = 0;
  for (const [name, entry] of Object.entries(CARD_SCRIPTS)) {
    const row = getCardByName(db, name);
    if (!row) {
      refused.push(`${name}: não está no banco`);
      continue;
    }
    if (row.oracleText.trim() !== entry.oracleText.trim()) {
      refused.push(
        `${name}: o texto mudou\n     script escrito para: ${JSON.stringify(entry.oracleText)}\n     carta no banco diz:  ${JSON.stringify(row.oracleText)}`,
      );
      continue;
    }
    // Without this the engine only complains at createGame, a whole pipeline away
    // from the entry that is actually wrong.
    const problems = [...unsupportedScriptFeatures(entry.script), ...(entry.back ? unsupportedScriptFeatures(entry.back.script) : [])];
    if (problems.length) {
      refused.push(`${name}: a engine não aceita esse script — ${problems.join(', ')}`);
      continue;
    }
    if (entry.back) {
      const back = db.prepare('SELECT oracle_text FROM faces WHERE oracle_id = ? AND face_index = 1').get(row.oracleId) as { oracle_text: string } | undefined;
      if (!back || back.oracle_text.trim() !== entry.back.oracleText.trim()) {
        refused.push(`${name}: o texto da face de trás mudou\n     script escrito para: ${JSON.stringify(entry.back.oracleText)}\n     carta no banco diz:  ${JSON.stringify(back?.oracle_text)}`);
        continue;
      }
      putScript(db, row.oracleId, 1, entry.back.script, 'manual', true);
    }
    putScript(db, row.oracleId, 0, entry.script, 'manual', true);
    installed++;
  }
  return { installed, refused };
}

/**
 * `TOKEN_ART` (ADR-053) is hand-picked, not locked to oracle text like
 * `CARD_SCRIPTS` — this instead confirms each entry's `print_id` still exists,
 * is actually a token printing, and still carries the name it was picked for.
 */
function checkTokenArt(db: Db): string[] {
  const refused: string[] = [];
  for (const [key, entry] of Object.entries(TOKEN_ART)) {
    const printing = getPrinting(db, entry.printId);
    if (!printing) {
      refused.push(`${key}: print_id ${entry.printId} não está no banco (rode pnpm cards:import?)`);
      continue;
    }
    if (printing.layout !== 'token') {
      refused.push(`${key}: print_id ${entry.printId} não é uma ficha (layout: ${printing.layout})`);
      continue;
    }
    if (printing.name.toLowerCase() !== entry.name.toLowerCase()) {
      refused.push(`${key}: esperava a ficha "${entry.name}", print_id ${entry.printId} é "${printing.name}"`);
    }
  }
  return refused;
}

function main(): void {
  if (!existsSync(DB_PATH)) throw new Error(`${DB_PATH} não existe — rode pnpm cards:import antes`);
  const db = openDatabase(DB_PATH);

  const vanilla = installVanilla(db);
  const basics = installBasicLands(db);
  const { installed, refused } = installHandWritten(db);
  const tokenArtRefused = checkTokenArt(db);

  console.log(`vanilla (texto vazio):   ${vanilla}`);
  console.log(`terrenos básicos:        ${basics}`);
  console.log(`escritos à mão:          ${installed}/${Object.keys(CARD_SCRIPTS).length}`);
  console.log(`arte de fichas:          ${Object.keys(TOKEN_ART).length - tokenArtRefused.length}/${Object.keys(TOKEN_ART).length}`);
  const allRefused = [...refused, ...tokenArtRefused];
  if (allRefused.length) {
    console.error(`\nRECUSADOS (${allRefused.length}):`);
    for (const r of allRefused) console.error(`  - ${r}`);
  }

  const total = (db.prepare('SELECT COUNT(*) n FROM scripts').get() as { n: number }).n;
  db.close();
  console.log(`\ntotal na tabela scripts: ${total}`);
  if (allRefused.length) process.exit(1);
}

main();
