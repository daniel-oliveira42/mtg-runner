/** Real definitions from shipped decks, with the current source scripts under test. */
import { readFileSync, readdirSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { resolve } from 'node:path';
import type { CardDefinition, GameState } from '@mtg-runner/engine';
import { CARD_SCRIPTS } from '../src/scripts';
import { deckGame } from './deckGame';
import { act, decide } from '../../engine/test/helpers';

const dir = fileURLToPath(new URL('../../../apps/desktop/src/decks/', import.meta.url));
const defs = new Map<string, CardDefinition>();
for (const file of readdirSync(dir).filter(f => f.endsWith('.json'))) {
  for (const def of (JSON.parse(readFileSync(resolve(dir, file), 'utf8')) as { defs: CardDefinition[] }).defs) {
    const entry = CARD_SCRIPTS[def.faces[0]!.name];
    if (entry) def.faces[0]!.script = entry.script;
    if (entry?.back) def.faces[1]!.script = entry.back.script;
    defs.set(def.name, def);
  }
}
export function real(name: string): CardDefinition {
  const def = defs.get(name);
  if (!def) throw new Error(`Not in the standard decks: ${name}`);
  return def;
}
export const game = (names: string[], opponents: string[] = ['Forest']) => deckGame(real, names, opponents);
export function activate(s: GameState, id: number, abilityIndex: number): GameState {
  return decide(s, { kind: 'activate', objectId: id, abilityIndex }).state;
}
export function mana(s: GameState, type: 'W' | 'U' | 'B' | 'R' | 'G' | 'C', amount: number): GameState {
  for (let i = 0; i < amount; i++) s = act(s, { type: 'manual.addMana', seat: 0, player: 0, pip: type, delta: 1 }).state;
  return s;
}
