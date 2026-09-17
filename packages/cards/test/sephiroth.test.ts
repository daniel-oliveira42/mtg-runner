/**
 * The Sephiroth deck's cards through the engine, built from the bundle in git
 * (F6): the commander turning into the One-Winged Angel on the fourth death,
 * and the aristocrats pieces around it (ADR-037).
 */
import { describe, expect, it } from 'vitest';
import { act, decide, passUntil, toAttackers } from '../../engine/test/helpers';
import { objectView, type DecisionRequest, type GameState } from '@mtg-runner/engine';
import { cast, deckCards, deckGame, nameOf, nextTurn, onField, put, resolveAll } from './deckGame';

const real = deckCards('sephiroth');
const game = (cards: string[], opponent: string[] = ['Swamp']): GameState => deckGame(real, cards, opponent);
/** Every trigger and spell resolved, declining "you may"s. */
const settle = (s: GameState) => passUntil(s, (x) => x.stack.length === 0 && x.triggerBatches.length === 0 && x.pending?.kind === 'priority', 200);
const kill = (s: GameState, id: number) => settle(act(s, { type: 'manual.moveCard', seat: s.objects[id]!.controller, objectId: id, to: 'graveyard' }).state);

describe('Sephiroth, Fabled SOLDIER', () => {
  it('drains on each death and transforms on the fourth, leaving the Super Nova emblem', () => {
    let s = game(['Sephiroth, Fabled SOLDIER', 'Swamp'], ['Viscera Seer', 'Swamp']);
    s = settle(put(s, 0, 'Sephiroth, Fabled SOLDIER', 'battlefield'));
    // not transformed yet: must not carry the back face's flying (regression, keywords used to leak across faces)
    expect(objectView(s, onField(s, 'Sephiroth, Fabled SOLDIER')[0]!).keywords).not.toContain('flying');
    for (let i = 0; i < 4; i++) s = put(s, 1, 'Viscera Seer', 'battlefield');
    const life = s.players[1]!.life;
    const seers = onField(s, 'Viscera Seer');
    for (const id of seers.slice(0, 3)) s = kill(s, id);
    expect(s.players[1]!.life).toBe(life - 3);
    expect(onField(s, 'Sephiroth, One-Winged Angel')).toHaveLength(0);
    s = kill(s, seers[3]!);
    const angel = onField(s, 'Sephiroth, One-Winged Angel')[0]!;
    expect(angel).toBeDefined();
    expect(objectView(s, angel).keywords).toContain('flying');
    expect(s.emblems.map((e) => e.name)).toContain('Super Nova');
    expect(s.players[1]!.life).toBe(life - 4);
  });

  it('the One-Winged Angel sacrifices any number of other creatures when it attacks and draws that many', () => {
    let s = game(['Sephiroth, Fabled SOLDIER', 'Carrion Feeder', 'Swamp']);
    s = settle(put(s, 0, 'Sephiroth, Fabled SOLDIER', 'battlefield'));
    const seph = onField(s, 'Sephiroth, Fabled SOLDIER')[0]!;
    s = act(s, { type: 'manual.transform', seat: 0, objectId: seph }).state;
    for (let i = 0; i < 3; i++) s = put(s, 0, 'Carrion Feeder', 'battlefield');
    s = nextTurn(s);
    const hand = s.zones[0]!.hand.length;
    s = toAttackers(s, 0);
    s = decide(s, { kind: 'attackers', attackers: [{ objectId: onField(s, 'Sephiroth, One-Winged Angel')[0]!, defender: 1 }] }).state;
    s = passUntil(s, (x) => x.pending?.kind === 'chooseObjects', 20);
    const p = s.pending as Extract<DecisionRequest, { kind: 'chooseObjects' }>;
    expect(p.min).toBe(0);
    s = decide(s, { kind: 'chooseObjects', objectIds: p.candidates.slice(0, 2) }).state;
    expect(onField(s, 'Carrion Feeder')).toHaveLength(1);
    expect(s.zones[0]!.hand.length).toBe(hand + 2);
  });
});

describe('the aristocrats, on real cards', () => {
  it('Grave Pact makes each other player sacrifice when your creature dies', () => {
    let s = game(['Grave Pact', 'Carrion Feeder', 'Swamp'], ['Viscera Seer', 'Swamp']);
    s = put(put(s, 0, 'Grave Pact', 'battlefield'), 0, 'Carrion Feeder', 'battlefield');
    s = put(s, 1, 'Viscera Seer', 'battlefield');
    s = kill(s, onField(s, 'Carrion Feeder')[0]!);
    expect(onField(s, 'Viscera Seer')).toHaveLength(0);
  });

  it('Fleshbag Marauder makes every player sacrifice, itself allowed', () => {
    let s = game(['Fleshbag Marauder', 'Swamp'], ['Viscera Seer', 'Swamp']);
    s = put(s, 1, 'Viscera Seer', 'battlefield');
    s = settle(put(s, 0, 'Fleshbag Marauder', 'battlefield'));
    expect(onField(s, 'Fleshbag Marauder')).toHaveLength(0);
    expect(onField(s, 'Viscera Seer')).toHaveLength(0);
  });

  it('The Meathook Massacre gives -X/-X for the X it was cast with', () => {
    let s = game(['The Meathook Massacre', 'Swamp'], ['Viscera Seer', 'Swamp']);
    for (let i = 0; i < 3; i++) s = put(s, 0, 'Swamp', 'battlefield');
    s = put(put(s, 1, 'Viscera Seer', 'battlefield'), 0, 'The Meathook Massacre', 'hand');
    const life = s.players[0]!.life;
    s = cast(s, 'The Meathook Massacre');
    s = decide(s, { kind: 'chooseX', x: 1 }).state;
    s = settle(s);
    expect(onField(s, 'Viscera Seer')).toHaveLength(0);
    // an opponent's creature died: you gain 1
    expect(s.players[0]!.life).toBe(life + 1);
  });

  it('Feed the Swarm costs life equal to the mana value it destroys', () => {
    let s = game(['Feed the Swarm', 'Swamp'], ['Bitterblossom', 'Swamp']);
    for (let i = 0; i < 2; i++) s = put(s, 0, 'Swamp', 'battlefield');
    s = put(put(s, 1, 'Bitterblossom', 'battlefield'), 0, 'Feed the Swarm', 'hand');
    const target = onField(s, 'Bitterblossom')[0]!;
    const life = s.players[0]!.life;
    s = cast(s, 'Feed the Swarm');
    s = resolveAll(decide(s, { kind: 'targets', targets: [{ kind: 'object', objectId: target }] }).state);
    expect(onField(s, 'Bitterblossom')).toHaveLength(0);
    expect(s.players[0]!.life).toBe(life - 2);
  });

  it('Malakir Rebirth can be played as Malakir Mire, entering tapped', () => {
    let s = game(['Malakir Rebirth', 'Swamp']);
    s = put(s, 0, 'Malakir Rebirth', 'hand');
    const p = s.pending as Extract<DecisionRequest, { kind: 'priority' }>;
    const land = p.options.find((o) => o.kind === 'playLand' && o.faceIndex === 1) as { objectId: number } | undefined;
    expect(land).toBeDefined();
    s = decide(s, { kind: 'playLand', objectId: land!.objectId, faceIndex: 1 }).state;
    const mire = onField(s, 'Malakir Mire')[0]!;
    expect(s.objects[mire]!.tapped).toBe(true);
    expect(nameOf(s, mire)).toBe('Malakir Mire');
  });

  it('Liliana, Dreadhorde General draws when your creature dies and makes Zombies', () => {
    let s = game(['Liliana, Dreadhorde General', 'Carrion Feeder', 'Swamp']);
    s = put(put(s, 0, 'Liliana, Dreadhorde General', 'battlefield'), 0, 'Carrion Feeder', 'battlefield');
    const liliana = onField(s, 'Liliana, Dreadhorde General')[0]!;
    expect(s.objects[liliana]!.counters.loyalty).toBe(6);
    const hand = s.zones[0]!.hand.length;
    s = kill(s, onField(s, 'Carrion Feeder')[0]!);
    expect(s.zones[0]!.hand.length).toBe(hand + 1);
    s = resolveAll(decide(s, { kind: 'activate', objectId: liliana, abilityIndex: 1 }).state);
    expect(onField(s, 'Zombie')).toHaveLength(1);
    expect(objectView(s, onField(s, 'Zombie')[0]!).power).toBe(2);
  });
});

describe('modal spells (ADR-042)', () => {
  it("Sheoldred's Edict takes the chosen kind of permanent: a creature token, not the nontoken creature", () => {
    let s = game(["Sheoldred's Edict", 'Swamp'], ['Nine-Lives Familiar', 'Swamp']);
    for (let i = 0; i < 3; i++) s = put(s, 0, 'Swamp', 'battlefield');
    s = put(s, 1, 'Nine-Lives Familiar', 'battlefield');
    s = act(s, { type: 'manual.createToken', seat: 1, token: { name: 'Zombie', colors: ['B'], types: ['Creature'], subtypes: ['Zombie'], keywords: [], power: 2, toughness: 2 } }).state;
    s = cast(put(s, 0, "Sheoldred's Edict", 'hand'), "Sheoldred's Edict");
    expect((s.pending as Extract<DecisionRequest, { kind: 'chooseModes' }>).modes.map((m) => m.legal)).toEqual([true, true, true]);
    s = settle(decide(s, { kind: 'chooseModes', modes: [1] }).state);
    expect(onField(s, 'Zombie')).toHaveLength(0);
    expect(onField(s, 'Nine-Lives Familiar')).toHaveLength(1);
  });
});
