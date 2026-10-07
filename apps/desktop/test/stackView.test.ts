import { describe, expect, it } from 'vitest';
import type { PlayerView } from '@mtg-runner/engine';
import { stackEntries } from '../src/ui/stackView';

const obj = (objectId: number, name: string, controller: number, cardId = objectId * 10) => ({ objectId, cardId, name, controller });

function view(): PlayerView {
  return {
    players: [0, 1, 2].map((seat) => ({ seat, name: `p${seat}` })),
    battlefield: [obj(1, 'Bear', 1), obj(2, 'Pyromancer', 0)],
    zones: [0, 1, 2].map(() => ({ command: [], graveyard: [], exile: [], hand: [{ hidden: true }] })),
    stack: [
      // bottom: a bolt at the bear
      {
        stackId: 1,
        kind: 'spell',
        controller: 0,
        name: 'Bolt',
        description: '',
        objectId: 9,
        cardId: 90,
        scripted: true,
        targets: [{ kind: 'object', objectId: 1 }],
        x: 0,
        spell: obj(9, 'Bolt', 0, 90),
      },
      // top: an activated ability at a player
      {
        stackId: 2,
        kind: 'activated',
        controller: 0,
        name: 'Pyromancer',
        description: 'causa 1 de dano',
        objectId: 2,
        cardId: 20,
        scripted: true,
        targets: [{ kind: 'player', seat: 2 }],
        x: 0,
        spell: null,
      },
    ],
  } as unknown as PlayerView;
}

describe('stackEntries', () => {
  it('lists the top first, numbered from the one that resolves next', () => {
    const e = stackEntries(view());
    expect(e.map((x) => [x.stackId, x.position, x.resolvesNext])).toEqual([
      [2, 1, true],
      [1, 2, false],
    ]);
  });

  it('names targets with the hue of the player or the controller of the object', () => {
    const [ability, bolt] = stackEntries(view());
    expect(ability!.targets).toEqual([{ label: 'p2', hue: 2 }]);
    expect(bolt!.targets).toEqual([{ label: 'Bear', hue: 1 }]);
  });

  it("finds an ability's source for its art and keeps the spell as the card", () => {
    const [ability, bolt] = stackEntries(view());
    expect(ability!.source?.name).toBe('Pyromancer');
    expect(ability!.spell).toBeNull();
    expect(bolt!.spell?.name).toBe('Bolt');
    expect(bolt!.source).toBeNull();
    expect(ability!.controllerName).toBe('p0');
  });

  it('falls back to the card id when the source object changed zones', () => {
    const v = view();
    (v.stack[1] as { objectId: number | null }).objectId = 77;
    expect(stackEntries(v)[0]!.source?.name).toBe('Pyromancer');
  });
});
