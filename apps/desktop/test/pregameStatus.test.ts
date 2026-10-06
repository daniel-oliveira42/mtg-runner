import { describe, expect, it } from 'vitest';
import type { GameEvent, PlayerView } from '@mtg-runner/engine';
import { seatStatuses, statusLabel } from '../src/ui/pregameStatus';

function view(waiting: number[], players: { handSize: number; lost?: boolean }[]): PlayerView {
  return {
    waiting,
    players: players.map((p, seat) => ({ seat, name: `p${seat}`, handSize: p.handSize, lost: !!p.lost })),
  } as unknown as PlayerView;
}

describe('seatStatuses', () => {
  it('reads deciding from view.waiting and the latest mulligan count from the log', () => {
    const log: GameEvent[] = [
      { type: 'mulliganDecided', seat: 1, keep: false, mulligans: 1 },
      { type: 'mulliganDecided', seat: 2, keep: true, mulligans: 0 },
      { type: 'mulliganDecided', seat: 1, keep: false, mulligans: 2 },
    ];
    const s = seatStatuses(view([0, 1], [{ handSize: 7 }, { handSize: 7 }, { handSize: 7 }, { handSize: 0, lost: true }]), log);
    expect(s.map((x) => [x.state, x.mulligans])).toEqual([
      ['deciding', 0],
      ['deciding', 2],
      ['kept', 0],
      ['out', 0],
    ]);
  });

  it('calls idle seats dealt-to until the first request opens', () => {
    const players = [{ handSize: 3 }, { handSize: 7 }];
    expect(seatStatuses(view([], players), []).map((x) => x.state)).toEqual(['dealing', 'dealing']);
    const kept: GameEvent[] = [{ type: 'mulliganDecided', seat: 1, keep: true, mulligans: 0 }];
    expect(seatStatuses(view([], players), kept).map((x) => x.state)).toEqual(['kept', 'kept']);
  });

  it('labels what the table can see', () => {
    expect(statusLabel({ seat: 0, state: 'deciding', mulligans: 0, handSize: 7 })).toBe('decidindo…');
    expect(statusLabel({ seat: 0, state: 'deciding', mulligans: 1, handSize: 7 })).toBe('mulligan 1x · decidindo…');
    expect(statusLabel({ seat: 0, state: 'kept', mulligans: 2, handSize: 6 })).toBe('ficou com 6 · mulligan 2x');
    expect(statusLabel({ seat: 0, state: 'kept', mulligans: 0, handSize: 7 })).toBe('ficou com 7');
  });
});
