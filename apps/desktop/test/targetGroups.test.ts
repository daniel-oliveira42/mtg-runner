import { describe, expect, it } from 'vitest';
import type { PlayerView, Target } from '@mtg-runner/engine';
import { groupTargets } from '../src/ui/targetGroups';

const obj = (objectId: number, name: string, controller: number, types: string[], zone = 'battlefield') => ({
  objectId,
  name,
  controller,
  owner: controller,
  types,
  zone,
});

function view(): PlayerView {
  return {
    players: [0, 1, 2].map((seat) => ({ seat, name: `p${seat}` })),
    battlefield: [
      obj(1, 'Zebra Guard', 1, ['Creature']),
      obj(2, 'Old Forest', 0, ['Land']),
      obj(3, 'Ash Hound', 0, ['Creature']),
      obj(4, 'Brass Idol', 2, ['Artifact']),
      obj(5, 'Amber Wall', 0, ['Creature']),
    ],
    zones: [
      { command: [], graveyard: [obj(9, 'Lost Echo', 0, ['Creature'], 'graveyard')], exile: [], hand: [] },
      { command: [], graveyard: [], exile: [], hand: [] },
      { command: [], graveyard: [], exile: [], hand: [] },
    ],
    stack: [],
  } as unknown as PlayerView;
}

const o = (objectId: number): Target => ({ kind: 'object', objectId });
const p = (seat: number): Target => ({ kind: 'player', seat });

describe('groupTargets', () => {
  it('puts players first, then your field, then opponents in seat order, then other zones', () => {
    const groups = groupTargets(view(), [o(4), o(1), p(2), o(9), o(3), p(0)], 0);
    expect(groups.map((g) => g.key)).toEqual(['players', 'seat-0', 'seat-1', 'seat-2', 'elsewhere']);
    expect(groups[0]!.targets).toEqual([p(0), p(2)]);
    expect(groups[1]!.label).toBe('Seu campo');
    expect(groups[2]!.label).toBe('Campo de p1');
    expect(groups[4]!.targets).toEqual([o(9)]);
  });

  it('orders a field by card type, then by name', () => {
    const groups = groupTargets(view(), [o(2), o(3), o(5)], 0);
    expect(groups[0]!.targets).toEqual([o(5), o(3), o(2)]);
  });

  it('keeps every legal target exactly once', () => {
    const legal = [o(1), o(2), o(3), o(4), o(5), o(9), p(1), o(77)];
    const flat = groupTargets(view(), legal, 1).flatMap((g) => g.targets);
    expect(flat).toHaveLength(legal.length);
    expect(new Set(flat)).toEqual(new Set(legal));
  });
});
