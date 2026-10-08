import { describe, expect, it } from 'vitest';
import { createGame, fixtures, project, type ObjectView, type PlayerView } from '@mtg-runner/engine';
import { declaredCombat } from '../src/ui/declaredCombat';

const game = createGame({ seed: 42, format: 'freeform', defs: fixtures.ALL_FIXTURES,
  players: [{ name: 'Ana', deck: fixtures.RED_AGGRO }, { name: 'Beto', deck: fixtures.GREEN_STOMPY }, { name: 'Caio', deck: fixtures.RED_AGGRO }] });
const base = project(game.state, 0);
const card = base.zones[0]!.hand[0] as ObjectView;
const creature = (objectId: number, controller: number, extra: Partial<ObjectView> = {}): ObjectView =>
  ({ ...card, objectId, controller, zone: 'battlefield', attacking: null, blocking: [], ...extra });
const withBoard = (battlefield: ObjectView[]): PlayerView => ({ ...base, battlefield });

describe('declaredCombat', () => {
  it('is empty outside combat', () => {
    expect(declaredCombat(withBoard([creature(1, 0)])).attacker).toBeNull();
  });

  it('maps attackers to players and planeswalkers, and blocks by the blocking seat', () => {
    const c = declaredCombat(withBoard([
      creature(1, 0, { attacking: 1 }),
      creature(2, 0, { attacking: 2, attackingPlaneswalker: 9 }),
      creature(3, 1, { blocking: [1] }),
      creature(4, 2, { blocking: [2] }),
      creature(5, 2, { blocking: [2] }),
    ]));
    expect(c.attacker).toBe(0);
    expect([...c.attacks]).toEqual([[1, 1], [2, 2]]);
    expect([...c.walkers]).toEqual([[2, 9]]);
    expect([...c.planeswalkers]).toEqual([[9, 2]]);
    expect([...c.blocks.get(1)!]).toEqual([[3, 1]]);
    expect([...c.blocks.get(2)!]).toEqual([[4, 2], [5, 2]]);
  });
});
