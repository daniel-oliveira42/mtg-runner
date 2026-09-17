/**
 * CARD_SCRIPTS is data that ships to the table, so two things are worth pinning:
 * that every entry is something the engine will actually accept, and that the
 * entries using the abilities ADR-014 added do what the card says when run
 * through the engine for real.
 *
 * The behaviour tests below build their CardDefinition around the shipped
 * script — not a copy of it — so a wrong script fails here rather than at the
 * table. `packages/engine/test/activated.test.ts` covers the same mechanics
 * against invented fixtures; this file covers the real cards.
 */
import { describe, expect, it } from 'vitest';
import {
  autoPay,
  fixtures,
  objectView,
  parseManaCost,
  unsupportedScriptFeatures,
  SUPPORTED_KEYWORDS,
  type CardDefinition,
  type CardType,
  type Color,
  type DecisionRequest,
  type Effect,
  type FaceScript,
  type GameState,
  type Seat,
} from '@mtg-runner/engine';
import { act, decide, passUntil, start, twoPlayerConfig } from '../../engine/test/helpers';
import { CARD_SCRIPTS } from '../src/scripts';

const { deck, FOREST, MOUNTAIN } = fixtures;

const entries = Object.entries(CARD_SCRIPTS);

/** Every keyword a script hands out, from `pump` effects and from statics. */
function grantedKeywords(script: FaceScript): string[] {
  const out: string[] = [];
  const walk = (e: Effect): void => {
    if (e.op === 'pump') out.push(...(e.keywords ?? []));
    else if (e.op === 'sequence') e.effects.forEach(walk);
    else if (e.op === 'conditional') {
      walk(e.then);
      if (e.else) walk(e.else);
    }
  };
  for (const ab of script.abilities) {
    if (ab.kind === 'static') out.push(...(ab.keywords ?? []));
    // a modal spell's effects live in its modes (ADR-042) — `'effect' in ab` would skip them silently
    else if (ab.kind === 'spell' && 'modes' in ab) ab.modes.list.forEach((m) => walk(m.effect));
    else if ('effect' in ab) walk(ab.effect);
  }
  return out;
}

describe('CARD_SCRIPTS invariants', () => {
  it('has entries at all', () => {
    expect(entries.length).toBeGreaterThan(0);
  });

  it.each(entries)('%s is a script the engine accepts', (_name, entry) => {
    expect(unsupportedScriptFeatures(entry.script)).toEqual([]);
    if (entry.back) expect(unsupportedScriptFeatures(entry.back.script)).toEqual([]);
  });

  it.each(entries)('%s carries the oracle text it was written against', (_name, entry) => {
    expect(entry.oracleText.trim()).not.toBe('');
  });

  // A keyword the engine only carries as data would make the script a quiet lie:
  // the card would read "gains trample" and nothing would happen (ADR-012).
  it.each(entries)('%s only grants keywords the engine implements', (_name, entry) => {
    for (const kw of grantedKeywords(entry.script)) expect([...SUPPORTED_KEYWORDS]).toContain(kw);
  });
});

/** A CardDefinition around the script that actually ships for that card. */
function realCard(
  name: string,
  partial: { manaCost: string; types: CardType[]; colors: Color[]; power?: number; toughness?: number },
): CardDefinition {
  const entry = CARD_SCRIPTS[name];
  if (!entry) throw new Error(`${name} has no entry in CARD_SCRIPTS`);
  return {
    oracleId: name.toLowerCase().replace(/\s+/g, '-'),
    name,
    layout: 'normal',
    colorIdentity: partial.colors,
    faces: [
      {
        name,
        manaCost: partial.manaCost,
        typeLine: partial.types.join(' '),
        supertypes: [],
        types: partial.types,
        subtypes: [],
        colors: partial.colors,
        power: partial.power,
        toughness: partial.toughness,
        keywords: [],
        oracleText: entry.oracleText,
        script: entry.script,
      },
    ],
  };
}

const LLANOWAR = realCard('Llanowar Elves', { manaCost: '{G}', types: ['Creature'], colors: ['G'], power: 1, toughness: 1 });
const PYROMANCER = realCard('Prodigal Pyromancer', { manaCost: '{2}{R}', types: ['Creature'], colors: ['R'], power: 1, toughness: 1 });
const MOGG = realCard('Mogg Fanatic', { manaCost: '{R}', types: ['Creature'], colors: ['R'], power: 1, toughness: 1 });

const defsOf = (...cards: CardDefinition[]) => [...cards, FOREST, MOUNTAIN];

/** Manually places named cards straight onto a seat's battlefield. */
function board(state: GameState, seat: Seat, names: string[]): GameState {
  let s = state;
  for (const name of names) {
    const z = s.zones[seat]!;
    const id = [...z.hand, ...z.library].find((o) => objectView(s, o).name === name);
    if (id === undefined) throw new Error(`${name} not found for seat ${seat}`);
    s = act(s, { type: 'manual.moveCard', seat, objectId: id, to: 'battlefield' }).state;
  }
  return s;
}

/** Advances to the seat's own next main1 — the untap step in between clears summoning sickness. */
function nextOwnMain(state: GameState, seat: Seat): GameState {
  const from = state.turn.number;
  return passUntil(
    state,
    (x) => x.turn.active === seat && x.turn.number > from && x.pending?.kind === 'priority' && x.turn.step === 'main1',
  );
}

const priorityOf = (s: GameState) => s.pending as Extract<DecisionRequest, { kind: 'priority' }>;

describe('Llanowar Elves', () => {
  it('taps for the {G} of a real spell, with no Forest anywhere on the board', () => {
    const r = start(twoPlayerConfig(deck([[LLANOWAR, 40]]), deck([[FOREST, 40]]), { defs: defsOf(LLANOWAR) }));
    let s = board(r.state, 0, ['Llanowar Elves']);
    const elf = s.battlefield.find((id) => objectView(s, id).name === 'Llanowar Elves')!;

    expect(autoPay(s, 0, parseManaCost('{G}'))).toBeNull(); // summoning sick

    s = nextOwnMain(s, 0);
    expect(autoPay(s, 0, parseManaCost('{G}'))).toEqual([elf]);

    // and it really pays: cast a second Llanowar Elves off the first one
    const cast = priorityOf(s).options.find((o) => o.kind === 'cast' && o.name === 'Llanowar Elves');
    expect(cast).toBeDefined();
    s = decide(s, { kind: 'cast', objectId: (cast as Extract<typeof cast, { kind: 'cast' }>)!.objectId }).state;
    expect(s.objects[elf]!.tapped).toBe(true);
  });

  it('is a mana ability, so it never asks for priority (CR 605.3a)', () => {
    const r = start(twoPlayerConfig(deck([[LLANOWAR, 40]]), deck([[FOREST, 40]]), { defs: defsOf(LLANOWAR) }));
    let s = board(r.state, 0, ['Llanowar Elves']);
    s = nextOwnMain(s, 0);
    expect(priorityOf(s).options.filter((o) => o.kind === 'activate')).toEqual([]);
  });
});

describe('Prodigal Pyromancer', () => {
  it('taps to deal 1 damage to the opponent', () => {
    const r = start(twoPlayerConfig(deck([[PYROMANCER, 40]]), deck([[FOREST, 40]]), { defs: defsOf(PYROMANCER) }));
    let s = board(r.state, 0, ['Prodigal Pyromancer']);
    s = nextOwnMain(s, 0);
    const pinger = s.battlefield.find((id) => objectView(s, id).name === 'Prodigal Pyromancer')!;

    s = decide(s, { kind: 'activate', objectId: pinger, abilityIndex: 0 }).state;
    expect(s.pending!.kind).toBe('targets');

    const before = s.players[1]!.life;
    s = decide(s, { kind: 'targets', targets: [{ kind: 'player', seat: 1 }] }).state;
    expect(s.objects[pinger]!.tapped).toBe(true);

    s = passUntil(s, (x) => x.stack.length === 0);
    expect(s.players[1]!.life).toBe(before - 1);
  });
});

describe('Mogg Fanatic', () => {
  it('is already in the graveyard when its own damage resolves (CR 602.2h)', () => {
    const r = start(twoPlayerConfig(deck([[MOGG, 40]]), deck([[FOREST, 40]]), { defs: defsOf(MOGG) }));
    // sacrifice is not a {T} cost, so it works the turn it enters
    let s = board(r.state, 0, ['Mogg Fanatic']);
    const mogg = s.battlefield.find((id) => objectView(s, id).name === 'Mogg Fanatic')!;

    s = decide(s, { kind: 'activate', objectId: mogg, abilityIndex: 0 }).state;
    const before = s.players[1]!.life;
    s = decide(s, { kind: 'targets', targets: [{ kind: 'player', seat: 1 }] }).state;

    expect(s.battlefield).not.toContain(mogg);
    // a zone change mints a new ObjectId (CR 400.7), so look the card up by name
    expect(s.zones[0]!.graveyard.map((id) => objectView(s, id).name)).toEqual(['Mogg Fanatic']);
    expect(s.stack).toHaveLength(1);

    s = passUntil(s, (x) => x.stack.length === 0);
    expect(s.players[1]!.life).toBe(before - 1);
  });
});
