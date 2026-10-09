import { describe, expect, it } from 'vitest';
import { TREASURE_TOKEN } from '@mtg-runner/engine';
import { act, decide, passUntil } from '../../engine/test/helpers';
import { cast, onField, put, resolveAll } from './deckGame';
import { game, mana } from './auditGame';

describe('rituals use the stack and the existing floating mana pool', () => {
  it.each(['Dark Ritual', 'Culling the Weak'])('%s produces no mana when countered and never refunds the sacrifice', name => {
    let s = game([name, 'Swamp', 'Carrion Feeder'], ['Counterspell', 'Island']);
    s = put(put(put(s, 0, 'Swamp', 'battlefield'), 0, 'Carrion Feeder', 'battlefield'), 0, name, 'hand');
    s = put(put(put(s, 1, 'Island', 'battlefield'), 1, 'Island', 'battlefield'), 1, 'Counterspell', 'hand');
    s = cast(s, name);
    const spell = s.stack[0]!.objectId!;
    s = decide(s, { kind: 'pass' }).state;
    s = cast(s, 'Counterspell');
    s = decide(s, { kind: 'targets', targets: [{ kind: 'object', objectId: spell }] }).state;
    s = resolveAll(s);
    expect(s.stack).toHaveLength(0);
    expect(s.players[0]!.mana).toBeUndefined();
    expect(onField(s, 'Carrion Feeder')).toHaveLength(name === 'Culling the Weak' ? 0 : 1);
  });
  it('Dark Ritual adds three black only on resolution, pays a spell, and empties at the step boundary', () => {
    let s = game(['Dark Ritual', 'Swamp', 'Sol Ring']);
    s = put(put(put(s, 0, 'Swamp', 'battlefield'), 0, 'Dark Ritual', 'hand'), 0, 'Sol Ring', 'hand');
    s = cast(s, 'Dark Ritual');
    expect(s.stack).toHaveLength(1);
    expect(s.players[0]!.mana).toBeUndefined();
    s = resolveAll(s);
    expect(s.players[0]!.mana).toEqual({ B: 3 });
    s = cast(s, 'Sol Ring');
    expect(s.players[0]!.mana).toEqual({ B: 2 });
    s = resolveAll(s);
    s = passUntil(s, x => x.turn.step !== 'main1');
    expect(s.players[0]!.mana).toBeUndefined();
  });

  it('Culling the Weak requires and pays a creature sacrifice before it adds four black', () => {
    let s = game(['Culling the Weak', 'Swamp', 'Carrion Feeder']);
    s = put(put(s, 0, 'Swamp', 'battlefield'), 0, 'Culling the Weak', 'hand');
    expect(s.pending).toMatchObject({ kind: 'priority' });
    if (s.pending?.kind === 'priority') expect(s.pending.options.some(o => o.kind === 'cast' && o.name === 'Culling the Weak')).toBe(false);
    s = put(s, 0, 'Carrion Feeder', 'battlefield');
    s = cast(s, 'Culling the Weak');
    expect(onField(s, 'Carrion Feeder')).toHaveLength(0);
    expect(s.players[0]!.mana).toBeUndefined();
    expect(s.stack).toHaveLength(1);
    s = resolveAll(s);
    expect(s.players[0]!.mana).toEqual({ B: 4 });
  });
});

describe('Crime Novelist', () => {
  it('sacrificing a Treasure for mana still uses the stack; other players sacrificing do not trigger it', () => {
    let s = game(['Crime Novelist']);
    s = put(s, 0, 'Crime Novelist', 'battlefield');
    s = act(s, { type: 'manual.createToken', seat: 0, token: TREASURE_TOKEN, controller: 1 }).state;
    s = act(s, { type: 'manual.produceMana', seat: 1, objectId: onField(s, 'Treasure')[0]!, pips: ['B'] }).state;
    expect(s.stack).toHaveLength(0);
    s = act(s, { type: 'manual.createToken', seat: 0, token: TREASURE_TOKEN }).state;
    s = act(s, { type: 'manual.produceMana', seat: 0, objectId: onField(s, 'Treasure')[0]!, pips: ['B'] }).state;
    expect(s.stack.filter(a => a.name === 'Crime Novelist')).toHaveLength(1);
    expect(s.players[0]!.mana).toEqual({ B: 1 });
    s = resolveAll(s);
    expect(s.players[0]!.mana).toEqual({ B: 1, R: 1 });
    expect(s.objects[onField(s, 'Crime Novelist')[0]!]!.counters['+1/+1']).toBe(1);
  });
  it.each([false, true])('adds red on resolution even if the Novelist leaves in response: %s', leaves => {
    let s = game(['Crime Novelist', 'Sol Ring', 'Deadly Dispute']);
    s = put(put(put(s, 0, 'Crime Novelist', 'battlefield'), 0, 'Sol Ring', 'battlefield'), 0, 'Deadly Dispute', 'hand');
    const novelist = onField(s, 'Crime Novelist')[0]!;
    s = cast(mana(mana(s, 'B', 1), 'C', 1), 'Deadly Dispute');
    if (s.pending?.kind === 'chooseObjects') s = decide(s, { kind: 'chooseObjects', objectIds: [onField(s, 'Sol Ring')[0]!] }).state;
    expect(s.stack.filter(a => a.name === 'Crime Novelist')).toHaveLength(1);
    expect(s.players[0]!.mana).toBeUndefined();
    expect(s.objects[novelist]!.counters['+1/+1'] ?? 0).toBe(0);
    if (leaves) s = act(s, { type: 'manual.moveCard', seat: 0, objectId: novelist, to: 'graveyard' }).state;
    s = resolveAll(s);
    expect(s.players[0]!.mana).toEqual({ R: 1 });
    if (!leaves) expect(s.objects[novelist]!.counters['+1/+1']).toBe(1);
  });
});
