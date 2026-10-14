/**
 * ADR-037, the pieces the Sephiroth deck needed: "you may sacrifice any number
 * of other creatures", an edict that leaves its own source out, "-X/-X" scaled
 * by an amount, and a permanent's triggered ability reading the X it was cast
 * with.
 */
import { describe, expect, it } from 'vitest';
import { act, decide, passUntil, place, start, twoPlayerConfig } from './helpers';
import { fixtures, objectView, type Ability, type CardDefinition, type DecisionRequest, type GameState } from '@mtg-runner/engine';

const { deck, SWAMP, FOREST, TEST_BEAR } = fixtures;

function creature(id: string, name: string, abilities: Ability[], manaCost = '{1}{B}', pt: [number, number] = [2, 2]): CardDefinition {
  const f = TEST_BEAR.faces[0]!;
  return { ...TEST_BEAR, oracleId: id, name, faces: [{ ...f, name, manaCost, colors: ['B'], power: pt[0], toughness: pt[1], script: { abilities } }] };
}

/** "When this enters, sacrifice any number of other creatures, then draw that many cards." */
const FEASTER = creature('test-feaster', 'Test Feaster', [
  {
    kind: 'triggered',
    trigger: { on: 'entersBattlefield', which: 'self' },
    effect: {
      op: 'sequence',
      effects: [
        { op: 'sacrifice', player: 'controller', what: { types: ['Creature'], controller: 'you', excludeSelf: true }, count: 99, upTo: true },
        { op: 'draw', player: 'controller', count: 'chosenCount' },
      ],
    },
  },
]);
/** "{X}{B}: When this enters, each creature gets -X/-X until end of turn." */
const WITHER = creature('test-wither', 'Test Wither', [{ kind: 'triggered', trigger: { on: 'entersBattlefield', which: 'self' }, effect: { op: 'pump', what: { each: { types: ['Creature'] } }, power: -1, toughness: -1, scale: 'x' } }], '{X}{B}', [4, 4]);

const DEFS = [...fixtures.ALL_FIXTURES, FEASTER, WITHER];
const onField = (s: GameState, name: string) => s.battlefield.filter((id) => objectView(s, id).name === name);

function game(mine: CardDefinition[]): GameState {
  const d = deck(mine.map((c) => [c, Math.floor(40 / mine.length)] as [CardDefinition, number]));
  const r = start(twoPlayerConfig(d, deck([[FOREST, 40]]), { defs: DEFS }));
  return passUntil(r.state, (x) => x.turn.active === 0 && x.turn.step === 'main1' && x.pending?.kind === 'priority');
}

describe('sacrifice any number', () => {
  it('asks for zero or more, never the source, and draws that many', () => {
    let s = game([SWAMP, FEASTER, TEST_BEAR]);
    s = place(place(place(s, 0, 'Test Bear'), 0, 'Test Bear'), 0, 'Test Bear');
    const hand = s.zones[0]!.hand.length;
    s = place(s, 0, 'Test Feaster');
    s = passUntil(s, (x) => x.pending?.kind === 'chooseObjects', 10);
    const p = s.pending as Extract<DecisionRequest, { kind: 'chooseObjects' }>;
    expect(p.min).toBe(0);
    expect(p.max).toBe(3);
    expect(p.candidates).not.toContain(onField(s, 'Test Feaster')[0]);
    s = decide(s, { kind: 'chooseObjects', objectIds: p.candidates.slice(0, 2) }).state;
    expect(onField(s, 'Test Bear')).toHaveLength(1);
    expect(s.zones[0]!.hand.length).toBe(hand + 2);
  });

  it('choosing none sacrifices and draws nothing', () => {
    let s = game([SWAMP, FEASTER, TEST_BEAR]);
    s = place(s, 0, 'Test Bear');
    const hand = s.zones[0]!.hand.length;
    s = place(s, 0, 'Test Feaster');
    s = passUntil(s, (x) => x.pending?.kind === 'chooseObjects', 10);
    s = decide(s, { kind: 'chooseObjects', objectIds: [] }).state;
    expect(onField(s, 'Test Bear')).toHaveLength(1);
    expect(s.zones[0]!.hand.length).toBe(hand);
  });
});

describe('-X/-X from a permanent that was cast with X', () => {
  it('the enters trigger reads the X paid', () => {
    let s = game([SWAMP, WITHER, TEST_BEAR]);
    for (let i = 0; i < 3; i++) s = place(s, 0, 'Swamp');
    s = place(place(s, 0, 'Test Bear'), 0, 'Test Bear');
    const z = s.zones[0]!;
    const wither = [...z.hand, ...z.library].find((id) => objectView(s, id).name === 'Test Wither')!;
    if (!z.hand.includes(wither)) s = act(fixtures.showTo(s, 0, wither), { type: 'manual.moveCard', seat: 0, objectId: wither, to: 'hand' }).state;
    const card = s.zones[0]!.hand.find((id) => objectView(s, id).name === 'Test Wither')!;
    s = decide(s, { kind: 'cast', objectId: card }).state;
    expect(s.pending?.kind).toBe('chooseX');
    s = decide(s, { kind: 'chooseX', x: 2 }).state;
    s = passUntil(s, (x) => x.stack.length === 0 && x.triggerBatches.length === 0 && x.pending?.kind === 'priority' && onField(x, 'Test Wither').length === 1, 20);
    // the bears (2/2) die to -2/-2; the 4/4 that made it survives as a 2/2
    expect(onField(s, 'Test Bear')).toHaveLength(0);
    const w = onField(s, 'Test Wither')[0]!;
    expect(objectView(s, w).power).toBe(2);
    expect(s.objects[w]!.xPaid).toBe(2);
  });
});
