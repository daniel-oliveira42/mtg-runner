import { describe, expect, it } from 'vitest';
import type { GameEvent, PlayerView } from '@mtg-runner/engine';
import { gameOverSummary, reasonLabel, trackFalls, type Fall } from '../src/game/gameSummary';

function view(winner: number | null, lost: boolean[], turn = 9): PlayerView {
  return {
    over: { winner },
    turn: { number: turn },
    players: lost.map((l, seat) => ({ seat, name: `p${seat}`, lost: l })),
  } as unknown as PlayerView;
}

const turnBegan = (n: number, active = 0): GameEvent => ({ type: 'turnBegan', turn: n, active });
const lost = (seat: number, reason: string): GameEvent => ({ type: 'playerLost', seat, reason, removedObjectIds: [] });

describe('trackFalls', () => {
  it('stamps each fall with the turn it happened on, across turn boundaries', () => {
    const a = trackFalls([], [lost(2, 'commanderDamage')], 2);
    const b = trackFalls(a, [turnBegan(5, 3), lost(3, 'concede'), turnBegan(9), lost(1, 'life')], 4);
    expect(b).toEqual([
      { seat: 2, turn: 2, reason: 'commanderDamage' },
      { seat: 3, turn: 5, reason: 'concede' },
      { seat: 1, turn: 9, reason: 'life' },
    ]);
  });

  it('keeps the same list when nothing fell, and only the latest fall of a seat', () => {
    const a = trackFalls([], [lost(1, 'life')], 3);
    expect(trackFalls(a, [turnBegan(4)], 3)).toBe(a);
    // brought back by a rewind, then fell again
    expect(trackFalls(a, [lost(1, 'poison')], 4)).toEqual([{ seat: 1, turn: 4, reason: 'poison' }]);
  });
});

describe('gameOverSummary', () => {
  const falls: Fall[] = [
    { seat: 2, turn: 2, reason: 'commanderDamage' },
    { seat: 3, turn: 5, reason: 'concede' },
    { seat: 1, turn: 9, reason: 'life' },
  ];

  it('ranks the winner first and the rest from the latest fall to the earliest', () => {
    const s = gameOverSummary(view(0, [false, true, true, true]), falls, 0);
    expect(s.outcome).toBe('win');
    expect(s.endedOnTurn).toBe(9);
    expect(s.standings.map((x) => [x.seat, x.place, x.eliminatedOnTurn, x.reason])).toEqual([
      [0, 1, undefined, undefined],
      [1, 2, 9, 'life'],
      [3, 3, 5, 'concede'],
      [2, 4, 2, 'commanderDamage'],
    ]);
  });

  it('is a loss from any other seat', () => {
    expect(gameOverSummary(view(1, [true, false]), [{ seat: 0, turn: 3, reason: 'poison' }], 0).outcome).toBe('loss');
  });

  it('lists a fall it never saw, without turn or cause, last', () => {
    const s = gameOverSummary(view(0, [false, true, true]), [{ seat: 1, turn: 7, reason: 'life' }], 0);
    expect(s.standings.map((x) => [x.seat, x.place, x.eliminatedOnTurn])).toEqual([
      [0, 1, undefined],
      [1, 2, 7],
      [2, 3, undefined],
    ]);
  });

  it('shares first place in a declared draw and among the seats that fell on the last turn', () => {
    const declared = gameOverSummary(view(null, [false, true, false]), [{ seat: 1, turn: 4, reason: 'life' }], 1);
    expect(declared.outcome).toBe('draw');
    expect(declared.standings.map((x) => [x.seat, x.place])).toEqual([
      [0, 1],
      [2, 1],
      [1, 3],
    ]);
    const together: Fall[] = [
      { seat: 2, turn: 2, reason: 'life' },
      { seat: 0, turn: 6, reason: 'life' },
      { seat: 1, turn: 6, reason: 'life' },
    ];
    const s = gameOverSummary(view(null, [true, true, true], 6), together, 0);
    expect(s.standings.map((x) => [x.seat, x.place, x.eliminatedOnTurn])).toEqual([
      [0, 1, 6],
      [1, 1, 6],
      [2, 3, 2],
    ]);
  });

  it('ties the seats a loop-break winner was declared over', () => {
    const s = gameOverSummary(view(2, [false, false, false]), [], 0);
    expect(s.standings.map((x) => [x.seat, x.place])).toEqual([
      [2, 1],
      [0, 2],
      [1, 2],
    ]);
  });

  it('names the cause in Portuguese', () => {
    expect(reasonLabel('life')).toBe('vida a zero');
    expect(reasonLabel('commanderDamage')).toBe('dano de comandante');
    expect(reasonLabel('drewFromEmptyLibrary')).toBe('grimório vazio');
    // the table removed a seat that dropped: not the same as giving up
    expect(reasonLabel('concede')).toBe('rendeu-se');
    expect(reasonLabel('away')).toBe('eliminado pela mesa por ausência');
    expect(reasonLabel('somethingNew')).toBe('eliminado');
    expect(reasonLabel(undefined)).toBe('eliminado');
  });
});
