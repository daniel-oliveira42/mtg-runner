/**
 * Modal spells (ADR-042): composing the chosen modes (target indices shifted,
 * nested scripts untouched), the script checks, when a modal spell is offered,
 * the `chooseModes` decision (CR 601.2b — before X, before targets; CR 700.2a:
 * a mode with no legal target can't be chosen; CR 700.2d: no mode twice), the
 * resolution in printed order under the usual fizzle rule, `maxIf`, and the
 * "target player or planeswalker" spec Boros Charm needed.
 */
import { describe, expect, it } from 'vitest';
import { act, atStep, decide, passUntil, place, start, twoPlayerConfig } from './helpers';
import {
  apply,
  composeModes,
  fixtures,
  legalTargets,
  mapTargetRefs,
  objectView,
  project,
  unsupportedScriptFeatures,
  type Ability,
  type CardDefinition,
  type DecisionRequest,
  type Effect,
  type FaceScript,
  type GameEvent,
  type GameState,
  type Seat,
  type SpellModes,
} from '@mtg-runner/engine';

const { deck, FOREST, MOUNTAIN, PLAINS, SWAMP, TEST_BEAR, TEST_OBELISK, TEST_WALKER, TEST_TRIAD_CHARM, TEST_TWIN_COMMAND, TEST_OMEN_SWEEP, TEST_COMMAND_WILL, TEST_COMMANDER_X } =
  fixtures;

type ModesRequest = Extract<DecisionRequest, { kind: 'chooseModes' }>;
type TargetsRequest = Extract<DecisionRequest, { kind: 'targets' }>;

const modesOf = (def: CardDefinition): SpellModes => (def.faces[0]!.script!.abilities[0] as Extract<Ability, { modes: SpellModes }>).modes;

function withScript(base: CardDefinition, id: string, name: string, script: FaceScript, extra: Partial<CardDefinition['faces'][number]> = {}): CardDefinition {
  return { ...base, oracleId: id, name, faces: [{ ...base.faces[0]!, name, script, ...extra }] };
}

/** "Choose two — • Destroy target artifact. • Target creature gets -1/-1 until end of turn. • Each opponent loses 2 life." */
const PICKY = withScript(TEST_TWIN_COMMAND, 'test-picky-command', 'Test Picky Command', {
  abilities: [
    {
      kind: 'spell',
      modes: {
        min: 2,
        max: 2,
        list: [
          { label: 'destrua um artefato', targets: [{ kind: 'object', selector: { types: ['Artifact'] } }], effect: { op: 'destroy', what: { target: 0 } } },
          { label: '-1/-1', targets: [{ kind: 'object', selector: { types: ['Creature'] } }], effect: { op: 'pump', what: { target: 0 }, power: -1, toughness: -1 } },
          { label: 'oponentes perdem 2', effect: { op: 'loseLife', player: 'opponents', amount: 2 } },
        ],
      },
    },
  ],
});
const HEX_WALKER = withScript(TEST_WALKER, 'test-veiled-queen', 'Test Veiled Queen', TEST_WALKER.faces[0]!.script!, { keywords: ['hexproof'] });

const DEFS = [...fixtures.ALL_FIXTURES, PICKY, HEX_WALKER];
const MINE = deck([
  [MOUNTAIN, 9],
  [SWAMP, 9],
  [PLAINS, 9],
  [FOREST, 8],
  [TEST_TRIAD_CHARM, 1],
  [TEST_TWIN_COMMAND, 1],
  [TEST_OMEN_SWEEP, 1],
  [TEST_COMMAND_WILL, 1],
  [PICKY, 1],
]);
const THEIRS = deck([
  [FOREST, 20],
  [TEST_BEAR, 8],
  [TEST_OBELISK, 6],
  [TEST_WALKER, 3],
  [HEX_WALKER, 3],
]);

const game = (): GameState => start(twoPlayerConfig(MINE, THEIRS, { defs: DEFS })).state;
const named = (s: GameState, ids: number[], name: string) => ids.find((id) => objectView(s, id).name === name);
const onField = (s: GameState, name: string) => named(s, s.battlefield, name);

/** Test setup: `name` from the seat's library into its hand, unless it's there already. */
function toHand(s: GameState, seat: Seat, name: string): GameState {
  if (named(s, s.zones[seat]!.hand, name) !== undefined) return s;
  const id = named(s, s.zones[seat]!.library, name);
  if (id === undefined) throw new Error(`${name} not in the library of seat ${seat}`);
  return act(fixtures.showTo(s, seat, id), { type: 'manual.moveCard', seat, objectId: id, to: 'hand' }).state;
}

/** Seat 0 in its first main phase with `spell` in hand and `lands` of `land` on the battlefield. */
function ready(spell: string, land: string, lands: number): GameState {
  let s = toHand(game(), 0, spell);
  for (let i = 0; i < lands; i++) s = place(s, 0, land);
  return passUntil(s, atStep(0, 'main1'));
}

const cast = (s: GameState, name: string) => decide(s, { kind: 'cast', objectId: named(s, s.zones[0]!.hand, name)! });
const castOption = (s: GameState, name: string) => {
  const id = named(s, s.zones[0]!.hand, name);
  return s.pending?.kind === 'priority' ? s.pending.options.find((o) => o.kind === 'cast' && o.objectId === id) : undefined;
};

/** Passes priority until the stack is empty, keeping every event on the way. */
function passCollect(state: GameState): { state: GameState; events: GameEvent[] } {
  let s = state;
  const events: GameEvent[] = [];
  for (let i = 0; i < 20 && s.stack.length > 0; i++) {
    const r = decide(s, { kind: 'pass' });
    events.push(...r.steps.map((st) => st.event));
    s = r.state;
  }
  return { state: s, events };
}

describe('composeModes / mapTargetRefs', () => {
  it('one mode is its own bare effect and its own targets', () => {
    const modes = modesOf(TEST_TWIN_COMMAND);
    const one = composeModes(modes, [2]);
    expect(one.effect).toBe(modes.list[2]!.effect);
    expect(one.targets).toEqual(modes.list[2]!.targets);
    expect(one.labels).toEqual(['-1/-1']);
  });

  it("two modes: targets one after another, the later mode's refs shifted past the earlier's — controllerOf, Amounts and targetIs too", () => {
    const modes = modesOf(TEST_TWIN_COMMAND);
    const composed = composeModes(modes, [0, 1]);
    expect(composed.targets).toEqual([{ kind: 'any' }, { kind: 'object', selector: { types: ['Artifact'] } }]);
    expect(composed.labels).toEqual(['2 de dano', 'destrua um artefato']);
    expect(composed.effect).toEqual({
      op: 'sequence',
      effects: [
        { op: 'dealDamage', amount: 2, to: { target: 0 } },
        {
          op: 'sequence',
          effects: [
            { op: 'gainLife', player: { controllerOf: 1 }, amount: { manaValueOf: { target: 1 } } },
            { op: 'destroy', what: { target: 1 } },
          ],
        },
      ],
    });
    const later = composeModes(modes, [1, 2]).effect as Extract<Effect, { op: 'sequence' }>;
    expect(later.effects[1]).toEqual({
      op: 'conditional',
      if: { kind: 'targetIs', target: 1, selector: { tapped: true } },
      then: { op: 'pump', what: { target: 1 }, power: -2, toughness: -2 },
      else: { op: 'pump', what: { target: 1 }, power: -1, toughness: -1 },
    });
  });

  it('never touches the target refs of a token or emblem script — those are that object’s own', () => {
    const tokenScript: FaceScript = {
      abilities: [{ kind: 'activated', cost: { tap: true }, targets: [{ kind: 'any' }], effect: { op: 'dealDamage', amount: 1, to: { target: 0 } } }],
    };
    const e: Effect = {
      op: 'sequence',
      effects: [
        { op: 'createToken', player: { target: 0 }, count: 1, token: { name: 'Test Imp', colors: [], types: ['Creature'], subtypes: [], keywords: [], script: tokenScript } },
        { op: 'createEmblem', name: 'Test Emblem', text: '', script: tokenScript },
      ],
    };
    const shifted = mapTargetRefs(e, (t) => t + 5) as Extract<Effect, { op: 'sequence' }>;
    const [token, emblem] = shifted.effects as [Extract<Effect, { op: 'createToken' }>, Extract<Effect, { op: 'createEmblem' }>];
    expect(token.player).toEqual({ target: 5 });
    expect(token.token.script).toBe(tokenScript);
    expect(emblem.script).toBe(tokenScript);
  });

  it('an identity mapping rebuilds every fixture mode unchanged', () => {
    for (const def of [TEST_TRIAD_CHARM, TEST_TWIN_COMMAND, TEST_OMEN_SWEEP, TEST_COMMAND_WILL]) {
      for (const mode of modesOf(def).list) expect(mapTargetRefs(mode.effect, (t) => t)).toEqual(mode.effect);
    }
  });
});

describe('unsupportedScriptFeatures — modal spells', () => {
  const spell = (modes: SpellModes, extra: object = {}): FaceScript => ({ abilities: [{ kind: 'spell', modes, ...extra } as Ability] });
  const gain = (label: string) => ({ label, effect: { op: 'gainLife', player: 'controller', amount: 1 } as Effect });

  it('accepts the fixtures', () => {
    for (const def of [TEST_TRIAD_CHARM, TEST_TWIN_COMMAND, TEST_OMEN_SWEEP, TEST_COMMAND_WILL, PICKY]) expect(unsupportedScriptFeatures(def.faces[0]!.script!)).toEqual([]);
  });

  it.each([
    ['a single mode', spell({ min: 1, max: 1, list: [gain('a')] })],
    ['min 0', spell({ min: 0, max: 1, list: [gain('a'), gain('b')] })],
    ['max above the modes', spell({ min: 1, max: 3, list: [gain('a'), gain('b')] })],
    ['min above max', spell({ min: 2, max: 1, list: [gain('a'), gain('b')] })],
    ['a blank label', spell({ min: 1, max: 1, list: [gain('a'), gain(' ')] })],
    ['a repeated label', spell({ min: 1, max: 1, list: [gain('a'), gain('a')] })],
    ['an effect next to the modes', spell({ min: 1, max: 1, list: [gain('a'), gain('b')] }, { effect: gain('c').effect })],
    ['a target the mode does not have', spell({ min: 1, max: 1, list: [gain('a'), { label: 'b', effect: { op: 'destroy', what: { target: 0 } } }] })],
    ['maxIf that does not raise max', spell({ min: 1, max: 2, maxIf: { condition: { kind: 'yourTurn' }, max: 2 }, list: [gain('a'), gain('b')] })],
  ])('refuses %s', (_, script) => {
    expect(unsupportedScriptFeatures(script)).not.toEqual([]);
  });
});

describe('offering a modal spell', () => {
  it('only while at least `min` of its modes can be chosen (CR 700.2a)', () => {
    let s = ready('Test Picky Command', 'Swamp', 3);
    // no artifact, no creature: only "each opponent loses 2" can be chosen, and it must choose two
    expect(castOption(s, 'Test Picky Command')).toBeUndefined();
    s = place(s, 1, 'Test Bear');
    expect(castOption(s, 'Test Picky Command')).toMatchObject({ kind: 'cast', needsTargets: true });
  });

  it('needsTargets says whether any choosable mode targets', () => {
    let s = toHand(ready('Test Omen Sweep', 'Plains', 2), 0, 'Test Triad Charm');
    s = place(s, 0, 'Mountain');
    expect(castOption(s, 'Test Omen Sweep')).toMatchObject({ needsTargets: false });
    expect(castOption(s, 'Test Triad Charm')).toMatchObject({ needsTargets: true });
  });
});

describe('casting a modal spell — the chooseModes decision', () => {
  it('order is priority → chooseModes → chooseX → targets, and the modes reach the stack and the log', () => {
    const s = ready('Test Triad Charm', 'Mountain', 3);
    const asked = cast(s, 'Test Triad Charm');
    const p = asked.pending as ModesRequest;
    expect(p.kind).toBe('chooseModes');
    expect([p.min, p.max]).toEqual([1, 1]);
    // no creature anywhere: +2/+2 has no legal target
    expect(p.modes).toEqual([
      { label: 'X de dano', legal: true },
      { label: 'ganhe 3 de vida', legal: true },
      { label: '+2/+2', legal: false },
    ]);

    const x = decide(asked.state, { kind: 'chooseModes', modes: [0] });
    expect(x.pending!.kind).toBe('chooseX');
    const targeting = decide(x.state, { kind: 'chooseX', x: 2 });
    const tp = targeting.pending as TargetsRequest;
    expect(tp.kind).toBe('targets');
    expect(tp.specs).toEqual([{ kind: 'playerOrPlaneswalker' }]);
    expect(tp.context.kind === 'cast' && tp.context.modes).toEqual([0]);
    expect(tp.context.effect).toEqual({ op: 'dealDamage', amount: 'x', to: { target: 0 } });

    const cast2 = decide(targeting.state, { kind: 'targets', targets: [{ kind: 'player', seat: 1 }] });
    const item = cast2.state.stack[0]!;
    expect(item.modes).toEqual([0]);
    expect(item.description).toBe('X de dano');
    expect(item.targetSpecs).toEqual([{ kind: 'playerOrPlaneswalker' }]);
    const event = cast2.steps.map((st) => st.event).find((e) => e.type === 'spellCast');
    expect(event?.type === 'spellCast' && event.modeLabels).toEqual(['X de dano']);

    const resolved = passUntil(cast2.state, (y) => y.stack.length === 0);
    expect(resolved.players[1]!.life).toBe(18);
  });

  it('a mode without targets skips the targets decision', () => {
    const s = ready('Test Triad Charm', 'Mountain', 1);
    const x = decide(cast(s, 'Test Triad Charm').state, { kind: 'chooseModes', modes: [1] });
    const onStack = decide(x.state, { kind: 'chooseX', x: 0 });
    expect(onStack.pending!.kind).toBe('priority');
    expect(onStack.state.stack).toHaveLength(1);
    expect(passUntil(onStack.state, (y) => y.stack.length === 0).players[0]!.life).toBe(23);
  });

  it('one or more modes, no X and no targets: straight onto the stack, resolved in printed order', () => {
    let s = ready('Test Omen Sweep', 'Plains', 2);
    s = place(place(s, 1, 'Test Obelisk'), 1, 'Test Bear');
    const asked = cast(s, 'Test Omen Sweep');
    expect(asked.pending).toMatchObject({ kind: 'chooseModes', min: 1, max: 3 });
    const onStack = decide(asked.state, { kind: 'chooseModes', modes: [0, 2] });
    expect(onStack.pending!.kind).toBe('priority');
    expect(onStack.state.stack[0]!.description).toBe('destrua os artefatos + cada jogador ganha 2');
    const done = passUntil(onStack.state, (y) => y.stack.length === 0);
    expect(onField(done, 'Test Obelisk')).toBeUndefined();
    expect(onField(done, 'Test Bear')).toBeDefined();
    expect([done.players[0]!.life, done.players[1]!.life]).toEqual([22, 22]);
  });

  it('refuses anything but legal modes, each once, in printed order, between min and max — atomically', () => {
    const triad = cast(ready('Test Triad Charm', 'Mountain', 3), 'Test Triad Charm').state;
    for (const modes of [[], [2], [0, 1], [9], [-1], [0.5]]) {
      const r = apply(triad, { type: 'decide', seat: 0, decisionId: triad.pending!.id, choice: { kind: 'chooseModes', modes } });
      expect(r.error, JSON.stringify(modes)).toBeDefined();
      expect(r.state).toBe(triad);
    }
    const wrongKind = apply(triad, { type: 'decide', seat: 0, decisionId: triad.pending!.id, choice: { kind: 'chooseX', x: 0 } });
    expect(wrongKind.error).toBeDefined();

    const twin = cast(place(ready('Test Twin Command', 'Swamp', 3), 1, 'Test Bear'), 'Test Twin Command').state;
    for (const modes of [[1, 1], [3, 0], [0]]) {
      const r = apply(twin, { type: 'decide', seat: 0, decisionId: twin.pending!.id, choice: { kind: 'chooseModes', modes } });
      expect(r.error, JSON.stringify(modes)).toBeDefined();
      expect(r.state).toBe(twin);
    }
  });

  it('cancel — from chooseModes, or from targets after the modes — goes back to priority with nothing paid', () => {
    const s = ready('Test Triad Charm', 'Mountain', 3);
    const id = named(s, s.zones[0]!.hand, 'Test Triad Charm')!;
    const untapped = (st: GameState) => st.battlefield.every((o) => !st.objects[o]!.tapped);

    const fromModes = decide(cast(s, 'Test Triad Charm').state, { kind: 'cancel' });
    expect(fromModes.pending!.kind).toBe('priority');
    expect(fromModes.state.zones[0]!.hand).toContain(id);

    let r = decide(cast(s, 'Test Triad Charm').state, { kind: 'chooseModes', modes: [0] });
    r = decide(r.state, { kind: 'chooseX', x: 1 });
    const fromTargets = decide(r.state, { kind: 'cancel' });
    expect(fromTargets.pending!.kind).toBe('priority');
    expect(fromTargets.state.zones[0]!.hand).toContain(id);
    expect(fromTargets.state.stack).toHaveLength(0);
    expect(untapped(fromTargets.state)).toBe(true);
  });

  it('a manual action while modes are being chosen cancels the cast back to priority', () => {
    const asked = cast(ready('Test Triad Charm', 'Mountain', 3), 'Test Triad Charm').state;
    const r = act(asked, { type: 'manual.adjustLife', seat: 0, player: 0, delta: 1 });
    expect(r.pending!.kind).toBe('priority');
    expect(named(r.state, r.state.zones[0]!.hand, 'Test Triad Charm')).toBeDefined();
  });

  it('only the deciding seat sees the modes', () => {
    const asked = cast(ready('Test Triad Charm', 'Mountain', 3), 'Test Triad Charm').state;
    expect(project(asked, 0).pending).toEqual(asked.pending);
    expect(project(asked, 1).pending).toEqual({ id: asked.pending!.id, seat: 0, kind: 'chooseModes' });
  });
});

describe('resolving the chosen modes', () => {
  it('each mode against its own targets', () => {
    const s = place(ready('Test Twin Command', 'Swamp', 3), 1, 'Test Bear');
    const bear = onField(s, 'Test Bear')!;
    let r = decide(cast(s, 'Test Twin Command').state, { kind: 'chooseModes', modes: [0, 2] });
    expect((r.pending as TargetsRequest).specs).toEqual([{ kind: 'any' }, { kind: 'object', selector: { types: ['Creature'] } }]);
    r = decide(r.state, { kind: 'targets', targets: [{ kind: 'player', seat: 1 }, { kind: 'object', objectId: bear }] });
    const done = passUntil(r.state, (y) => y.stack.length === 0);
    expect(done.players[1]!.life).toBe(18);
    expect([objectView(done, bear).power, objectView(done, bear).toughness]).toEqual([1, 1]);
  });

  it('a later mode reads its own target through controllerOf and manaValueOf', () => {
    const s = place(ready('Test Twin Command', 'Swamp', 3), 1, 'Test Obelisk');
    const obelisk = onField(s, 'Test Obelisk')!;
    let r = decide(cast(s, 'Test Twin Command').state, { kind: 'chooseModes', modes: [0, 1] });
    r = decide(r.state, { kind: 'targets', targets: [{ kind: 'player', seat: 1 }, { kind: 'object', objectId: obelisk }] });
    const done = passUntil(r.state, (y) => y.stack.length === 0);
    // 2 damage, then the artifact's controller gains its mana value (1)
    expect(done.players[1]!.life).toBe(19);
    expect(onField(done, 'Test Obelisk')).toBeUndefined();
  });

  it("a later mode's targetIs condition looks at its own target", () => {
    let s = place(place(ready('Test Twin Command', 'Swamp', 3), 1, 'Test Obelisk'), 1, 'Test Bear');
    const bear = onField(s, 'Test Bear')!;
    s = act(s, { type: 'manual.tap', seat: 1, objectId: bear, tapped: true }).state;
    let r = decide(cast(s, 'Test Twin Command').state, { kind: 'chooseModes', modes: [1, 2] });
    r = decide(r.state, { kind: 'targets', targets: [{ kind: 'object', objectId: onField(r.state, 'Test Obelisk')! }, { kind: 'object', objectId: bear }] });
    const done = passUntil(r.state, (y) => y.stack.length === 0);
    // the bear is tapped: -2/-2 kills it
    expect(onField(done, 'Test Bear')).toBeUndefined();
  });

  it('fizzles only when every target of every chosen mode is gone (CR 608.2b)', () => {
    const s = place(ready('Test Twin Command', 'Swamp', 3), 1, 'Test Bear');
    const bear = onField(s, 'Test Bear')!;

    // CR 115.3: the same creature may be the target of both modes' "target"
    let all = decide(cast(s, 'Test Twin Command').state, { kind: 'chooseModes', modes: [0, 2] });
    all = decide(all.state, { kind: 'targets', targets: [{ kind: 'object', objectId: bear }, { kind: 'object', objectId: bear }] });
    const gone = act(all.state, { type: 'manual.moveCard', seat: 1, objectId: bear, to: 'graveyard' }).state;
    const fizzled = passCollect(gone);
    expect(fizzled.events.some((e) => e.type === 'spellFizzled')).toBe(true);

    let some = decide(cast(s, 'Test Twin Command').state, { kind: 'chooseModes', modes: [0, 2] });
    some = decide(some.state, { kind: 'targets', targets: [{ kind: 'player', seat: 1 }, { kind: 'object', objectId: bear }] });
    const partly = passCollect(act(some.state, { type: 'manual.moveCard', seat: 1, objectId: bear, to: 'graveyard' }).state);
    expect(partly.events.some((e) => e.type === 'spellFizzled')).toBe(false);
    expect(partly.state.players[1]!.life).toBe(18);
  });
});

describe('maxIf — "if you control a commander as you cast this spell, you may choose both"', () => {
  it('without a commander on the battlefield only one mode may be chosen', () => {
    const asked = cast(ready('Test Command Will', 'Forest', 2), 'Test Command Will');
    expect(asked.pending).toMatchObject({ kind: 'chooseModes', min: 1, max: 1 });
  });

  it('controlling the commander raises max, and both modes resolve', () => {
    const r = start(twoPlayerConfig(deck([[FOREST, 38], [TEST_COMMAND_WILL, 1]], [TEST_COMMANDER_X]), deck([[FOREST, 40]]), { format: 'commander' }));
    let s = toHand(r.state, 0, 'Test Command Will');
    for (let i = 0; i < 2; i++) s = place(s, 0, 'Forest');
    expect(cast(s, 'Test Command Will').pending).toMatchObject({ max: 1 }); // still in the command zone

    const commander = s.zones[0]!.command[0]!;
    s = act(s, { type: 'manual.moveCard', seat: 0, objectId: commander, to: 'battlefield' }).state;
    const asked = cast(s, 'Test Command Will');
    expect(asked.pending).toMatchObject({ kind: 'chooseModes', max: 2 });
    const done = passUntil(decide(asked.state, { kind: 'chooseModes', modes: [0, 1] }).state, (y) => y.stack.length === 0);
    const onBattlefield = onField(done, 'Test X Commander')!;
    expect(objectView(done, onBattlefield).power).toBe(2);
    expect(done.players[0]!.life).toBe(44);
  });
});

describe('target player or planeswalker', () => {
  it('players and planeswalkers, never creatures; an opponent’s hexproof planeswalker is out of reach', () => {
    let s = game();
    for (const name of ['Test Swarm Queen', 'Test Veiled Queen', 'Test Bear']) s = place(s, 1, name);
    const spec = { kind: 'playerOrPlaneswalker' } as const;
    const queen = onField(s, 'Test Swarm Queen')!;
    const veiled = onField(s, 'Test Veiled Queen')!;
    expect(legalTargets(s, spec, 0, null)).toEqual([
      { kind: 'object', objectId: queen },
      { kind: 'player', seat: 0 },
      { kind: 'player', seat: 1 },
    ]);
    expect(legalTargets(s, spec, 1, null)).toContainEqual({ kind: 'object', objectId: veiled });
  });

  it('damage to a planeswalker removes loyalty', () => {
    const s = place(ready('Test Triad Charm', 'Mountain', 3), 1, 'Test Swarm Queen');
    const queen = onField(s, 'Test Swarm Queen')!;
    let r = decide(cast(s, 'Test Triad Charm').state, { kind: 'chooseModes', modes: [0] });
    r = decide(r.state, { kind: 'chooseX', x: 2 });
    r = decide(r.state, { kind: 'targets', targets: [{ kind: 'object', objectId: queen }] });
    const done = passUntil(r.state, (y) => y.stack.length === 0);
    expect(done.objects[queen]!.counters.loyalty).toBe(1);
  });
});
