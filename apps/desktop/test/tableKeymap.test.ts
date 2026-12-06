import { describe, expect, it } from 'vitest';
import type { ObjectView, PlayerView } from '@mtg-runner/engine';
import { cardKeyActions, cardKeyLabel, cardKeyOf, chordOf, commandOf, findConflict, keymapOf, nextTableStep, tableGlobalOf } from '../src/ui/tableKeymap';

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
    expect(tableGlobalOf(key(' '))).toBe('nextStep');
    expect(tableGlobalOf(key(' ', { ctrlKey: true }))).toBeNull();
    expect(tableGlobalOf(key('?', { shiftKey: true }))).toBe('help');
    // C and X are not the piles at the hand-played table; X is a card key
    expect(tableGlobalOf(key('c'))).toBeNull();
    expect(tableGlobalOf(key('x'))).toBeNull();
    expect(tableGlobalOf(key('g'))).toBeNull();
  });

  it('walks the step bar: main 1 to combat to main 2 to end, then nothing', () => {
    expect(nextTableStep('untap')).toBe('upkeep');
    expect(nextTableStep('main1')).toBe('beginCombat');
    expect(nextTableStep('beginCombat')).toBe('main2');
    expect(nextTableStep('main2')).toBe('end');
    expect(nextTableStep('end')).toBeNull();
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

  it('F turns a face-down permanent face up; X does not copy it', () => {
    const down = card(4, { oracleId: 'moon', faceDown: true });
    expect(cardKeyActions('transform', [down, card(3, { oracleId: 'moon' })], view, 0)).toEqual([
      { type: 'manual.turnFaceUp', seat: 0, objectId: 4 },
      { type: 'manual.transform', seat: 0, objectId: 3 },
    ]);
    expect(cardKeyActions('copy', [down], view, 0)).toEqual([]);
  });

  it('X copies anything not in a hand; R reveals your own hand, face-down exile and face-down permanents only', () => {
    expect(cardKeyActions('copy', [card(1, { types: ['Artifact'] }), card(2, { zone: 'hand' })], view, 0)).toEqual([
      { type: 'manual.copyToken', seat: 0, objectId: 1 },
    ]);
    const cards = [card(1, { zone: 'hand' }), card(2, { zone: 'exile', faceDown: true }), card(3, { zone: 'exile' }), card(4, { zone: 'hand', owner: 1 })];
    expect(cardKeyActions('reveal', cards, view, 0)).toEqual([
      { type: 'manual.reveal', seat: 0, objectIds: [1, 2], to: 'all', until: 'endOfTurn' },
    ]);
    expect(cardKeyActions('reveal', [card(1)], view, 0)).toEqual([]);
    // a face-down permanent is shown by whoever controls it
    const down = [card(5, { faceDown: true }), card(6, { faceDown: true, controller: 1 })];
    expect(cardKeyActions('reveal', down, view, 0)).toEqual([
      { type: 'manual.reveal', seat: 0, objectIds: [5], to: 'all', until: 'endOfTurn' },
    ]);
  });

  it('the aiming keys send nothing by themselves', () => {
    for (const kind of ['attach', 'arrow', 'counters'] as const) expect(cardKeyActions(kind, [card(1)], view, 0)).toEqual([]);
  });
});

describe('keys you move', () => {
  it('reads a chord the way the table binds it', () => {
    expect(chordOf(key('G', { shiftKey: true }))).toEqual({ key: 'g', shift: true });
    expect(chordOf(key('+', { shiftKey: true }))).toEqual({ key: '+' });
    expect(chordOf(key('z', { metaKey: true }))).toEqual({ key: 'z', ctrl: true });
    expect(chordOf(key('F6', { shiftKey: true }))).toEqual({ key: 'F6', shift: true });
    expect(chordOf(key('Shift', { shiftKey: true }))).toBeNull();
  });

  it('follows your keys, and leaves the fixed ones where they are', () => {
    const map = keymapOf({ bindings: { tap: { key: 'y' }, draw: null }, macros: [{ id: 'm1', label: 'Lanche', chord: { key: 'q', shift: true } }] });
    expect(cardKeyOf(key('y'), map)).toBe('tap');
    expect(cardKeyOf(key('t'), map)).toBeNull();
    expect(tableGlobalOf(key('d'), map)).toBeNull();
    expect(commandOf(key('Q', { shiftKey: true }), map)).toEqual({ macro: 'm1' });
    expect(tableGlobalOf(key('z', { ctrlKey: true }), map)).toBe('undo');
    expect(tableGlobalOf(key('F1'), map)).toBe('help');
    expect(cardKeyLabel('tap', map)).toBe('Y');
  });

  it('tells who holds a key, and refuses the ones the table or the browser keeps', () => {
    const prefs = { bindings: {}, macros: [{ id: 'm1', label: 'Lanche', chord: { key: 'q' } }] };
    expect(findConflict(prefs, 'tap', { key: 'h' })).toEqual({ command: 'hand' });
    expect(findConflict(prefs, 'tap', { key: 'q' })).toEqual({ macro: 'm1' });
    expect(findConflict(prefs, { macro: 'm1' }, { key: 'q' })).toBeNull();
    expect(findConflict(prefs, 'tap', { key: 't' })).toBeNull();
    for (const c of [{ key: '1' }, { key: 'Escape' }, { key: 'z', ctrl: true as const }, { key: 'w', ctrl: true as const }, { key: 'k', alt: true as const }]) {
      expect(findConflict(prefs, 'tap', c)).toHaveProperty('reserved');
    }
  });
});
