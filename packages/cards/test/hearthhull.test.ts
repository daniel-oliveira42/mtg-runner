/**
 * The Hearthhull deck's cards through the engine, built from the bundle in git
 * (F6): the Worldseed stationed up to a flying creature and draining on land
 * sacrifices, and the lands-matter pieces around it (ADR-041).
 */
import { describe, expect, it } from 'vitest';
import { act, decide, passUntil } from '../../engine/test/helpers';
import { fixtures, objectView, type DecisionRequest, type GameState } from '@mtg-runner/engine';
import { cast, deckCards, deckGame, onField, put } from './deckGame';

const real = deckCards('hearthhull');
const game = (cards: string[], opponent: string[] = ['Swamp']): GameState => deckGame(real, cards, opponent);
const settle = (s: GameState) => passUntil(s, (x) => x.stack.length === 0 && x.triggerBatches.length === 0 && x.pending?.kind === 'priority', 200);
const priority = (s: GameState) => s.pending as Extract<DecisionRequest, { kind: 'priority' }>;
const lands = (s: GameState, seat = 0) => s.battlefield.filter((id) => s.objects[id]!.controller === seat && objectView(s, id).types.includes('Land'));

describe('Hearthhull, the Worldseed', () => {
  it('stations to 8+ with a big creature, becomes a flying creature, and drains when a land is sacrificed', () => {
    let s = game(['Hearthhull, the Worldseed', 'Omnath, Locus of Rage', 'Swamp']);
    for (let i = 0; i < 2; i++) s = put(s, 0, 'Swamp', 'battlefield');
    s = put(put(s, 0, 'Hearthhull, the Worldseed', 'battlefield'), 0, 'Omnath, Locus of Rage', 'battlefield');
    const hull = onField(s, 'Hearthhull, the Worldseed')[0]!;
    const omnath = onField(s, 'Omnath, Locus of Rage')[0]!;
    expect(objectView(s, hull).types).not.toContain('Creature');

    s = settle(decide(s, { kind: 'activate', objectId: hull, abilityIndex: 0 }).state);
    expect(s.objects[omnath]!.tapped).toBe(true);
    expect(s.objects[hull]!.counters.charge).toBe(5);
    // 2+ | {1}, {T}, Sacrifice a land: draw two, and each opponent loses 2 for the sacrificed land
    const life = s.players[1]!.life;
    const hand = s.zones[0]!.hand.length;
    const draw = priority(s).options.find((o) => o.kind === 'activate' && o.objectId === hull && o.abilityIndex === 2) as { abilityIndex: number } | undefined;
    expect(draw).toBeDefined();
    s = decide(s, { kind: 'activate', objectId: hull, abilityIndex: 2 }).state;
    if (s.pending?.kind === 'chooseObjects') s = decide(s, { kind: 'chooseObjects', objectIds: [s.pending.candidates[0]!] }).state;
    s = settle(s);
    expect(s.zones[0]!.hand.length).toBe(hand + 2);
    expect(s.players[1]!.life).toBe(life - 2);

    // a second station the next turn crosses 8
    s = passUntil(s, (x) => x.turn.active === 0 && x.turn.number > 1 && x.turn.step === 'main1' && x.pending?.kind === 'priority' && x.stack.length === 0, 400);
    s = settle(decide(s, { kind: 'activate', objectId: hull, abilityIndex: 0 }).state);
    const v = objectView(s, hull);
    expect(v.types).toContain('Creature');
    expect(v.keywords).toEqual(expect.arrayContaining(['flying', 'vigilance', 'haste']));
  });
});

describe('the lands pieces, on real cards', () => {
  it('a family sac-land sacrifices itself, fetches a tapped basic and gains 1', () => {
    let s = game(['Riveteers Overlook', 'Swamp', 'Forest']);
    const life = s.players[0]!.life;
    s = passUntil(put(s, 0, 'Riveteers Overlook', 'battlefield'), (x) => x.pending?.kind === 'librarySearch', 20);
    const p = s.pending as Extract<DecisionRequest, { kind: 'librarySearch' }>;
    s = settle(decide(s, { kind: 'librarySearch', picks: [{ objectId: p.candidates[0]!, to: 'battlefield' }], shuffle: true }).state);
    expect(onField(s, 'Riveteers Overlook')).toHaveLength(0);
    expect(lands(s)).toHaveLength(1);
    expect(s.objects[lands(s)[0]!]!.tapped).toBe(true);
    expect(s.players[0]!.life).toBe(life + 1);
  });

  it('Korvold sacrifices another permanent as it enters, grows and draws', () => {
    let s = game(['Korvold, Fae-Cursed King', 'Swamp']);
    s = put(s, 0, 'Swamp', 'battlefield');
    s = put(s, 0, 'Korvold, Fae-Cursed King', 'battlefield');
    const hand = s.zones[0]!.hand.length;
    s = settle(s);
    const korvold = onField(s, 'Korvold, Fae-Cursed King')[0]!;
    expect(lands(s)).toHaveLength(0);
    expect(s.objects[korvold]!.counters['+1/+1']).toBe(1);
    expect(s.zones[0]!.hand.length).toBe(hand + 1);
  });

  it('Baloth Prime wakes up and makes a Beast when you sacrifice a land', () => {
    let s = game(['Baloth Prime', 'Zuran Orb', 'Forest']);
    s = put(put(put(s, 0, 'Forest', 'battlefield'), 0, 'Zuran Orb', 'battlefield'), 0, 'Baloth Prime', 'battlefield');
    const baloth = onField(s, 'Baloth Prime')[0]!;
    expect(s.objects[baloth]!.tapped).toBe(true);
    expect(s.objects[baloth]!.counters.stun).toBe(6);
    s = settle(decide(s, { kind: 'activate', objectId: onField(s, 'Zuran Orb')[0]!, abilityIndex: 0 }).state);
    expect(onField(s, 'Beast')).toHaveLength(1);
    expect(s.objects[onField(s, 'Beast')[0]!]!.tapped).toBe(true);
    // the untap only takes a stun counter off
    expect(s.objects[baloth]!.tapped).toBe(true);
    expect(s.objects[baloth]!.counters.stun).toBe(5);
  });

  it('The Gitrog Monster draws when a land card goes to your graveyard', () => {
    let s = game(['The Gitrog Monster', 'Swamp']);
    s = put(put(s, 0, 'Swamp', 'battlefield'), 0, 'The Gitrog Monster', 'battlefield');
    const hand = s.zones[0]!.hand.length;
    s = settle(act(s, { type: 'manual.moveCard', seat: 0, objectId: lands(s)[0]!, to: 'graveyard' }).state);
    expect(s.zones[0]!.hand.length).toBe(hand + 1);
  });

  it('Scapeshift sacrifices any number of lands and fetches that many', () => {
    let s = game(['Scapeshift', 'Forest', 'Swamp']);
    for (let i = 0; i < 4; i++) s = put(s, 0, 'Forest', 'battlefield');
    s = put(s, 0, 'Scapeshift', 'hand');
    s = cast(s, 'Scapeshift');
    s = passUntil(s, (x) => x.pending?.kind === 'chooseObjects', 20);
    const sac = s.pending as Extract<DecisionRequest, { kind: 'chooseObjects' }>;
    expect(sac.min).toBe(0);
    s = decide(s, { kind: 'chooseObjects', objectIds: sac.candidates.slice(0, 2) }).state;
    s = passUntil(s, (x) => x.pending?.kind === 'librarySearch', 20);
    const search = s.pending as Extract<DecisionRequest, { kind: 'librarySearch' }>;
    expect(search.max).toBe(2);
    s = settle(decide(s, { kind: 'librarySearch', picks: search.candidates.slice(0, 2).map((objectId) => ({ objectId, to: 'battlefield' as const })), shuffle: true }).state);
    expect(lands(s)).toHaveLength(4);
  });

  it('Oracle of Mul Daya offers the land on top of the library', () => {
    let s = game(['Oracle of Mul Daya', 'Forest', 'Swamp']);
    s = put(s, 0, 'Oracle of Mul Daya', 'battlefield');
    const land = s.zones[0]!.library.find((id) => objectView(s, id).types.includes('Land'))!;
    s = act(fixtures.showTo(s, 0, land), { type: 'manual.moveCard', seat: 0, objectId: land, to: 'library', position: 'top' }).state;
    const top = s.zones[0]!.library[0]!;
    expect(priority(s).options.some((o) => o.kind === 'playLand' && o.objectId === top)).toBe(true);
  });
});
