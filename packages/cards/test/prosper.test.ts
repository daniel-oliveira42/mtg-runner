/**
 * The Prosper deck's cards through the engine, built from the bundle in git
 * (F6): the commander's end-step exile and its Treasure for playing from
 * exile, and the pieces around it (ADR-038).
 */
import { describe, expect, it } from 'vitest';
import { act, decide, passUntil } from '../../engine/test/helpers';
import { TREASURE_TOKEN as TREASURE, fixtures, objectView, type DecisionRequest, type GameState } from '@mtg-runner/engine';
import { cast, deckCards, deckGame, nextTurn, onField, put, resolveAll } from './deckGame';

const real = deckCards('prosper');
const game = (cards: string[], opponent: string[] = ['Swamp']): GameState => deckGame(real, cards, opponent);
const settle = (s: GameState) => passUntil(s, (x) => x.stack.length === 0 && x.triggerBatches.length === 0 && x.pending?.kind === 'priority', 200);
const treasures = (s: GameState) => onField(s, 'Treasure').length;
const priority = (s: GameState) => s.pending as Extract<DecisionRequest, { kind: 'priority' }>;

describe('Prosper, Tome-Bound', () => {
  it('exiles the top card at end step, and playing it next turn makes a Treasure', () => {
    let s = game(['Prosper, Tome-Bound', 'Swamp', 'Mountain']);
    s = put(s, 0, 'Prosper, Tome-Bound', 'battlefield');
    // a land on top, so the exiled card is always playable
    const land = s.zones[0]!.library.find((id) => objectView(s, id).types.includes('Land'))!;
    s = act(fixtures.showTo(s, 0, land), { type: 'manual.moveCard', seat: 0, objectId: land, to: 'library', position: 'top' }).state;
    const topCard = s.objects[s.zones[0]!.library[0]!]!.cardId;
    s = passUntil(s, (x) => x.turn.step === 'end' && x.stack.length === 0 && x.triggerBatches.length === 0 && x.pending?.kind === 'priority' && x.zones[0]!.exile.length > 0, 200);
    const exiled = s.zones[0]!.exile.at(-1)!;
    expect(s.objects[exiled]!.cardId).toBe(topCard);
    expect(s.objects[exiled]!.mayPlay).toMatchObject({ seat: 0, until: 'yourNextTurn' });

    s = nextTurn(s);
    const opt = priority(s).options.find((o) => o.kind === 'playLand' && o.objectId === exiled);
    expect(opt).toBeDefined();
    s = settle(decide(s, { kind: 'playLand', objectId: exiled }).state);
    expect(treasures(s)).toBe(1);
  });
});

describe('the pieces, on real cards', () => {
  it("Sensei's Divining Top draws and goes back on top of the library", () => {
    let s = game(["Sensei's Divining Top", 'Swamp']);
    s = put(s, 0, "Sensei's Divining Top", 'battlefield');
    const top = onField(s, "Sensei's Divining Top")[0]!;
    const hand = s.zones[0]!.hand.length;
    s = resolveAll(decide(s, { kind: 'activate', objectId: top, abilityIndex: 1 }).state);
    expect(s.zones[0]!.hand.length).toBe(hand + 1);
    expect(objectView(s, s.zones[0]!.library[0]!).name).toBe("Sensei's Divining Top");
  });

  it("Nadier's Nightblade drains when a token leaves for exile, not only when it dies", () => {
    let s = game(["Nadier's Nightblade", 'Swamp']);
    s = put(s, 0, "Nadier's Nightblade", 'battlefield');
    s = act(s, { type: 'manual.createToken', seat: 0, token: { name: 'Treasure', colors: [], types: ['Artifact'], subtypes: ['Treasure'], keywords: [] } }).state;
    const life = [s.players[0]!.life, s.players[1]!.life];
    s = settle(act(s, { type: 'manual.moveCard', seat: 0, objectId: onField(s, 'Treasure')[0]!, to: 'exile' }).state);
    expect(s.players[1]!.life).toBe(life[1]! - 1);
    expect(s.players[0]!.life).toBe(life[0]! + 1);
  });

  it('Storm-Kiln Artist gets +1/+0 per artifact and makes a Treasure for an instant', () => {
    let s = game(['Storm-Kiln Artist', 'Terminate', 'Rakdos Signet', 'Swamp', 'Mountain'], ['Mirkwood Bats', 'Swamp']);
    s = put(put(s, 0, 'Storm-Kiln Artist', 'battlefield'), 0, 'Rakdos Signet', 'battlefield');
    const artist = onField(s, 'Storm-Kiln Artist')[0]!;
    expect([objectView(s, artist).power, objectView(s, artist).toughness]).toEqual([3, 2]);
    s = put(put(put(s, 0, 'Swamp', 'battlefield'), 0, 'Mountain', 'battlefield'), 0, 'Terminate', 'hand');
    s = put(s, 1, 'Mirkwood Bats', 'battlefield');
    s = cast(s, 'Terminate');
    s = decide(s, { kind: 'targets', targets: [{ kind: 'object', objectId: onField(s, 'Mirkwood Bats')[0]! }] }).state;
    s = settle(s);
    expect(onField(s, 'Mirkwood Bats')).toHaveLength(0);
    expect(treasures(s)).toBe(1);
    expect(objectView(s, artist).power).toBe(4);
  });

  it('Hex Magic exiles the hand, draws that many, and lets you play the exiled cards', () => {
    let s = game(['Hex Magic', 'Swamp', 'Mountain']);
    for (let i = 0; i < 3; i++) s = put(s, 0, 'Mountain', 'battlefield');
    s = put(s, 0, 'Hex Magic', 'hand');
    const handBefore = s.zones[0]!.hand.length;
    s = settle(cast(s, 'Hex Magic'));
    expect(s.zones[0]!.hand.length).toBe(handBefore - 1);
    const exiled = s.zones[0]!.exile;
    expect(exiled).toHaveLength(handBefore - 1);
    expect(exiled.every((id) => s.objects[id]!.mayPlay?.until === 'yourNextTurn')).toBe(true);
  });

  it('Mayhem Devil pings when a Treasure is sacrificed to pay for a spell', () => {
    let s = game(['Mayhem Devil', 'Bedevil', 'Swamp'], ['Mirkwood Bats', 'Swamp']);
    s = put(put(put(s, 0, 'Mayhem Devil', 'battlefield'), 0, 'Swamp', 'battlefield'), 0, 'Swamp', 'battlefield');
    s = act(s, { type: 'manual.createToken', seat: 0, token: TREASURE }).state;
    s = put(put(s, 1, 'Mirkwood Bats', 'battlefield'), 0, 'Bedevil', 'hand');
    const life = s.players[1]!.life;
    s = cast(s, 'Bedevil');
    s = decide(s, { kind: 'targets', targets: [{ kind: 'object', objectId: onField(s, 'Mirkwood Bats')[0]! }] }).state;
    s = passUntil(s, (x) => x.pending?.kind === 'targets' || (x.stack.length === 0 && x.pending?.kind === 'priority'), 20);
    expect(s.pending?.kind).toBe('targets');
    s = settle(decide(s, { kind: 'targets', targets: [{ kind: 'player', seat: 1 }] }).state);
    expect(treasures(s)).toBe(0);
    expect(onField(s, 'Mirkwood Bats')).toHaveLength(0);
    expect(s.players[1]!.life).toBe(life - 1);
  });

  it('Bonehoard Dracosaur exiles two at upkeep and makes a token for each kind it found', () => {
    let s = game(['Bonehoard Dracosaur', 'Bedevil', 'Swamp']);
    s = put(s, 0, 'Bonehoard Dracosaur', 'battlefield');
    const lib = s.zones[0]!.library;
    const land = lib.find((id) => objectView(s, id).types.includes('Land'))!;
    const spell = lib.find((id) => objectView(s, id).name === 'Bedevil')!;
    s = act(fixtures.showTo(s, 0, land), { type: 'manual.moveCard', seat: 0, objectId: land, to: 'library', position: 'top' }).state;
    s = act(fixtures.showTo(s, 0, spell), { type: 'manual.moveCard', seat: 0, objectId: spell, to: 'library', position: 'top' }).state;
    s = passUntil(s, (x) => x.turn.active === 0 && x.turn.number > 1 && x.turn.step === 'upkeep' && x.stack.length === 0 && x.triggerBatches.length === 0 && x.pending?.kind === 'priority', 200);
    expect(onField(s, 'Dinosaur')).toHaveLength(1);
    expect(treasures(s)).toBe(1);
    expect(s.zones[0]!.exile.slice(-2).every((id) => s.objects[id]!.mayPlay?.until === 'endOfTurn')).toBe(true);
  });
});
