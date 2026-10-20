import { describe, expect, it } from 'vitest';
import type { PlayerView, TokenSpec } from '@mtg-runner/engine';
import { bindKey, cleanKeyPrefs, deleteMacro, EMPTY_KEY_PREFS, expandMacro, exportKeyPrefs, importKeyPrefs, resetKey, saveMacro, type Macro } from '../src/game/keyPrefs';
import { keymapOf } from '../src/ui/tableKeymap';

const SNACK: TokenSpec = { name: 'Test Snack', colors: [], types: ['Artifact'], subtypes: ['Food'], keywords: [] };
const snacks: Macro = { id: 'm1', label: 'Lanche ×3', steps: [{ do: 'createToken', token: SNACK, count: 3 }], chord: { key: 'q' } };
const view = { players: [{ seat: 0, lost: false }, { seat: 1, lost: false }, { seat: 2, lost: true }], battlefield: [], zones: [] } as unknown as PlayerView;

describe('your keys and macros', () => {
  it('moving a key takes it from whoever had it; reset brings the default back', () => {
    let prefs = bindKey(EMPTY_KEY_PREFS, 'tap', { key: 'h' });
    expect(keymapOf(prefs).chords.tap).toEqual({ key: 'h' });
    expect(keymapOf(prefs).chords.hand).toBeNull();
    prefs = bindKey(prefs, 'hand', { key: 't' });
    expect(keymapOf(prefs).chords.hand).toEqual({ key: 't' });
    prefs = resetKey(prefs, 'tap');
    expect(keymapOf(prefs).chords.tap).toEqual({ key: 't' });
    expect(keymapOf(prefs).chords.hand).toBeNull();
    // a key the table keeps changes nothing
    expect(bindKey(prefs, 'tap', { key: 'Escape' })).toBe(prefs);
  });

  it('a macro takes its key like any command, and loses nothing else when deleted', () => {
    let prefs = saveMacro(EMPTY_KEY_PREFS, { ...snacks, chord: { key: 't' } });
    expect(keymapOf(prefs).chords.tap).toBeNull();
    expect(keymapOf(prefs).byChord.get('t')).toEqual({ macro: 'm1' });
    prefs = deleteMacro(prefs, 'm1');
    expect(prefs.macros).toEqual([]);
  });

  it('keeps a swap and drops what makes no sense when reading a file', () => {
    const read = cleanKeyPrefs({
      bindings: { tap: { key: 'h' }, hand: { key: 't' }, nonsense: { key: 'p' }, draw: { key: 'Escape' }, kit: null },
      macros: [
        snacks,
        { id: 'm2', label: 'quebrada', steps: [{ do: 'tapSelf', tapped: true }, { do: 'explode' }] },
        { id: 'm3', label: 'mesma tecla', steps: [{ do: 'roll', sides: 20 }], chord: { key: 'q' } },
        { id: 'm1', label: 'repetida', steps: [{ do: 'shuffle' }] },
      ],
    });
    expect(read.bindings).toEqual({ tap: { key: 'h' }, hand: { key: 't' }, kit: null });
    expect(read.macros.map((m) => m.id)).toEqual(['m1', 'm3']);
    expect(read.macros[1]!.chord).toBeUndefined();
    expect(cleanKeyPrefs('lixo')).toEqual(EMPTY_KEY_PREFS);
  });

  it('exports and imports the same prefs; anything else is not a file of keys', () => {
    const prefs = saveMacro(bindKey(EMPTY_KEY_PREFS, 'tap', { key: 'y' }), snacks);
    expect(importKeyPrefs(exportKeyPrefs(prefs))).toEqual(prefs);
    expect(importKeyPrefs('{"oi": 1}')).toBeNull();
    expect(importKeyPrefs('não é json')).toBeNull();
  });

  it('sends one gesture as is, several as one sequence', () => {
    expect(expandMacro(view, 0, snacks)).toEqual({ type: 'manual.createToken', seat: 0, token: SNACK, count: 3 });
    const drain: Macro = { id: 'm2', label: 'Drenar 1', steps: [{ do: 'drain', amount: 1 }, { do: 'draw', count: 1 }] };
    expect(expandMacro(view, 0, drain)).toEqual({
      type: 'manual.sequence',
      seat: 0,
      label: 'Drenar 1',
      actions: [
        { type: 'manual.adjustLife', seat: 0, player: 1, delta: -1 },
        { type: 'manual.adjustLife', seat: 0, player: 0, delta: 1 },
        { type: 'manual.draw', seat: 0, player: 0, count: 1 },
      ],
    });
  });
});
