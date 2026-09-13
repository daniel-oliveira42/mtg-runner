/**
 * The Giada deck's cards through the engine, built from the bundle in git
 * (F6): Angels entering bigger, and the lifegain engine around them (ADR-040).
 */
import { describe, expect, it } from 'vitest';
import { decide, passUntil } from '../../engine/test/helpers';
import { objectView, type GameState } from '@mtg-runner/engine';
import { cast, deckCards, deckGame, onField, put } from './deckGame';

const real = deckCards('giada');
const game = (cards: string[], opponent: string[] = ['Plains']): GameState => deckGame(real, cards, opponent);
const settle = (s: GameState) => passUntil(s, (x) => x.stack.length === 0 && x.triggerBatches.length === 0 && x.pending?.kind === 'priority', 200);
const plus = (s: GameState, id: number) => s.objects[id]!.counters['+1/+1'] ?? 0;

describe('Giada, Font of Hope', () => {
  it('each other Angel enters with a counter for each Angel already there', () => {
    let s = game(['Giada, Font of Hope', 'Segovian Angel', 'Plains']);
    s = put(s, 0, 'Giada, Font of Hope', 'battlefield');
    s = put(s, 0, 'Segovian Angel', 'battlefield');
    s = put(s, 0, 'Segovian Angel', 'battlefield');
    const [first, second] = onField(s, 'Segovian Angel') as [number, number];
    expect(plus(s, first)).toBe(1);
    expect(plus(s, second)).toBe(2);
    expect(plus(s, onField(s, 'Giada, Font of Hope')[0]!)).toBe(0);
  });
});

describe('the lifegain pieces, on real cards', () => {
  it('Archangel of Thune grows the team whenever Bishop of Wings gains life', () => {
    let s = game(['Archangel of Thune', 'Bishop of Wings', 'Segovian Angel', 'Plains']);
    s = put(put(s, 0, 'Bishop of Wings', 'battlefield'), 0, 'Archangel of Thune', 'battlefield');
    s = settle(s);
    // Thune itself entering is an Angel: Bishop gains 4, Thune puts a counter on each creature
    const bishop = onField(s, 'Bishop of Wings')[0]!;
    expect(plus(s, bishop)).toBe(1);
    s = settle(put(s, 0, 'Segovian Angel', 'battlefield'));
    expect(plus(s, bishop)).toBe(2);
  });

  it('Valkyrie Harbinger makes an Angel at the end step after 4 life gained', () => {
    let s = game(['Valkyrie Harbinger', 'Inspiring Overseer', 'Bishop of Wings', 'Plains']);
    s = settle(put(put(s, 0, 'Valkyrie Harbinger', 'battlefield'), 0, 'Bishop of Wings', 'battlefield'));
    // Bishop gains 4 when an Angel enters
    s = settle(put(s, 0, 'Inspiring Overseer', 'battlefield'));
    expect(s.players[0]!.lifeGainedThisTurn).toBeGreaterThanOrEqual(4);
    s = passUntil(s, (x) => x.turn.step === 'cleanup' || (x.turn.step === 'end' && x.stack.length === 0 && x.triggerBatches.length === 0 && onField(x, 'Angel').length > 0), 200);
    expect(onField(s, 'Angel')).toHaveLength(1);
    expect(objectView(s, onField(s, 'Angel')[0]!).keywords).toContain('vigilance');
  });

  it('Lyra Dawnbringer pumps and gives lifelink to other Angels', () => {
    let s = game(['Lyra Dawnbringer', 'Segovian Angel', 'Plains']);
    s = put(put(s, 0, 'Lyra Dawnbringer', 'battlefield'), 0, 'Segovian Angel', 'battlefield');
    const angel = objectView(s, onField(s, 'Segovian Angel')[0]!);
    expect([angel.power, angel.toughness]).toEqual([2, 2]);
    expect(angel.keywords).toContain('lifelink');
  });

  it("Luminarch Ascension puts a quest counter at an opponent's end step when you lost no life", () => {
    let s = game(['Luminarch Ascension', 'Plains']);
    s = put(s, 0, 'Luminarch Ascension', 'battlefield');
    const ascension = onField(s, 'Luminarch Ascension')[0]!;
    s = passUntil(s, (x) => x.pending?.kind === 'optional', 200);
    s = settle(decide(s, { kind: 'optional', accept: true }).state);
    expect(s.objects[ascension]!.counters.quest).toBe(1);
  });

  it('Stroke of Midnight leaves its controller a Human', () => {
    let s = game(['Stroke of Midnight', 'Plains'], ['Luminarch Ascension', 'Plains']);
    for (let i = 0; i < 3; i++) s = put(s, 0, 'Plains', 'battlefield');
    s = put(put(s, 1, 'Luminarch Ascension', 'battlefield'), 0, 'Stroke of Midnight', 'hand');
    s = cast(s, 'Stroke of Midnight');
    s = settle(decide(s, { kind: 'targets', targets: [{ kind: 'object', objectId: onField(s, 'Luminarch Ascension')[0]! }] }).state);
    expect(onField(s, 'Luminarch Ascension')).toHaveLength(0);
    expect(s.objects[onField(s, 'Human')[0]!]!.controller).toBe(1);
  });
});
