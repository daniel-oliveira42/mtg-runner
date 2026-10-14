import { describe, expect, it } from 'vitest';
import { findVisibleObject, fixtures, project, targetName, type PlayerView } from '@mtg-runner/engine';
import { act, start, twoPlayerConfig } from '../../../packages/engine/test/helpers';
import { findObject } from '../src/ui/DecisionCard';
import { groupTargets, targetObject } from '../src/ui/targetGroups';
import { stackEntries } from '../src/ui/stackView';

const { deck, FOREST, TEST_BEAR } = fixtures;

describe('card names in choices', () => {
  it('resolves revealed library cards in choices, target groups and the stack', () => {
    let s = start(twoPlayerConfig(deck([[FOREST, 40]]), deck([[TEST_BEAR, 40]]))).state;
    const id = s.zones[1]!.library[0]!;
    s = act(fixtures.showTo(s, 1, ...[id]), { type: 'manual.reveal', seat: 1, objectIds: [id], to: [0], until: null }).state;
    const view = project(s, 0);
    const card = view.zones[1]!.libraryRevealed[0]!.card;
    expect(card.name).toBe('Test Bear');
    expect(findObject(view, id)).toEqual(card);
    expect(targetObject(view, id)).toEqual(card);
    expect(targetName(view, { kind: 'object', objectId: id })).toBe('Test Bear');
    expect(groupTargets(view, [{ kind: 'object', objectId: id }], 0)[0]!.targets).toEqual([{ kind: 'object', objectId: id }]);
    const stackView = { ...view, stack: [{
      stackId: 1, kind: 'activated', controller: 0, name: 'Ability', description: '',
      objectId: null, cardId: card.cardId, scripted: true, x: 0, spell: null,
      targets: [{ kind: 'object', objectId: id }],
    }] } as PlayerView;
    expect(stackEntries(stackView)[0]!.targets[0]).toEqual({ label: 'Test Bear', hue: 1 });
    expect(stackEntries(stackView)[0]!.source).toEqual(card);
  });

  it.each(['hand', 'battlefield', 'graveyard', 'exile', 'command', 'stack'] as const)('names visible choices in %s', (zone) => {
    let s = start(twoPlayerConfig(deck([[FOREST, 40]]), deck([[TEST_BEAR, 40]]), { play: 'table' })).state;
    const id = s.zones[0]!.hand[0]!;
    if (zone !== 'hand') s = act(s, { type: 'manual.moveCard', seat: 0, objectId: id, to: zone }).state;
    const view = project(s, 0);
    const cards = zone === 'battlefield' ? view.battlefield : zone === 'stack' ? view.stack.map((x) => x.spell!) : view.zones[0]![zone];
    const card = cards.find((x) => !('hidden' in x) && x.name === 'Forest')!;
    expect(findObject(view, card.objectId)?.name).toBe('Forest');
    expect(targetName(view, { kind: 'object', objectId: card.objectId })).toBe('Forest');
  });

  it('does not expose unrevealed hands or libraries, or substitute a new object after a zone change', () => {
    let s = start(twoPlayerConfig(deck([[FOREST, 40]]), deck([[TEST_BEAR, 40]]))).state;
    const hiddenHand = s.zones[1]!.hand[0]!;
    const hiddenLibrary = s.zones[1]!.library[0]!;
    const oldId = s.zones[0]!.hand[0]!;
    s = act(s, { type: 'manual.moveCard', seat: 0, objectId: oldId, to: 'graveyard' }).state;
    const view = project(s, 0);
    for (const id of [hiddenHand, hiddenLibrary, oldId]) {
      expect(findVisibleObject(view, id)).toBeNull();
      expect(findObject(view, id)).toBeNull();
      expect(targetObject(view, id)).toBeNull();
    }
    expect(findObject(view, null)).toBeNull();
  });
});
