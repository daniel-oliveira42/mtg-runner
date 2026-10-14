/**
 * The friends' deck bundles are in git, so the land audit runs without the
 * SQLite database: every land in every deck either taps for mana or is on the
 * list below of lands that genuinely don't (they search the library instead —
 * ADR-030). A land that is dead by accident is a card nobody can play around,
 * because there is no `manual.addMana` (ADR-028).
 */
import { readdirSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { BASIC_TYPE_COLOR, fixtures, objectView, project, type CardDefinition, type DecisionRequest, type GameState, type Seat } from '@mtg-runner/engine';
import { act, decide, start, twoPlayerConfig } from '../../engine/test/helpers';
import { CARD_SCRIPTS } from '../src/scripts';

const DECK_DIR = resolve(fileURLToPath(new URL('../../../apps/desktop/src/decks', import.meta.url)));
const bundles = readdirSync(DECK_DIR)
  .filter((f) => f.endsWith('.json'))
  .map((f) => ({ file: f, defs: (JSON.parse(readFileSync(resolve(DECK_DIR, f), 'utf8')) as { defs: CardDefinition[] }).defs }));

/** Lands that search for a land instead of tapping for mana — scripted through `searchLibrary` (ADR-030). */
const FETCHES = new Set([
  'Bloodstained Mire',
  'Verdant Catacombs',
  'Wooded Foothills',
  'Evolving Wilds',
  'Terramorphic Expanse',
  'Fabled Passage',
  'Escape Tunnel',
  'Mountain Valley',
  'Rocky Tar Pit',
]);

/** No mana ability on purpose: fetches, a reflexive-trigger fetch the algebra can't say yet, or mana the engine can't count. */
const KNOWN_MANALESS = new Set([...FETCHES, 'Cabaretti Courtyard', 'Maestros Theater', 'Riveteers Overlook', 'Cabal Coffers']);

const producesMana = (def: CardDefinition) => {
  const f = def.faces[0]!;
  return f.subtypes.some((s) => BASIC_TYPE_COLOR[s]) || !!f.script?.abilities.some((a) => a.kind === 'mana' || (a.kind === 'static' && a.subtypes?.length));
};

describe('friend decks — no land is dead by accident', () => {
  it('found the bundles', () => {
    expect(bundles.length).toBeGreaterThanOrEqual(7);
  });

  it.each(bundles)('$file: every land taps for mana or is a known exception', ({ defs }) => {
    const dead = defs.filter((d) => d.faces[0]!.types.includes('Land') && !producesMana(d)).map((d) => d.faces[0]!.name);
    expect(dead.filter((n) => !KNOWN_MANALESS.has(n))).toEqual([]);
  });

  it.each(bundles)('$file: every fetch really searches', ({ defs }) => {
    for (const d of defs) {
      if (!FETCHES.has(d.faces[0]!.name)) continue;
      const searches = d.faces[0]!.script?.abilities.some((a) => a.kind === 'activated' && JSON.stringify(a.effect).includes('searchLibrary'));
      expect(searches, d.name).toBe(true);
    }
  });

  it.each(bundles)('$file: every shipped script matches the oracle text in the bundle', ({ defs }) => {
    for (const d of defs) {
      const entry = CARD_SCRIPTS[d.faces[0]!.name];
      if (entry) {
        expect(d.faces[0]!.oracleText, d.name).toBe(entry.oracleText);
        expect(d.faces[0]!.script, d.name).toEqual(entry.script);
      }
      if (entry?.back) {
        expect(d.faces[1]?.oracleText, `${d.name} (back)`).toBe(entry.back.oracleText);
        expect(d.faces[1]?.script, `${d.name} (back)`).toEqual(entry.back.script);
      }
    }
  });
});

// ---------------------------------------------------------------------------
// A few real lands through the engine, built from the bundle definitions.
// ---------------------------------------------------------------------------

const allDefs = new Map<string, CardDefinition>();
for (const b of bundles) for (const d of b.defs) allDefs.set(d.faces[0]!.name, d);
const real = (name: string) => {
  const d = allDefs.get(name);
  if (!d) throw new Error(`${name} not in any bundle`);
  return d;
};

const { deck } = fixtures;

function game(cards: [string, number][]): GameState {
  const defs = cards.map(([n]) => real(n));
  const config = twoPlayerConfig(
    deck(cards.map(([n, c]) => [real(n), c])),
    deck([[real('Forest'), 40]]),
    { defs: [...new Map([...defs, real('Forest')].map((d) => [d.oracleId, d])).values()] },
  );
  return start(config).state;
}

function place(state: GameState, seat: Seat, name: string): GameState {
  const id = [...state.zones[seat]!.hand, ...state.zones[seat]!.library].find((o) => objectView(state, o).name === name);
  if (id === undefined) throw new Error(`${name} not found`);
  return act(fixtures.showTo(state, seat, id), { type: 'manual.moveCard', seat, objectId: id, to: 'battlefield' }).state;
}

const onField = (s: GameState, name: string) => s.battlefield.filter((id) => objectView(s, id).name === name);

describe('real lands', () => {
  it('Woodland Cemetery enters tapped alone and untapped beside a Swamp', () => {
    let s = game([['Woodland Cemetery', 2], ['Swamp', 38]]);
    s = place(s, 0, 'Woodland Cemetery');
    expect(s.objects[onField(s, 'Woodland Cemetery')[0]!]!.tapped).toBe(true);
    s = place(s, 0, 'Swamp');
    s = place(s, 0, 'Woodland Cemetery');
    expect(s.objects[onField(s, 'Woodland Cemetery')[1]!]!.tapped).toBe(false);
  });

  it('Overgrown Tomb asks for 2 life', () => {
    let s = game([['Overgrown Tomb', 1], ['Swamp', 39]]);
    s = place(s, 0, 'Overgrown Tomb');
    const p = s.pending as Extract<DecisionRequest, { kind: 'enterUntapped' }>;
    expect(p.kind).toBe('enterUntapped');
    expect(p.payLife).toBe(2);
    s = decide(s, { kind: 'enterUntapped', with: 'payLife' }).state;
    expect(s.objects[onField(s, 'Overgrown Tomb')[0]!]!.tapped).toBe(false);
  });

  it('Llanowar Wastes offers {C}, {B} and {G} from one tap, flagged as painful', () => {
    let s = game([['Llanowar Wastes', 1], ['Swamp', 39]]);
    s = place(s, 0, 'Llanowar Wastes');
    const src = project(s, 0).players[0]!.manaSources.find((m) => m.objectId === onField(s, 'Llanowar Wastes')[0]);
    expect(src!.mana).toEqual([['C', 'B', 'G']]);
    expect(src!.drawback).toEqual({ free: [['C']] });
  });

  it('Golgari Rot Farm enters tapped, returns a land and taps for {B}{G}', () => {
    let s = game([['Golgari Rot Farm', 1], ['Swamp', 39]]);
    s = place(s, 0, 'Swamp');
    s = place(s, 0, 'Golgari Rot Farm');
    const farm = onField(s, 'Golgari Rot Farm')[0]!;
    expect(s.objects[farm]!.tapped).toBe(true);
    expect(s.pending?.kind).toBe('priority');
    while (s.pending?.kind === 'priority' && s.stack.length) s = decide(s, { kind: 'pass' }).state;
    expect(s.pending?.kind).toBe('chooseObjects');
    const swamp = onField(s, 'Swamp')[0]!;
    s = decide(s, { kind: 'chooseObjects', objectIds: [swamp] }).state;
    expect(onField(s, 'Swamp')).toEqual([]);
    expect(s.zones[0]!.hand.some((id) => objectView(s, id).name === 'Swamp')).toBe(true);
    expect(project(s, 0).players[0]!.manaSources.length).toBe(0); // the farm is still tapped
  });

  it('Urborg makes an opponent\'s Forest tap for {B} too', () => {
    let s = game([['Urborg, Tomb of Yawgmoth', 1], ['Swamp', 39]]);
    s = place(s, 0, 'Urborg, Tomb of Yawgmoth');
    s = place(s, 1, 'Forest');
    const forest = onField(s, 'Forest')[0]!;
    expect(project(s, 1).players[1]!.manaSources.find((m) => m.objectId === forest)!.mana).toEqual([['G', 'B']]);
  });
});
