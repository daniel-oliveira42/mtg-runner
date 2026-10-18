import { describe, expect, it } from 'vitest';
import type { PlayerView } from '@mtg-runner/engine';
import { dangerKey, dangersOf } from '../src/ui/danger';

type P = { life?: number; poison?: number; cmd?: Record<number, number>; lost?: boolean };

function view(...ps: P[]): PlayerView {
  return {
    viewer: 0,
    players: ps.map((p, seat) => ({
      seat, name: `p${seat}`, life: p.life ?? 40, lost: !!p.lost,
      counters: p.poison ? { poison: p.poison } : {},
      commanderDamage: p.cmd ?? {}, commanders: [100 + seat],
    })),
    zones: ps.map(() => ({ command: [], graveyard: [], exile: [], hand: [], libraryRevealed: [] })),
    battlefield: [], stack: [],
  } as unknown as PlayerView;
}

describe('dangersOf', () => {
  it('is empty below every threshold', () => {
    expect(dangersOf(view({ life: 1, poison: 9, cmd: { 101: 20 } }, {}), 0)).toEqual([]);
  });

  it('flags 0 life, 21 from one commander and 10 poison', () => {
    const v = view({ life: 0, poison: 10, cmd: { 101: 21, 102: 20 } }, {}, {});
    expect(dangersOf(v, 0).map((d) => d.kind)).toEqual(['life', 'commander', 'poison']);
  });

  it('counts commander damage per commander, not summed', () => {
    expect(dangersOf(view({ cmd: { 101: 15, 102: 15 } }, {}, {}), 0)).toEqual([]);
  });

  it('clears when the value goes back, and ignores a player already out', () => {
    expect(dangersOf(view({ life: -3 }), 0)).toHaveLength(1);
    expect(dangersOf(view({ life: 2 }), 0)).toEqual([]);
    expect(dangersOf(view({ life: 0, lost: true }), 0)).toEqual([]);
  });

  it('keys change with the values, so a dismissed banner comes back on a new hit', () => {
    const a = dangerKey(dangersOf(view({ life: 0 }), 0));
    expect(dangerKey(dangersOf(view({ life: -2 }), 0))).not.toBe(a);
  });
});
