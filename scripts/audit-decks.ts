/** Rebuild the audit inventory from the shipped decks, never from the bulk catalog. */
import { createHash } from 'node:crypto';
import { mkdirSync, readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import type { CardDefinition, DeckList } from '@mtg-runner/engine';
import { CARD_SCRIPTS } from '../packages/cards/src/scripts';
import { parseDecklist } from '../packages/cards/src/decklist';

const root = fileURLToPath(new URL('..', import.meta.url));
const read = (path: string) => readFileSync(resolve(root, path), 'utf8');
const out = 'docs/card-audit';
const findings = JSON.parse(read(`${out}/findings.json`)) as Record<string, {
  status: 'verificada' | 'parcialmente_auditada' | 'bloqueada';
  classification: string;
  evidence: string[];
  engine: string[];
  remaining: string[];
}>;
const files = ['packages/cards/src/scripts.ts', 'packages/cards/src/lands.ts',
  ...readdirSync(resolve(root, 'packages/cards/src/decks')).filter(f => f.endsWith('.ts') && f !== 'shared.ts').map(f => `packages/cards/src/decks/${f}`)];
const sources = files.map(file => ({ file, lines: read(file).split('\n') }));
function locations(name: string): string[] {
  const quoted = [`'${name.replaceAll("'", "\\'")}':`, `${JSON.stringify(name)}:`, `${name}:`];
  return sources.flatMap(({ file, lines }) => lines.flatMap((line, i) =>
    quoted.some(q => line.trimStart().startsWith(q)) ? [`${file}:${i + 1}`] : []));
}
const cards = new Map<string, { def: CardDefinition; decks: string[]; locations: string[] }>();
const decks: { name: string; distinct: number; copies: number }[] = [];
for (const file of readdirSync(resolve(root, 'apps/desktop/src/decks')).filter(f => f.endsWith('.json')).sort()) {
  const name = file.replace('.json', '');
  const path = `apps/desktop/src/decks/${file}`;
  const b = JSON.parse(read(path)) as { defs: CardDefinition[]; list: DeckList };
  const list = parseDecklist(read(`decks/${name}.txt`));
  const ids = new Set([...b.list.cards.map(c => c.oracleId), ...(b.list.commanders ?? [])]);
  if (b.defs.length !== ids.size || list.length !== ids.size || list.some(e => !b.defs.some(d => d.name === e.name || d.faces[0]?.name === e.name))) {
    throw new Error(`${name}: decklist/bundle membership differs; review before changing the audit scope`);
  }
  decks.push({ name, distinct: ids.size, copies: list.reduce((n, e) => n + e.count, 0) });
  for (const def of b.defs) {
    const previous = cards.get(def.oracleId);
    if (previous && JSON.stringify(previous.def) !== JSON.stringify(def)) throw new Error(`${def.name}: conflicting definitions across decks`);
    if (previous) { previous.decks.push(name); previous.locations.push(path); }
    else cards.set(def.oracleId, { def, decks: [name], locations: [path] });
  }
}
for (const name of Object.keys(findings)) if (![...cards.values()].some(c => c.def.name === name)) throw new Error(`Finding outside scope: ${name}`);
const inventory = [...cards.values()].sort((a, b) => a.def.name.localeCompare(b.def.name, 'en')).map(({ def, decks, locations: bundles }) => {
  const finding = findings[def.name];
  return {
    oracleId: def.oracleId, name: def.name, decks, bundles,
    status: finding?.status ?? 'nao_auditada',
    classification: finding?.classification ?? 'Não classificada por correção; triagem estrutural somente.',
    evidence: finding?.evidence ?? [], engine: finding?.engine ?? [],
    remaining: finding?.remaining ?? ['Conferir todas as faces, Oracle, rulings e comportamento em jogo.'],
    faces: def.faces.map((f, index) => {
      const entry = CARD_SCRIPTS[def.faces[0]!.name];
      const source = index === 0 ? entry : index === 1 ? entry?.back : undefined;
      const basic = f.supertypes.includes('Basic') && f.subtypes.some(t => ['Plains', 'Island', 'Swamp', 'Mountain', 'Forest'].includes(t));
      return {
        name: f.name, oracleText: f.oracleText,
        oracleSha256: createHash('sha256').update(f.oracleText).digest('hex'),
        scriptLocations: source ? locations(def.faces[0]!.name) : basic ? ['packages/engine/src/options.ts', 'scripts/script-cards.ts#installBasicLands'] : [],
        coverage: f.script?.manualOnly ? 'manual_declarado' : f.script?.manualText?.length ? 'parcial_declarado' : basic ? 'motor_tipo_basico' : f.script ? 'script_nao_comprovado' : 'sem_script_a_investigar',
        manualText: f.script?.manualText ?? [],
        note: index === 0 ? entry?.note : undefined,
        sourceMatchesBundle: source ? JSON.stringify(source.script) === JSON.stringify(f.script) && source.oracleText === f.oracleText : null,
      };
    }),
  };
});
const counts = (key: 'status') => Object.fromEntries([...new Set(inventory.map(r => r[key]))].map(s => [s, inventory.filter(r => r[key] === s).length]));
const summary = { scope: 'União por Oracle ID dos sete decks padrão; todas as faces incluídas. SQLite fora do escopo.', total: inventory.length, decks, statuses: counts('status') };
mkdirSync(resolve(root, out), { recursive: true });
writeFileSync(resolve(root, out, 'inventory.json'), JSON.stringify({ summary, cards: inventory }, null, 2) + '\n');
const cell = (s: string) => s.replaceAll('|', '\\|').replaceAll('\n', ' ');
const lines = ['# Inventário dos decks padrão', '', 'Gerado por `pnpm exec tsx scripts/audit-decks.ts`. Evidências completas e todas as faces em `inventory.json`; pareceres editáveis em `findings.json`.', '',
  `Total: **${inventory.length}** cartas distintas. Estados: ${JSON.stringify(summary.statuses)}. Presença de script não comprova correção.`, '',
  '| Carta | Decks | Script / motor | Estado da auditoria | Cobertura declarada / pendências |', '|---|---|---|---|---|',
  ...inventory.map(r => `| ${cell(r.name)} | ${r.decks.join(', ')} | ${cell([...new Set(r.faces.flatMap(f => f.scriptLocations))].join('; ') || 'Não localizado')} | ${r.status} | ${cell([...r.faces.map(f => `${f.name}: ${f.coverage}`), ...r.faces.flatMap(f => [...f.manualText, ...(f.note ? [f.note] : [])]), ...r.remaining].join('; '))} |`)];
writeFileSync(resolve(root, out, 'INVENTORY.md'), lines.join('\n') + '\n');
console.log(JSON.stringify(summary, null, 2));
