import { describe, expect, it } from 'vitest';
import type { ObjectView, PlayerView } from '@mtg-runner/engine';
import { cardKeyActions, cardKeyOf, tableGlobalOf } from '../src/ui/tableKeymap';

const key = (k: string, mods: Partial<KeyboardEvent> = {}) =>
  ({ key: k, shiftKey: false, ctrlKey: false, metaKey: false, altKey: false, ...mods }) as KeyboardEvent;

function card(objectId: number, over: Partial<ObjectView> = {}): ObjectView {
  return {
    objectId,
    oracleId: 'bear',
    zone: 'battlefield',
    owner: 0,
    controller: 0,
    tapped: false,
    faceDown: false,
    types: ['Creature'],
    counters: {},
    modifiers: [],
    ...over,
  } as unknown as ObjectView;
}

const view = { defs: { bear: { faces: [{}] }, moon: { faces: [{}, {}] } } } as unknown as PlayerView;

describe('the hand-played table keymap', () => {
  it('reads the card keys, leaving Shift+letter and Ctrl/Alt/Cmd to the globals', () => {
    expect(cardKeyOf(key('t'))).toBe('tap');
    expect(cardKeyOf(key('T'))).toBe('tap');
    expect(cardKeyOf(key('G', { shiftKey: true }))).toBeNull();
    expect(cardKeyOf(key('+', { shiftKey: true }))).toBe('plusOne');
    expect(cardKeyOf(key('_', { shiftKey: true }))).toBe('minusOne');
    expect(cardKeyOf(key('t', { ctrlKey: true }))).toBeNull();
    expect(cardKeyOf(key('d'))).toBeNull();
    expect(cardKeyOf(key('Enter'))).toBeNull();
    expect(['t', 'h', 'g', 'e', 'l', 'b', 'k', 'f', 'a', 'w', 'j', 'x', 'r'].map((k) => cardKeyOf(key(k)))).not.toContain(null);
  });

  it('reads the globals', () => {
    expect(tableGlobalOf(key('G', { shiftKey: true }))).toBe('graveyard');
    expect(tableGlobalOf(key('E', { shiftKey: true }))).toBe('exile');
    expect(tableGlobalOf(key('F', { shiftKey: true }))).toBe('flush');
    expect(tableGlobalOf(key('a', { ctrlKey: true }))).toBe('selectField');
    expect(tableGlobalOf(key('z', { metaKey: true }))).toBe('undo');
    expect(tableGlobalOf(key('z'))).toBe('kit');
    expect(tableGlobalOf(key('n'))).toBe('tokens');
    expect(tableGlobalOf(key('d'))).toBe('draw');
    expect(tableGlobalOf(key('u'))).toBe('startTurn');
    expect(tableGlobalOf(key('F6'))).toBe('passTurn');
    expect(tableGlobalOf(key('?', { shiftKey: true }))).toBe('help');
    // C and X are not the piles at the hand-played table; X is a card key
    expect(tableGlobalOf(key('c'))).toBeNull();
    expect(tableGlobalOf(key('x'))).toBeNull();
    expect(tableGlobalOf(key('g'))).toBeNull();
  });

  it('T toggles one card, and taps the untapped ones of a mixed selection first', () => {
    expect(cardKeyActions('tap', [card(1, { tapped: true })], view, 0)).toEqual([{ type: 'manual.tap', seat: 0, objectId: 1, tapped: false }]);
    const mixed = [card(1, { tapped: true }), card(2), card(3, { zone: 'hand' })];
    expect(cardKeyActions('tap', mixed, view, 0)).toEqual([{ type: 'manual.tap', seat: 0, objectId: 2, tapped: true }]);
  });

  it('moves one card with moveCard, a selection with one moveCards, skipping what is already there', () => {
    expect(cardKeyActions('libraryBottom', [card(1)], view, 0)).toEqual([
      { type: 'manual.moveCard', seat: 0, objectId: 1, to: 'library', position: 'bottom' },
    ]);
    expect(cardKeyActions('graveyard', [card(1), card(2, { zone: 'graveyard' }), card(3)], view, 0)).toEqual([
      { type: 'manual.moveCards', seat: 0, objectIds: [1, 3], to: 'graveyard' },
    ]);
    expect(cardKeyActions('hand', [card(1, { zone: 'hand' })], view, 0)).toEqual([]);
    expect(cardKeyActions('stack', [card(1)], view, 0)).toEqual([{ type: 'manual.moveCard', seat: 0, objectId: 1, to: 'stack' }]);
  });

  it('+ and _ put a counter on creatures only; F transforms only double-faced permanents', () => {
    const land = card(2, { types: ['Land'] });
    expect(cardKeyActions('plusOne', [card(1), land], view, 0)).toEqual([
      { type: 'manual.adjustCounters', seat: 0, objectId: 1, counter: '+1/+1', delta: 1 },
    ]);
    expect(cardKeyActions('minusOne', [card(1)], view, 0)).toEqual([
      { type: 'manual.adjustCounters', seat: 0, objectId: 1, counter: '-1/-1', delta: 1 },
    ]);
    expect(cardKeyActions('transform', [card(1), card(3, { oracleId: 'moon' })], view, 0)).toEqual([
      { type: 'manual.transform', seat: 0, objectId: 3 },
    ]);
  });

  it('X copies anything not in a hand; R reveals your own hand and face-down exile only', () => {
    expect(cardKeyActions('copy', [card(1, { types: ['Artifact'] }), card(2, { zone: 'hand' })], view, 0)).toEqual([
      { type: 'manual.copyToken', seat: 0, objectId: 1 },
    ]);
    const cards = [card(1, { zone: 'hand' }), card(2, { zone: 'exile', faceDown: true }), card(3, { zone: 'exile' }), card(4, { zone: 'hand', owner: 1 })];
    expect(cardKeyActions('reveal', cards, view, 0)).toEqual([
      { type: 'manual.reveal', seat: 0, objectIds: [1, 2], to: 'all', until: 'endOfTurn' },
    ]);
    expect(cardKeyActions('reveal', [card(1)], view, 0)).toEqual([]);
  });

  it('the aiming keys send nothing by themselves', () => {
    for (const kind of ['attach', 'arrow', 'counters'] as const) expect(cardKeyActions(kind, [card(1)], view, 0)).toEqual([]);
  });
});
