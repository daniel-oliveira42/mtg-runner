import { describe, expect, it } from 'vitest';
import { fixtures } from '@mtg-runner/engine';
import { act, decide } from '../../engine/test/helpers';
import { cast, nameOf, put, resolveAll } from './deckGame';
import { game, mana } from './auditGame';

describe.each(['Cultivate', 'Flare of Cultivation'])('%s split search', name => {
  it('never runs the two-search approximation; uses the explicit manual resolution until destinations are supported', () => {
    let s = put(game([name, 'Forest', 'Plains']), 0, name, 'hand');
    s = cast(mana(s, 'G', 3), name);
    const before = s.zones[0]!.library.length;
    s = resolveAll(s);
    expect(s.pending?.kind).toBe('resolveUnscripted');
    expect(s.battlefield).toHaveLength(0);
    expect(s.zones[0]!.library).toHaveLength(before);
    const saved = JSON.parse(JSON.stringify(s));
    const r = decide(saved, { kind: 'done' });
    expect(r.state.pending?.kind).toBe('priority');
    expect(r.steps.some(step => step.event.type === 'librarySearched' || step.event.type === 'libraryShuffled')).toBe(false);
  });

  it.each([0, 1, 2])('lets the table find %s cards, reveal and distribute them with exactly one shuffle', count => {
    let s = put(game([name, 'Forest', 'Plains']), 0, name, 'hand');
    s = resolveAll(cast(mana(s, 'G', 3), name));
    expect(s.pending?.kind).toBe('resolveUnscripted');
    const ids = ['Forest', 'Plains'].slice(0, count).map(n => s.zones[0]!.library.find(id => nameOf(s, id) === n)!);
    if (count) s = act(fixtures.showTo(s, 0, ...ids), { type: 'manual.reveal', seat: 0, objectIds: ids, to: 'all', until: null }).state;
    if (count) {
      s = act(s, { type: 'manual.moveCard', seat: 0, objectId: ids[0]!, to: 'battlefield' }).state;
      s = act(s, { type: 'manual.tap', seat: 0, objectId: s.battlefield[0]!, tapped: true }).state;
    }
    if (count === 2) s = act(s, { type: 'manual.moveCard', seat: 0, objectId: ids[1]!, to: 'hand' }).state;
    const r = act(s, { type: 'manual.shuffle', seat: 0, player: 0 });
    expect(r.steps.filter(step => step.event.type === 'libraryShuffled')).toHaveLength(1);
    s = decide(r.state, { kind: 'done' }).state;
    expect(s.battlefield).toHaveLength(Math.min(count, 1));
    if (count) expect(s.objects[s.battlefield[0]!]!.tapped).toBe(true);
  });
});
