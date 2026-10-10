import { describe, expect, it } from 'vitest';
import { autoPay, objectView, parseManaCost, type GameState } from '@mtg-runner/engine';
import { act, atStep, decide, passUntil } from '../../engine/test/helpers';
import { nameOf, nextTurn, onField, put, resolveAll } from './deckGame';
import { activate, game, mana } from './auditGame';

const move = (s: GameState, id: number, to: 'graveyard' | 'hand') => act(s, { type: 'manual.moveCard', seat: 0, objectId: id, to }).state;

describe.each(['Golgari Rot Farm', 'Rakdos Carnarium'])('%s: choose on resolution, without targeting', name => {
  it('returns itself if it is the only land, and enters tapped', () => {
    let s = put(game([name, 'Forest']), 0, name, 'battlefield');
    const land = onField(s, name)[0]!;
    expect(s.objects[land]!.tapped).toBe(true);
    expect(s.pending?.kind).toBe('priority');
    s = resolveAll(s);
    expect(s.pending).toMatchObject({ kind: 'chooseObjects', min: 1, max: 1, candidates: [land] });
    s = decide(s, { kind: 'chooseObjects', objectIds: [land] }).state;
    expect(onField(s, name)).toEqual([]);
    expect(s.zones[0]!.hand.some(id => nameOf(s, id) === name)).toBe(true);
  });

  it('chooses from lands still present after a response; its mana makes both colors', () => {
    let s = put(game([name, 'Forest']), 0, 'Forest', 'battlefield');
    const old = onField(s, 'Forest')[0]!;
    s = put(s, 0, name, 'battlefield');
    expect(s.pending?.kind).toBe('priority');
    s = move(s, old, 'graveyard');
    s = put(s, 0, 'Forest', 'battlefield');
    const fresh = onField(s, 'Forest')[0]!;
    s = resolveAll(s);
    expect(s.pending).toMatchObject({ kind: 'chooseObjects', candidates: expect.arrayContaining([fresh]) });
    s = decide(s, { kind: 'chooseObjects', objectIds: [fresh] }).state;
    s = nextTurn(s);
    expect(autoPay(s, 0, parseManaCost(name === 'Golgari Rot Farm' ? '{B}{G}' : '{B}{R}'))).toEqual(onField(s, name));
  });

  it('resolves harmlessly if no land remains', () => {
    let s = put(game([name, 'Forest']), 0, name, 'battlefield');
    expect(s.pending?.kind).toBe('priority');
    s = move(s, onField(s, name)[0]!, 'graveyard');
    s = resolveAll(s);
    expect(s.stack).toHaveLength(0);
    expect(s.pending?.kind).toBe('priority');
  });
});

describe('Bojuka Bog', () => {
  it.each([0, 1])('targets player %i, even with an initially empty graveyard, and sees cards added in response', seat => {
    let s = game(['Bojuka Bog', 'Forest']);
    s = put(s, 0, 'Bojuka Bog', 'battlefield');
    expect(s.pending).toMatchObject({ kind: 'targets', legal: [expect.arrayContaining([{ kind: 'player', seat: 0 }, { kind: 'player', seat: 1 }])] });
    expect(s.objects[onField(s, 'Bojuka Bog')[0]!]!.tapped).toBe(true);
    s = decide(s, { kind: 'targets', targets: [{ kind: 'player', seat }] }).state;
    s = put(s, seat, 'Forest', 'graveyard');
    s = move(s, onField(s, 'Bojuka Bog')[0]!, 'hand');
    s = resolveAll(s);
    expect(s.zones[seat]!.graveyard).toEqual([]);
    expect(s.zones[seat]!.exile.map(id => nameOf(s, id))).toEqual(['Forest']);
  });
});

describe('Underground Mortuary', () => {
  it.each(['top', 'graveyard'] as const)('surveils to %s and supplies mana through its basic types', to => {
    let s = put(game(['Underground Mortuary', 'Forest']), 0, 'Underground Mortuary', 'battlefield');
    const id = onField(s, 'Underground Mortuary')[0]!;
    expect(s.objects[id]!.tapped).toBe(true);
    const top = s.zones[0]!.library[0]!;
    const cardId = s.objects[top]!.cardId;
    s = resolveAll(s);
    expect(s.pending?.kind).toBe('arrangeTop');
    s = decide(s, { kind: 'arrangeTop', placements: [{ objectId: top, to }] }).state;
    expect(s.zones[0]![to === 'top' ? 'library' : 'graveyard'].some(id => s.objects[id]!.cardId === cardId)).toBe(true);
    s = nextTurn(s);
    expect(autoPay(s, 0, parseManaCost('{B}'))).toEqual([id]);
    expect(autoPay(s, 0, parseManaCost('{G}'))).toEqual([id]);
  });
});

describe("Bonders' Enclave", () => {
  it('checks power only on activation and cannot pay its own tap cost twice', () => {
    let s = put(game(["Bonders' Enclave", 'Forest', 'Segovian Angel']), 0, "Bonders' Enclave", 'battlefield');
    const id = onField(s, "Bonders' Enclave")[0]!;
    s = mana(s, 'C', 3);
    expect(s.pending?.kind === 'priority' && s.pending.options.some(o => o.kind === 'activate' && o.objectId === id)).toBe(false);
    s = put(s, 0, 'Segovian Angel', 'battlefield');
    const angel = onField(s, 'Segovian Angel')[0]!;
    s = act(s, { type: 'manual.setCounters', seat: 0, objectId: angel, counter: '+1/+1', count: 3 }).state;
    s = activate(s, id, 1);
    expect(s.objects[id]!.tapped).toBe(true);
    const hand = s.zones[0]!.hand.length;
    s = move(s, angel, 'graveyard');
    s = resolveAll(s);
    expect(s.zones[0]!.hand).toHaveLength(hand + 1);
  });
});

describe("Slayers' Stronghold", () => {
  it('grants +2/+0, vigilance and haste to any creature until cleanup', () => {
    let s = game(["Slayers' Stronghold", 'Forest'], ['Segovian Angel', 'Forest']);
    s = put(s, 0, "Slayers' Stronghold", 'battlefield');
    s = put(s, 1, 'Segovian Angel', 'battlefield');
    const id = onField(s, "Slayers' Stronghold")[0]!;
    const angel = onField(s, 'Segovian Angel')[0]!;
    s = mana(mana(s, 'R', 1), 'W', 1);
    s = activate(s, id, 1);
    s = decide(s, { kind: 'targets', targets: [{ kind: 'object', objectId: angel }] }).state;
    s = resolveAll(s);
    expect(objectView(s, angel)).toMatchObject({ power: 3, toughness: 1, keywords: expect.arrayContaining(['vigilance', 'haste']) });
    s = passUntil(s, atStep(1, 'main1'));
    expect(objectView(s, angel).power).toBe(1);
    expect(objectView(s, angel).keywords).not.toContain('haste');
  });
});

describe('Throne of the High City', () => {
  it('sacrifices as a cost and becomes monarch only on resolution', () => {
    let s = put(game(['Throne of the High City', 'Forest']), 0, 'Throne of the High City', 'battlefield');
    s = mana(s, 'C', 4);
    s = activate(s, onField(s, 'Throne of the High City')[0]!, 1);
    expect(onField(s, 'Throne of the High City')).toEqual([]);
    expect(s.designations.monarch).not.toBe(0);
    s = resolveAll(s);
    expect(s.designations.monarch).toBe(0);
  });
});

describe("Rogue's Passage", () => {
  it('makes a creature unblockable for this turn only', () => {
    let s = put(game(["Rogue's Passage", 'Forest', 'Segovian Angel']), 0, "Rogue's Passage", 'battlefield');
    s = put(s, 0, 'Segovian Angel', 'battlefield');
    const angel = onField(s, 'Segovian Angel')[0]!;
    s = mana(s, 'C', 4);
    s = activate(s, onField(s, "Rogue's Passage")[0]!, 1);
    s = decide(s, { kind: 'targets', targets: [{ kind: 'object', objectId: angel }] }).state;
    s = resolveAll(s);
    expect(s.objects[angel]!.modifiers.flatMap(m => m.flags ?? [])).toContain('unblockable');
    s = passUntil(s, atStep(1, 'main1'));
    expect(s.objects[angel]!.modifiers.flatMap(m => m.flags ?? [])).not.toContain('unblockable');
  });
});
