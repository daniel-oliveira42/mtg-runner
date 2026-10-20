/**
 * Your keys and your macros at the hand-played table (tableKeymap.ts). Same
 * shape as settings.ts: a JSON object in localStorage, checked field by field
 * when read, so a hand-edited or imported file never breaks the table — what
 * does not make sense is dropped. Only this browser sees it; export and import
 * carry it to another one.
 *
 * A macro is a few table steps (the card assists' format, ADR-034, without
 * the steps that act on a card) that one key or one click sends as a single
 * `manual.sequence`: one undo, all or nothing.
 */
import { useSyncExternalStore } from 'react';
import { expandSteps, type Action, type MacroStep, type PlayerView, type Seat, type TokenSpec } from '@mtg-runner/engine';
import {
  COMMAND_IDS,
  DEFAULT_CHORDS,
  chordId,
  findConflict,
  reservedReason,
  type BindTarget,
  type Chord,
  type CommandId,
  type KeyBindings,
} from '../ui/tableKeymap';

export interface Macro {
  id: string;
  label: string;
  steps: MacroStep[];
  chord?: Chord;
}

export interface KeyPrefs extends KeyBindings {
  macros: Macro[];
}

export const EMPTY_KEY_PREFS: KeyPrefs = { bindings: {}, macros: [] };

/** Steps one macro holds — each may stand for a few gestures (life for each opponent). */
export const MACRO_STEPS_MAX = 12;
export const MACRO_LABEL_MAX = 40;
const MACROS_MAX = 40;

const KEY_PREFS_KEY = 'mtg-runner:keys';

const isInt = (n: unknown, min: number, max: number): n is number => Number.isInteger(n) && (n as number) >= min && (n as number) <= max;
const isText = (s: unknown, max: number): s is string => typeof s === 'string' && s.trim().length > 0 && s.length <= max;
const isTexts = (a: unknown): a is string[] => Array.isArray(a) && a.every((s) => typeof s === 'string');

function cleanChord(raw: unknown): Chord | null {
  if (!raw || typeof raw !== 'object') return null;
  const c = raw as Record<string, unknown>;
  if (typeof c.key !== 'string' || c.key.length === 0 || c.key.length > 20) return null;
  return {
    key: [...c.key].length === 1 ? c.key.toLowerCase() : c.key,
    ...(c.ctrl === true ? { ctrl: true as const } : {}),
    ...(c.alt === true ? { alt: true as const } : {}),
    ...(c.shift === true ? { shift: true as const } : {}),
  };
}

function cleanToken(raw: unknown): TokenSpec | null {
  if (!raw || typeof raw !== 'object') return null;
  const t = raw as Partial<TokenSpec>;
  if (!isText(t.name, 80) || !isTexts(t.colors) || !isTexts(t.types) || !isTexts(t.subtypes) || !isTexts(t.keywords)) return null;
  if (t.power !== undefined && !Number.isInteger(t.power)) return null;
  if (t.toughness !== undefined && !Number.isInteger(t.toughness)) return null;
  // the rest of a spec (art, text, a copy) rides along as the token window made it; the engine checks it again
  return t as TokenSpec;
}

/** A step as stored, or null when it is not one a macro may hold. */
export function cleanStep(raw: unknown): MacroStep | null {
  if (!raw || typeof raw !== 'object') return null;
  const s = raw as Record<string, unknown>;
  switch (s.do) {
    case 'createToken': {
      const token = cleanToken(s.token);
      if (!token || (s.count !== undefined && !isInt(s.count, 1, 99))) return null;
      return { do: 'createToken', token, ...(s.count !== undefined ? { count: s.count as number } : {}) };
    }
    case 'adjustLife':
      return (s.who === 'you' || s.who === 'opponents' || s.who === 'each') && isInt(s.delta, -999, 999) && s.delta !== 0
        ? { do: 'adjustLife', who: s.who, delta: s.delta } : null;
    case 'drain':
      return isInt(s.amount, 1, 999) ? { do: 'drain', amount: s.amount } : null;
    case 'draw':
    case 'mill':
    case 'lookTop':
    case 'revealTop':
      return isInt(s.count, 1, 99) ? { do: s.do, count: s.count } : null;
    case 'searchLibrary':
    case 'shuffle':
    case 'monarch':
    case 'initiative':
    case 'untapAll':
      return { do: s.do };
    case 'roll':
      return isInt(s.sides, 2, 1000) ? { do: 'roll', sides: s.sides } : null;
    case 'playerCounter':
      return (s.who === 'you' || s.who === 'opponents') && isText(s.counter, 40) && isInt(s.delta, -99, 99) && s.delta !== 0
        ? { do: 'playerCounter', who: s.who, counter: s.counter, delta: s.delta } : null;
    case 'emblem':
      return isText(s.name, 80) && typeof s.text === 'string' && s.text.length <= 500 ? { do: 'emblem', name: s.name, text: s.text } : null;
    default:
      // card steps, the scripted game's extra combat, anything unknown
      return null;
  }
}

function cleanMacro(raw: unknown): Macro | null {
  if (!raw || typeof raw !== 'object') return null;
  const m = raw as Record<string, unknown>;
  if (!isText(m.id, 40) || !isText(m.label, MACRO_LABEL_MAX) || !Array.isArray(m.steps)) return null;
  const steps = m.steps.slice(0, MACRO_STEPS_MAX).map(cleanStep).filter((s): s is MacroStep => s !== null);
  if (steps.length === 0) return null;
  const chord = cleanChord(m.chord);
  return { id: m.id, label: m.label.trim(), steps, ...(chord ? { chord } : {}) };
}

/**
 * Prefs as read from storage or an import: unknown commands, broken macros and
 * keys the table keeps for itself are dropped; a key bound twice stays with
 * whoever came first.
 */
export function cleanKeyPrefs(raw: unknown): KeyPrefs {
  if (!raw || typeof raw !== 'object') return EMPTY_KEY_PREFS;
  const r = raw as Record<string, unknown>;
  const stored = r.bindings && typeof r.bindings === 'object' ? (r.bindings as Record<string, unknown>) : {};
  // the keys you chose claim their chords first, so a swap (T ↔ H) survives;
  // a default whose chord was claimed is left without a key
  const bindings: Partial<Record<CommandId, Chord | null>> = {};
  const claimed = new Set<string>();
  for (const id of COMMAND_IDS) {
    if (!(id in stored)) continue;
    const chord = cleanChord(stored[id]);
    if (chord && !reservedReason(chord) && !claimed.has(chordId(chord))) {
      bindings[id] = chord;
      claimed.add(chordId(chord));
    } else if (stored[id] === null) bindings[id] = null;
  }
  for (const id of COMMAND_IDS) {
    if (!(id in bindings) && claimed.has(chordId(DEFAULT_CHORDS[id]))) bindings[id] = null;
  }
  let prefs: KeyPrefs = { bindings, macros: [] };
  const seen = new Set<string>();
  for (const m of (Array.isArray(r.macros) ? r.macros : []).slice(0, MACROS_MAX)) {
    const macro = cleanMacro(m);
    if (!macro || seen.has(macro.id)) continue;
    seen.add(macro.id);
    const { chord, ...rest } = macro;
    const keep = chord && !findConflict(prefs, { macro: macro.id }, chord);
    prefs = { ...prefs, macros: [...prefs.macros, keep ? macro : rest] };
  }
  return prefs;
}

export function loadKeyPrefs(): KeyPrefs {
  try {
    const raw = localStorage.getItem(KEY_PREFS_KEY);
    return raw ? cleanKeyPrefs(JSON.parse(raw)) : EMPTY_KEY_PREFS;
  } catch {
    return EMPTY_KEY_PREFS;
  }
}

function saveKeyPrefs(prefs: KeyPrefs): void {
  try {
    localStorage.setItem(KEY_PREFS_KEY, JSON.stringify(prefs));
  } catch {
    // private window / storage disabled — the keys just won't survive a reload
  }
}

let current: KeyPrefs = loadKeyPrefs();
const listeners = new Set<() => void>();

export function subscribeKeyPrefs(listener: () => void): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

export function getKeyPrefs(): KeyPrefs {
  return current;
}

export function setKeyPrefs(next: KeyPrefs): void {
  current = next;
  saveKeyPrefs(current);
  for (const l of listeners) l();
}

export function useKeyPrefs(): KeyPrefs {
  return useSyncExternalStore(subscribeKeyPrefs, getKeyPrefs);
}

/**
 * `target` takes `chord` (or loses its key with null). Whoever held that key
 * loses it — the settings asked first. A key the table keeps is refused: the
 * prefs come back unchanged.
 */
export function bindKey(prefs: KeyPrefs, target: BindTarget, chord: Chord | null): KeyPrefs {
  let next = prefs;
  if (chord) {
    const conflict = findConflict(prefs, target, chord);
    if (conflict && 'reserved' in conflict) return prefs;
    if (conflict && 'command' in conflict) next = { ...next, bindings: { ...next.bindings, [conflict.command]: null } };
    if (conflict && 'macro' in conflict) next = { ...next, macros: next.macros.map((m) => (m.id === conflict.macro ? withoutChord(m) : m)) };
  }
  if (typeof target === 'object') {
    return { ...next, macros: next.macros.map((m) => (m.id !== target.macro ? m : chord ? { ...m, chord } : withoutChord(m))) };
  }
  return { ...next, bindings: { ...next.bindings, [target]: chord } };
}

/** `id` back to its key out of the box, taken from whoever has it now. */
export function resetKey(prefs: KeyPrefs, id: CommandId): KeyPrefs {
  const { [id]: _gone, ...bindings } = prefs.bindings;
  const without = { ...prefs, bindings };
  return findConflict(without, id, DEFAULT_CHORDS[id]) ? bindKey(without, id, DEFAULT_CHORDS[id]) : without;
}

function withoutChord(m: Macro): Macro {
  const { chord: _gone, ...rest } = m;
  return rest;
}

/** Saves a new macro or replaces the one with the same id. Its key is bound like any other (the old holder loses it). */
export function saveMacro(prefs: KeyPrefs, macro: Macro): KeyPrefs {
  const { chord, ...rest } = macro;
  const exists = prefs.macros.some((m) => m.id === macro.id);
  const macros = exists ? prefs.macros.map((m) => (m.id === macro.id ? rest : m)) : [...prefs.macros, rest];
  return bindKey({ ...prefs, macros }, { macro: macro.id }, chord ?? null);
}

export function deleteMacro(prefs: KeyPrefs, id: string): KeyPrefs {
  return { ...prefs, macros: prefs.macros.filter((m) => m.id !== id) };
}

export function newMacroId(): string {
  return `m${Date.now().toString(36)}${Math.floor(Math.random() * 1e6).toString(36)}`;
}

export function exportKeyPrefs(prefs: KeyPrefs): string {
  return JSON.stringify({ kind: 'mtg-runner/keys', version: 1, ...prefs }, null, 2);
}

/** The prefs in a file you exported, or null when it is not one. */
export function importKeyPrefs(text: string): KeyPrefs | null {
  try {
    const raw = JSON.parse(text) as Record<string, unknown>;
    if (!raw || typeof raw !== 'object' || (!('bindings' in raw) && !('macros' in raw))) return null;
    return cleanKeyPrefs(raw);
  } catch {
    return null;
  }
}

/**
 * What a macro sends for `seat`: its one gesture as is (3 Food in one
 * createToken is already one undo), or the gestures as one `manual.sequence`.
 */
export function expandMacro(view: PlayerView, seat: Seat, macro: Macro): Action | null {
  const actions = expandSteps(view, seat, macro.steps);
  if (actions.length === 0) return null;
  if (actions.length === 1) return actions[0]!;
  return { type: 'manual.sequence', seat, label: macro.label, actions };
}
