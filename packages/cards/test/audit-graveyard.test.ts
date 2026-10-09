import { describe, expect, it } from 'vitest';
import { act, decide, passUntil } from '../../engine/test/helpers';
import { cast, nameOf, onField, put, resolveAll } from './deckGame';
import { activate, game, mana } from './auditGame';
import type { GameEvent } from '@mtg-runner/engine';

describe('Reanimate', () => {
  it.each([0, 1])('returns a creature from seat %s under your control before you lose life', owner => {
    let s = game(['Reanimate', 'Segovian Angel'], ['Segovian Angel']);
    s = put(put(s, 0, 'Reanimate', 'hand'), owner, 'Segovian Angel', 'graveyard');
    const target = s.zones[owner]!.graveyard.find(id => nameOf(s, id) === 'Segovian Angel')!;
    s = cast(mana(s, 'B', 1), 'Reanimate');
    s = decide(s, { kind: 'targets', targets: [{ kind: 'object', objectId: target }] }).state;
    const life = s.players[0]!.life;
    const events: GameEvent[] = [];
    while (s.pending?.kind === 'priority' && s.stack.length) {
      const r = decide(s, { kind: 'pass' });
      events.push(...r.steps.map(step => step.event));
      s = r.state;
    }
    const entered = events.findIndex(e => e.type === 'cardMoved' && e.oldObjectId === target && e.to === 'battlefield');
    const lostLife = events.findIndex(e => e.type === 'lifeChanged');
    expect(entered).toBeGreaterThanOrEqual(0);
    expect(lostLife).toBeGreaterThan(entered);
    expect(s.players[0]!.life).toBe(life - 1);
    expect(s.objects[onField(s, 'Segovian Angel')[0]!]!.controller).toBe(0);
  });

  it('an illegal graveyard target neither returns nor costs life', () => {
    let s = game(['Reanimate', 'Segovian Angel']);
    s = put(put(s, 0, 'Reanimate', 'hand'), 0, 'Segovian Angel', 'graveyard');
    const target = s.zones[0]!.graveyard.find(id => nameOf(s, id) === 'Segovian Angel')!;
    s = cast(mana(s, 'B', 1), 'Reanimate');
    s = decide(s, { kind: 'targets', targets: [{ kind: 'object', objectId: target }] }).state;
    s = act(s, { type: 'manual.moveCard', seat: 0, objectId: target, to: 'exile' }).state;
    const life = s.players[0]!.life;
    s = resolveAll(s);
    expect(s.players[0]!.life).toBe(life);
    expect(onField(s, 'Segovian Angel')).toHaveLength(0);
  });
});

describe('Emeria Shepherd', () => {
  it.each(['hand', 'battlefield', 'graveyard'] as const)('with a Plains permits choosing %s', destination => {
    let s = game(['Emeria Shepherd', 'Segovian Angel', 'Plains']);
    s = put(s, 0, 'Segovian Angel', 'graveyard');
    const target = s.zones[0]!.graveyard.find(id => nameOf(s, id) === 'Segovian Angel')!;
    s = put(s, 0, 'Emeria Shepherd', 'battlefield');
    s = put(s, 0, 'Plains', 'battlefield');
    s = decide(s, { kind: 'targets', targets: [{ kind: 'object', objectId: target }] }).state;
    s = resolveAll(s);
    expect(s.pending?.kind).toBe('optional');
    s = decide(s, { kind: 'optional', accept: destination !== 'graveyard' }).state;
    if (destination !== 'graveyard') {
      expect(s.pending?.kind).toBe('optional');
      s = decide(s, { kind: 'optional', accept: destination === 'battlefield' }).state;
    }
    expect(s.objects[target]?.zone === 'graveyard').toBe(destination === 'graveyard');
    if (destination === 'battlefield') expect(onField(s, 'Segovian Angel')).toHaveLength(1);
    if (destination === 'hand') expect(s.zones[0]!.hand.some(id => nameOf(s, id) === 'Segovian Angel')).toBe(true);
  });

  it('a non-Plains only returns to hand, including a noncreature permanent', () => {
    let s = game(['Emeria Shepherd', 'Sol Ring', 'Forest']);
    s = put(s, 0, 'Sol Ring', 'graveyard');
    const target = s.zones[0]!.graveyard.find(id => nameOf(s, id) === 'Sol Ring')!;
    s = put(s, 0, 'Emeria Shepherd', 'battlefield');
    s = put(s, 0, 'Forest', 'battlefield');
    s = decide(s, { kind: 'targets', targets: [{ kind: 'object', objectId: target }] }).state;
    s = resolveAll(s);
    s = decide(s, { kind: 'optional', accept: true }).state;
    expect(s.pending?.kind).toBe('priority');
    expect(onField(s, 'Sol Ring')).toEqual([]);
    expect(s.zones[0]!.hand.some(id => nameOf(s, id) === 'Sol Ring')).toBe(true);
  });

  it('cannot return a land or resolve against a card that left its graveyard', () => {
    let s = game(['Emeria Shepherd', 'Segovian Angel', 'Plains']);
    s = put(s, 0, 'Segovian Angel', 'graveyard');
    const target = s.zones[0]!.graveyard.find(id => nameOf(s, id) === 'Segovian Angel')!;
    s = put(s, 0, 'Plains', 'graveyard');
    s = put(s, 0, 'Emeria Shepherd', 'battlefield');
    s = put(s, 0, 'Plains', 'battlefield');
    expect(s.pending).toMatchObject({ kind: 'targets', legal: [[{ kind: 'object', objectId: target }]] });
    s = decide(s, { kind: 'targets', targets: [{ kind: 'object', objectId: target }] }).state;
    s = act(s, { type: 'manual.moveCard', seat: 0, objectId: target, to: 'hand' }).state;
    s = resolveAll(s);
    expect(s.pending?.kind).toBe('priority');
    expect(onField(s, 'Segovian Angel')).toEqual([]);
  });
});

describe('Emeria, the Sky Ruin', () => {
  it.each([false, true])('with seven Plains, returning the creature is optional: %s', accept => {
    let s = game(['Emeria, the Sky Ruin', 'Segovian Angel', 'Plains']);
    s = put(s, 0, 'Emeria, the Sky Ruin', 'battlefield');
    expect(s.objects[onField(s, 'Emeria, the Sky Ruin')[0]!]!.tapped).toBe(true);
    for (let i = 0; i < 7; i++) s = put(s, 0, 'Plains', 'battlefield');
    s = put(s, 0, 'Segovian Angel', 'graveyard');
    const target = s.zones[0]!.graveyard.find(id => nameOf(s, id) === 'Segovian Angel')!;
    const turn = s.turn.number;
    s = passUntil(s, x => x.turn.number > turn && x.turn.active === 0 && x.turn.step === 'upkeep');
    expect(s.pending?.kind).toBe('targets');
    s = decide(s, { kind: 'targets', targets: [{ kind: 'object', objectId: target }] }).state;
    s = resolveAll(s);
    expect(s.pending?.kind).toBe('optional');
    s = decide(s, { kind: 'optional', accept }).state;
    expect(onField(s, 'Segovian Angel')).toHaveLength(accept ? 1 : 0);
  });

  it('checks the seven Plains at both trigger time and resolution', () => {
    let s = game(['Emeria, the Sky Ruin', 'Segovian Angel', 'Plains']);
    s = put(s, 0, 'Emeria, the Sky Ruin', 'battlefield');
    for (let i = 0; i < 6; i++) s = put(s, 0, 'Plains', 'battlefield');
    s = put(s, 0, 'Segovian Angel', 'graveyard');
    const target = s.zones[0]!.graveyard.find(id => nameOf(s, id) === 'Segovian Angel')!;
    let turn = s.turn.number;
    s = passUntil(s, x => x.turn.number > turn && x.turn.active === 0 && x.turn.step === 'upkeep');
    expect(s.stack).toHaveLength(0);
    s = put(s, 0, 'Plains', 'battlefield');
    turn = s.turn.number;
    s = passUntil(s, x => x.turn.number > turn && x.turn.active === 0 && x.turn.step === 'upkeep');
    expect(s.pending?.kind).toBe('targets');
    s = decide(s, { kind: 'targets', targets: [{ kind: 'object', objectId: target }] }).state;
    s = act(s, { type: 'manual.moveCard', seat: 0, objectId: onField(s, 'Plains')[0]!, to: 'hand' }).state;
    s = resolveAll(s);
    expect(s.pending?.kind).toBe('priority');
    expect(onField(s, 'Segovian Angel')).toEqual([]);
  });
});

describe('Scavenger Grounds', () => {
  it.each([false, true])('sacrifices %s (false=self, true=another Desert) as a cost, then exiles all graveyards', another => {
    let s = game(['Scavenger Grounds', 'Forest']);
    s = put(s, 0, 'Scavenger Grounds', 'battlefield');
    const source = onField(s, 'Scavenger Grounds')[0]!;
    if (another) s = put(s, 0, 'Scavenger Grounds', 'battlefield');
    s = put(s, 0, 'Forest', 'graveyard');
    s = put(s, 1, 'Forest', 'graveyard');
    s = mana(s, 'C', 2);
    s = activate(s, source, 1);
    if (another) {
      expect(s.pending).toMatchObject({ kind: 'chooseObjects', purpose: 'sacrifice' });
      s = decide(s, { kind: 'chooseObjects', objectIds: [onField(s, 'Scavenger Grounds').find(id => id !== source)!] }).state;
    }
    expect(s.zones[0]!.graveyard.some(id => nameOf(s, id) === 'Scavenger Grounds')).toBe(true);
    expect(onField(s, 'Scavenger Grounds')).toHaveLength(another ? 1 : 0);
    s = resolveAll(s);
    expect(s.zones[0]!.graveyard).toEqual([]);
    expect(s.zones[1]!.graveyard).toEqual([]);
    expect(s.zones[0]!.exile.map(id => nameOf(s, id))).toEqual(expect.arrayContaining(['Forest', 'Scavenger Grounds']));
  });
});
