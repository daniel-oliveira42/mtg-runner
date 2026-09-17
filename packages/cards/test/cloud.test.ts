/**
 * The Cloud deck's cards through the engine, built from the bundle in git
 * (F6): the commander's attack, and one card for each new piece of the
 * algebra the deck needed (ADR-036).
 */
import { describe, expect, it } from 'vitest';
import { act, decide, passUntil, toAttackers } from '../../engine/test/helpers';
import { objectView, type DecisionRequest, type GameState } from '@mtg-runner/engine';
import { cast, deckCards, deckGame, nameOf, nextTurn, onField, put, resolveAll } from './deckGame';

const real = deckCards('cloud');
const game = (cards: string[], opponent?: string[]): GameState => deckGame(real, cards, opponent);
const treasures = (s: GameState) => onField(s, 'Treasure').length;

/** Seat 0 attacks seat 1 with these creatures and the game runs to the second main phase. */
function attack(s: GameState, names: string[]): GameState {
  s = toAttackers(s, 0);
  const attackers = names.flatMap((n) => onField(s, n)).map((objectId) => ({ objectId, defender: 1 }));
  s = decide(s, { kind: 'attackers', attackers }).state;
  return passUntil(s, (x) => (x.turn.step === 'main2' && x.stack.length === 0 && x.triggerBatches.length === 0 && x.pending?.kind === 'priority') || x.pending?.kind === 'optional', 200);
}

describe('Cloud, Ex-SOLDIER', () => {
  it('picks up an Equipment as it enters, then draws and makes two Treasures attacking at power 7 or more', () => {
    let s = game(['Cloud, Ex-SOLDIER', 'Colossus Hammer', 'Mountain']);
    s = put(s, 0, 'Colossus Hammer', 'battlefield');
    s = put(s, 0, 'Cloud, Ex-SOLDIER', 'battlefield');
    const hammer = onField(s, 'Colossus Hammer')[0]!;
    const cloud = onField(s, 'Cloud, Ex-SOLDIER')[0]!;
    s = passUntil(s, (x) => x.pending?.kind === 'targets' || x.pending?.kind === 'optional', 10);
    if (s.pending?.kind === 'targets') s = decide(s, { kind: 'targets', targets: [{ kind: 'object', objectId: hammer }] }).state;
    s = passUntil(s, (x) => x.pending?.kind === 'optional', 10);
    s = decide(s, { kind: 'optional', accept: true }).state;
    expect(s.objects[hammer]!.attachedTo).toBe(cloud);
    expect(objectView(s, cloud).power).toBe(14);

    s = nextTurn(s);
    const hand = s.zones[0]!.hand.length;
    s = attack(s, ['Cloud, Ex-SOLDIER']);
    expect(s.zones[0]!.hand.length).toBe(hand + 1);
    expect(treasures(s)).toBe(2);
  });
});

describe('the new pieces, on real cards', () => {
  it('The Reaver Cleaver makes a Treasure for each point of combat damage', () => {
    let s = game(['Helitrooper', 'The Reaver Cleaver', 'Plains']);
    s = put(put(s, 0, 'Helitrooper', 'battlefield'), 0, 'The Reaver Cleaver', 'battlefield');
    const cleaver = onField(s, 'The Reaver Cleaver')[0]!;
    s = act(s, { type: 'manual.attach', seat: 0, objectId: cleaver, to: onField(s, 'Helitrooper')[0]! }).state;
    s = nextTurn(s);
    s = attack(s, ['Helitrooper']);
    expect(treasures(s)).toBe(2);
  });

  it('Professional Face-Breaker makes one Treasure however many creatures connect', () => {
    let s = game(['Professional Face-Breaker', 'Helitrooper', 'Plains']);
    s = put(put(s, 0, 'Professional Face-Breaker', 'battlefield'), 0, 'Helitrooper', 'battlefield');
    s = nextTurn(s);
    s = attack(s, ['Professional Face-Breaker', 'Helitrooper']);
    expect(treasures(s)).toBe(1);
  });

  it("Swords to Plowshares gives the creature's controller life equal to its power", () => {
    let s = game(['Swords to Plowshares', 'Plains'], ['Tifa, Martial Artist', 'Forest']);
    s = put(s, 0, 'Plains', 'battlefield');
    s = put(s, 0, 'Swords to Plowshares', 'hand');
    s = put(s, 1, 'Tifa, Martial Artist', 'battlefield');
    const tifa = onField(s, 'Tifa, Martial Artist')[0]!;
    const life = s.players[1]!.life;
    s = cast(s, 'Swords to Plowshares');
    s = resolveAll(decide(s, { kind: 'targets', targets: [{ kind: 'object', objectId: tifa }] }).state);
    expect(onField(s, 'Tifa, Martial Artist')).toHaveLength(0);
    expect(s.players[1]!.life).toBe(life + 4);
  });

  it('Sephiroth, Fallen Hero returns from the graveyard by sacrificing a modified creature', () => {
    let s = game(['Sephiroth, Fallen Hero', 'Zack Fair', 'Plains']);
    for (let i = 0; i < 3; i++) s = put(s, 0, 'Plains', 'battlefield');
    s = put(s, 0, 'Zack Fair', 'battlefield');
    s = put(s, 0, 'Sephiroth, Fallen Hero', 'graveyard');
    const zack = onField(s, 'Zack Fair')[0]!;
    expect(s.objects[zack]!.counters['+1/+1']).toBe(1);
    const inYard = s.zones[0]!.graveyard.find((id) => nameOf(s, id) === 'Sephiroth, Fallen Hero')!;
    const p = s.pending as Extract<DecisionRequest, { kind: 'priority' }>;
    const opt = p.options.find((o) => o.kind === 'activate' && o.objectId === inYard);
    expect(opt).toBeDefined();
    s = decide(s, { kind: 'activate', objectId: inYard, abilityIndex: (opt as { abilityIndex: number }).abilityIndex }).state;
    if (s.pending?.kind === 'chooseObjects') s = decide(s, { kind: 'chooseObjects', objectIds: [zack] }).state;
    s = resolveAll(s);
    const sephiroth = onField(s, 'Sephiroth, Fallen Hero')[0]!;
    expect(s.objects[sephiroth]!.tapped).toBe(true);
    expect(onField(s, 'Zack Fair')).toHaveLength(0);
  });

  it('Barret makes a Rebel whenever an Equipment enters', () => {
    let s = game(['Barret, Avalanche Leader', 'Swiftfoot Boots', 'Plains']);
    s = put(s, 0, 'Barret, Avalanche Leader', 'battlefield');
    s = resolveAll(put(s, 0, 'Swiftfoot Boots', 'battlefield'));
    expect(onField(s, 'Rebel')).toHaveLength(1);
    expect(nameOf(s, onField(s, 'Rebel')[0]!)).toBe('Rebel');
  });

  it('Heroic Intervention saves your board from Vanquish the Horde', () => {
    let s = game(['Heroic Intervention', 'Vanquish the Horde', 'Helitrooper', 'Plains', 'Forest'], ['Helitrooper', 'Plains']);
    for (let i = 0; i < 8; i++) s = put(s, 0, 'Plains', 'battlefield');
    s = put(put(s, 0, 'Forest', 'battlefield'), 0, 'Forest', 'battlefield');
    s = put(put(s, 0, 'Helitrooper', 'battlefield'), 1, 'Helitrooper', 'battlefield');
    s = put(put(s, 0, 'Heroic Intervention', 'hand'), 0, 'Vanquish the Horde', 'hand');
    const mine = onField(s, 'Helitrooper').find((id) => s.objects[id]!.controller === 0)!;
    s = resolveAll(cast(s, 'Heroic Intervention'));
    expect(objectView(s, mine).keywords).toContain('indestructible');
    s = resolveAll(cast(s, 'Vanquish the Horde'));
    expect(onField(s, 'Helitrooper')).toEqual([mine]);
  });
});

describe('modal spells (ADR-042)', () => {
  it('Austere Command destroys exactly the two chosen groups', () => {
    let s = game(['Austere Command', 'Plains'], ['Colossus Hammer', 'Professor Hojo', 'Tifa, Martial Artist', 'Plains']);
    for (let i = 0; i < 6; i++) s = put(s, 0, 'Plains', 'battlefield');
    for (const name of ['Colossus Hammer', 'Professor Hojo', 'Tifa, Martial Artist']) s = put(s, 1, name, 'battlefield');
    s = cast(put(s, 0, 'Austere Command', 'hand'), 'Austere Command');
    expect(s.pending).toMatchObject({ kind: 'chooseModes', min: 2, max: 2 });
    // artifacts, and creatures with mana value 3 or less
    s = resolveAll(decide(s, { kind: 'chooseModes', modes: [0, 2] }).state);
    expect(onField(s, 'Colossus Hammer')).toHaveLength(0);
    expect(onField(s, 'Professor Hojo')).toHaveLength(0);
    expect(onField(s, 'Tifa, Martial Artist')).toHaveLength(1);
  });
});
