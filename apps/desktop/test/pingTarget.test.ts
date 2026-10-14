import { describe, expect, it } from 'vitest';
import type { PlayerView } from '@mtg-runner/engine';
import { pingTargetFor } from '../src/ui/pingTarget';
import { pingSubject } from '../src/ui/PingLayer';

const zone = (extra = {}) => ({ hand: [], librarySize: 30, libraryRevealed: [], graveyard: [], exile: [], command: [], ...extra });

function view(): PlayerView {
  return {
    players: [{ seat: 0, name: 'Ana' }, { seat: 1, name: 'Bia' }],
    battlefield: [{ objectId: 10, name: 'Urso Inventado', controller: 1 }],
    stack: [],
    zones: [
      zone({ hand: [{ objectId: 20, name: 'Raio Inventado' }] }),
      zone({ hand: [{ hidden: true, objectId: 21 }], graveyard: [{ objectId: 30, name: 'Lobo Inventado' }] }),
    ],
  } as unknown as PlayerView;
}

describe('pingTargetFor', () => {
  it('a permanent goes out as the object alone', () => {
    expect(pingTargetFor({ objectId: 10, seat: 1 }, view())).toEqual({ kind: 'object', objectId: 10 });
  });

  it('a card off the board carries its pile, for whoever cannot see it', () => {
    expect(pingTargetFor({ objectId: 20, zone: { seat: 0, zone: 'hand' } }, view())).toEqual({
      kind: 'object',
      objectId: 20,
      owner: { seat: 0, zone: 'hand' },
    });
    expect(pingTargetFor({ objectId: 30 }, view())).toEqual({ kind: 'object', objectId: 30, owner: { seat: 1, zone: 'graveyard' } });
  });

  it('a pile, then a player, when no card is under the pointer', () => {
    expect(pingTargetFor({ zone: { seat: 1, zone: 'exile' }, seat: 1 }, view())).toEqual({ kind: 'zone', seat: 1, zone: 'exile' });
    expect(pingTargetFor({ zone: { seat: 1, zone: 'banana' }, seat: 1 }, view())).toEqual({ kind: 'player', seat: 1 });
    expect(pingTargetFor({ seat: 1 }, view())).toEqual({ kind: 'player', seat: 1 });
  });

  it('nothing for a seat past the table or an unknown card with nothing around it', () => {
    expect(pingTargetFor({ seat: 3 }, view())).toBeNull();
    expect(pingTargetFor({ objectId: 99 }, view())).toBeNull();
  });
});

describe('pingSubject', () => {
  it('names what is pointed at from the viewer side', () => {
    const v = view();
    expect(pingSubject(v, { kind: 'object', objectId: 10 }, 0)).toBe('Urso Inventado');
    expect(pingSubject(v, { kind: 'object', objectId: 21, owner: { seat: 1, zone: 'hand' } }, 0)).toBe('uma carta (Mão de Bia)');
    expect(pingSubject(v, { kind: 'zone', seat: 1, zone: 'graveyard' }, 0)).toBe('Cemitério de Bia');
    expect(pingSubject(v, { kind: 'zone', seat: 0, zone: 'graveyard' }, 0)).toBe('seu cemitério');
    expect(pingSubject(v, { kind: 'object', objectId: 20, owner: { seat: 0, zone: 'hand' } }, 0)).toBe('Raio Inventado');
    expect(pingSubject(v, { kind: 'zone', seat: 0, zone: 'hand' }, 0)).toBe('sua mão');
    expect(pingSubject(v, { kind: 'player', seat: 0 }, 0)).toBe('você');
  });
});
