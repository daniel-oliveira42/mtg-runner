/**
 * A two-player game built from one friend deck's bundle in git (F6), and the
 * few moves the per-deck card tests share.
 */
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { fixtures, objectView, type CardDefinition, type DecisionRequest, type GameState, type Seat } from '@mtg-runner/engine';
import { act, decide, passUntil, start, twoPlayerConfig } from '../../engine/test/helpers';

const DIR = resolve(fileURLToPath(new URL('../../../apps/desktop/src/decks', import.meta.url)));

export function deckCards(deck: string): (name: string) => CardDefinition {
  const defs = new Map<string, CardDefinition>();
  for (const d of (JSON.parse(readFileSync(resolve(DIR, `${deck}.json`), 'utf8')) as { defs: CardDefinition[] }).defs) defs.set(d.faces[0]!.name, d);
  return (name) => {
    const d = defs.get(name);
    if (!d) throw new Error(`${name} is not in the ${deck} deck`);
    return d;
  };
}

export const nameOf = (s: GameState, id: number) => objectView(s, id).name;
export const onField = (s: GameState, name: string) => s.battlefield.filter((id) => nameOf(s, id) === name);

/** Seat 0 plays `cards`, seat 1 `opponent`; stops at seat 0's first main phase. */
export function deckGame(real: (name: string) => CardDefinition, cards: string[], opponent: string[] = ['Forest']): GameState {
  const unique = (names: string[]) => [...new Set(names)];
  const all = new Map([...unique(cards), ...unique(opponent)].map((n) => [real(n).oracleId, real(n)]));
  const deckOf = (names: string[]) => fixtures.deck(unique(names).map((n) => [real(n), Math.max(1, Math.floor(40 / unique(names).length))] as [CardDefinition, number]));
  const r = start(twoPlayerConfig(deckOf(cards), deckOf(opponent), { defs: [...all.values()] }));
  return passUntil(r.state, (x) => x.turn.active === 0 && x.turn.step === 'main1' && x.pending?.kind === 'priority');
}

export function find(s: GameState, seat: Seat, name: string): number {
  const z = s.zones[seat]!;
  const id = [...z.hand, ...z.library, ...z.graveyard].find((o) => nameOf(s, o) === name);
  if (id === undefined) throw new Error(`${name} not found`);
  return id;
}

export const put = (s: GameState, seat: Seat, name: string, to: 'hand' | 'graveyard' | 'battlefield') =>
  act(fixtures.showTo(s, seat, find(s, seat, name)), { type: 'manual.moveCard', seat, objectId: find(s, seat, name), to }).state;

export function resolveAll(s: GameState): GameState {
  while (s.pending?.kind === 'priority' && s.stack.length > 0) s = decide(s, { kind: 'pass' }).state;
  return s;
}

export function cast(s: GameState, name: string): GameState {
  const p = s.pending as Extract<DecisionRequest, { kind: 'priority' }>;
  const opt = p.options.find((o) => o.kind === 'cast' && o.name === name);
  if (!opt || opt.kind !== 'cast') throw new Error(`cannot cast ${name}`);
  return decide(s, { kind: 'cast', objectId: opt.objectId }).state;
}

/** Passes until seat 0's next turn, at its first main phase. */
export function nextTurn(s: GameState): GameState {
  const from = s.turn.number;
  return passUntil(s, (x) => x.turn.active === 0 && x.turn.number > from && x.turn.step === 'main1' && x.pending?.kind === 'priority' && x.stack.length === 0);
}
