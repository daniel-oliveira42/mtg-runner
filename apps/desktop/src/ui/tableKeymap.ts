import { tr } from '../i18n';
/**
 * The hand-played table's keyboard, in one place (polimento §3.3). A card key
 * acts on the card under the pointer — or on the whole selection when that
 * card is part of it, or on the card whose menu is open. The globals act on
 * the table. The scripted game keeps its own map in useShortcuts.ts.
 *
 * Every key but a few fixed ones (Esc, Enter, ?/F1, Ctrl+Z, the focus digits,
 * = and −) can be moved, and your macros take keys too (game/keyPrefs.ts).
 * The defaults are the map of §3.3.
 *
 * Everything here is pure: which key means what, the label the menus and the
 * help show, and the actions a card key sends. Finding the card under the
 * pointer and opening menus or aiming is the table's (useCardKeys.ts).
 */
import { TABLE_STEPS, type Action, type ObjectView, type PlayerView, type Seat, type Step, type TableStep, type Zone } from '@mtg-runner/engine';
import { canReveal } from './cardFaces';

export type CardKey =
  | 'tap'
  | 'hand'
  | 'graveyard'
  | 'exile'
  | 'libraryTop'
  | 'libraryBottom'
  | 'stack'
  | 'transform'
  | 'attach'
  | 'arrow'
  | 'counters'
  | 'plusOne'
  | 'minusOne'
  | 'copy'
  | 'reveal';

export type TableGlobal =
  | 'passTurn'
  | 'nextStep'
  | 'draw'
  | 'startTurn'
  | 'tokens'
  | 'kit'
  | 'undo'
  | 'selectField'
  | 'graveyard'
  | 'exile'
  | 'flush'
  | 'help';

/** A key as the table binds it: `key` is a letter in lower case, a symbol as typed or a named key (F6); `ctrl` is Ctrl or Cmd. */
export interface Chord {
  key: string;
  ctrl?: true;
  alt?: true;
  shift?: true;
}

/** The table's globals that can take another key. */
export type GlobalCommand = 'passTurn' | 'draw' | 'startTurn' | 'tokens' | 'kit' | 'selectField' | 'openGraveyard' | 'openExile' | 'flush';

/** Everything a key can be bound to besides a macro. Stored as is in the exported keys. */
export type CommandId = CardKey | GlobalCommand;

const GLOBAL_OF: Record<GlobalCommand, TableGlobal> = {
  passTurn: 'passTurn',
  draw: 'draw',
  startTurn: 'startTurn',
  tokens: 'tokens',
  kit: 'kit',
  selectField: 'selectField',
  openGraveyard: 'graveyard',
  openExile: 'exile',
  flush: 'flush',
};

const chord = (key: string, mods: Omit<Chord, 'key'> = {}): Chord => ({ key, ...mods });

/** The keys out of the box (polimento §3.3). */
export const DEFAULT_CHORDS: Readonly<Record<CommandId, Chord>> = {
  tap: chord('t'),
  hand: chord('h'),
  graveyard: chord('g'),
  exile: chord('e'),
  libraryTop: chord('l'),
  libraryBottom: chord('b'),
  stack: chord('k'),
  transform: chord('f'),
  attach: chord('a'),
  arrow: chord('w'),
  counters: chord('j'),
  plusOne: chord('+'),
  minusOne: chord('_'),
  copy: chord('x'),
  reveal: chord('r'),
  passTurn: chord('F6'),
  startTurn: chord('u'),
  draw: chord('d'),
  tokens: chord('n'),
  kit: chord('z'),
  selectField: chord('a', { ctrl: true }),
  openGraveyard: chord('g', { shift: true }),
  openExile: chord('e', { shift: true }),
  flush: chord('f', { shift: true }),
};

export const COMMAND_IDS = Object.keys(DEFAULT_CHORDS) as CommandId[];
export const CARD_COMMANDS = COMMAND_IDS.filter((id) => !(id in GLOBAL_OF)) as CardKey[];
export const GLOBAL_COMMANDS = Object.keys(GLOBAL_OF) as GlobalCommand[];

const CARD_KEY_LABEL: Record<CardKey, () => string> = {
  tap: () => tr("Virar / desvirar"),
  hand: () => tr("Para a mão"),
  graveyard: () => tr("Para o cemitério"),
  exile: () => tr("Para o exílio"),
  libraryTop: () => tr("Para o topo do grimório"),
  libraryBottom: () => tr("Para o fundo do grimório"),
  stack: () => tr("Para a pilha"),
  transform: () => tr("Transformar ou virar para cima"),
  attach: () => tr("Anexar a… (clique na permanente; Esc cancela)"),
  arrow: () => tr("Seta (clique no alvo; Esc cancela)"),
  counters: () => tr("Marcadores… (abre o menu da carta)"),
  plusOne: () => tr("Marcador +1/+1"),
  minusOne: () => tr("Marcador −1/−1"),
  copy: () => tr("Criar ficha cópia"),
  reveal: () => tr("Revelar a todos (mão ou exílio virado)"),
};

const GLOBAL_LABEL: Record<GlobalCommand, () => string> = {
  passTurn: () => tr("Passar o turno — o próximo jogador começa no Desvirar. Nada acontece sozinho."),
  startTurn: () => tr("Começar turno: desvira o que pode, compra 1 e vai para Principal"),
  draw: () => tr("Comprar 1"),
  tokens: () => tr("Nova ficha: sugestões do deck, recentes ou livre"),
  kit: () => tr("Abrir / fechar o kit manual"),
  selectField: () => tr("Selecionar as permanentes do seu campo"),
  openGraveyard: () => tr("Abrir / fechar o seu cemitério"),
  openExile: () => tr("Abrir / fechar o seu exílio. Com uma das duas abertas, a outra tecla troca de zona no mesmo jogador"),
  flush: () => tr("Pular animações enfileiradas"),
};

export function commandLabel(id: CommandId): string {
  return id in GLOBAL_OF ? GLOBAL_LABEL[id as GlobalCommand]() : CARD_KEY_LABEL[id as CardKey]();
}

/** The short name a list of keys shows (the settings); the help keeps the long one. */
const SHORT_NAME: Partial<Record<CommandId, () => string>> = {
  attach: () => tr("Anexar a…"),
  arrow: () => tr("Seta"),
  counters: () => tr("Marcadores…"),
  reveal: () => tr("Revelar a todos"),
  passTurn: () => tr("Passar o turno"),
  startTurn: () => tr("Começar turno"),
  tokens: () => tr("Nova ficha"),
  kit: () => tr("Kit manual"),
  selectField: () => tr("Selecionar seu campo"),
  openGraveyard: () => tr("Seu cemitério"),
  openExile: () => tr("Seu exílio"),
};

export function commandName(id: CommandId): string {
  return SHORT_NAME[id]?.() ?? commandLabel(id);
}

type Mods = Pick<KeyboardEvent, 'key' | 'shiftKey' | 'ctrlKey' | 'metaKey' | 'altKey'>;

const MODIFIER_KEYS = new Set(['Shift', 'Control', 'Alt', 'AltGraph', 'Meta', 'OS', 'CapsLock', 'NumLock', 'Dead', 'Unidentified', 'Process']);

/**
 * The chord a key press means. A letter keeps its Shift (Shift+G is not G); a
 * symbol is taken as typed, so the Shift that made + or ? is not part of it.
 * A modifier pressed alone is no chord.
 */
export function chordOf(e: Mods): Chord | null {
  if (MODIFIER_KEYS.has(e.key)) return null;
  const single = [...e.key].length === 1;
  const key = single ? e.key.toLowerCase() : e.key;
  const letter = single && key !== key.toUpperCase();
  return {
    key,
    ...(e.ctrlKey || e.metaKey ? { ctrl: true as const } : {}),
    ...(e.altKey ? { alt: true as const } : {}),
    ...(e.shiftKey && (letter || !single) ? { shift: true as const } : {}),
  };
}

/** One string per chord, for lookups and comparison. */
export function chordId(c: Chord): string {
  return `${c.ctrl ? 'Ctrl+' : ''}${c.alt ? 'Alt+' : ''}${c.shift ? 'Shift+' : ''}${c.key}`;
}

/** The chord as the menus, the help and the settings write it. */
export function formatChord(c: Chord): string {
  const key = c.key === ' ' ? tr("Espaço") : [...c.key].length === 1 ? c.key.toUpperCase() : c.key;
  return `${c.ctrl ? 'Ctrl+' : ''}${c.alt ? 'Alt+' : ''}${c.shift ? 'Shift+' : ''}${key}`;
}

/** Plain keys the table keeps for itself: the focus digits, the card size, confirm, close, the help. */
const FIXED_PLAIN = new Set(['0', '1', '2', '3', '4', '5', '6', '7', '8', '9', '=', '-', '?', ' ', 'Enter', 'Escape', 'Tab', 'F1', 'Backspace', 'Delete']);
/** Ctrl/Cmd chords the browser answers before the page does, or that edit text. */
const BROWSER_CTRL = new Set(['w', 't', 'n', 'r', 'l', 'f', 'p', 's', 'o', 'q', 'h', 'j', 'd', 'k', 'u', 'e', 'c', 'v', 'x', 'y', 'g', 'Tab', '+', '-', '=', '0', 'F5']);

/** Why a chord cannot take a command, or null when it can. */
export function reservedReason(c: Chord): string | null {
  if (c.alt) return tr("Alt fica para ampliar a carta.");
  if (c.ctrl && c.key === 'z') return tr("Ctrl+Z é sempre desfazer.");
  if ((c.ctrl && BROWSER_CTRL.has(c.key)) || ['F5', 'F11', 'F12'].includes(c.key)) return tr("O navegador usa essa tecla.");
  if (!c.ctrl && FIXED_PLAIN.has(c.key)) return tr("Essa tecla é fixa na mesa.");
  return null;
}

/** What a key runs: a card key, a global, or one of your macros. */
export type KeyCommand = { card: CardKey } | { global: TableGlobal } | { macro: string };

/** What a key may be bound to: a command, or a macro by id. */
export type BindTarget = CommandId | { macro: string };

/** The keys you chose (only what differs from the defaults; `null` takes the key away) and your macros' keys. */
export interface KeyBindings {
  bindings: Partial<Record<CommandId, Chord | null>>;
  macros: readonly { id: string; label: string; chord?: Chord }[];
}

export const NO_BINDINGS: KeyBindings = { bindings: {}, macros: [] };

export interface Keymap {
  byChord: ReadonlyMap<string, KeyCommand>;
  /** each command's key now, `null` when it has none */
  chords: Readonly<Record<CommandId, Chord | null>>;
}

const keymaps = new WeakMap<KeyBindings, Keymap>();

/** The keys in effect: the defaults with your changes, then your macros. A chord bound twice goes to the first. */
export function keymapOf(prefs: KeyBindings): Keymap {
  const cached = keymaps.get(prefs);
  if (cached) return cached;
  const byChord = new Map<string, KeyCommand>();
  const chords = {} as Record<CommandId, Chord | null>;
  for (const id of COMMAND_IDS) {
    const c = id in prefs.bindings ? prefs.bindings[id] ?? null : DEFAULT_CHORDS[id];
    chords[id] = c;
    if (!c || byChord.has(chordId(c))) continue;
    byChord.set(chordId(c), id in GLOBAL_OF ? { global: GLOBAL_OF[id as GlobalCommand] } : { card: id as CardKey });
  }
  for (const m of prefs.macros) {
    if (m.chord && !byChord.has(chordId(m.chord))) byChord.set(chordId(m.chord), { macro: m.id });
  }
  const keymap = { byChord, chords };
  keymaps.set(prefs, keymap);
  return keymap;
}

const DEFAULT_KEYMAP = keymapOf(NO_BINDINGS);

/** The step after this one on the table's step bar; null at the end (passing the turn comes next) or off the bar. */
export function nextTableStep(step: Step): TableStep | null {
  const i = TABLE_STEPS.indexOf(step as TableStep);
  return i < 0 ? null : TABLE_STEPS[i + 1] ?? null;
}

/** The fixed globals, which no binding moves. */
function fixedGlobalOf(e: Mods): TableGlobal | null {
  if (e.key === '?' || e.key === 'F1') return 'help';
  if (e.key === ' ' && !e.ctrlKey && !e.metaKey && !e.altKey) return 'nextStep';
  if ((e.ctrlKey || e.metaKey) && !e.shiftKey && !e.altKey && e.key.toLowerCase() === 'z') return 'undo';
  return null;
}

/** What a key press runs at the hand-played table, under `keymap`. */
export function commandOf(e: Mods, keymap: Keymap = DEFAULT_KEYMAP): KeyCommand | null {
  const fixed = fixedGlobalOf(e);
  if (fixed) return { global: fixed };
  const c = chordOf(e);
  return c ? keymap.byChord.get(chordId(c)) ?? null : null;
}

/** The card key an event means, if any. */
export function cardKeyOf(e: Mods, keymap: Keymap = DEFAULT_KEYMAP): CardKey | null {
  const cmd = commandOf(e, keymap);
  return cmd && 'card' in cmd ? cmd.card : null;
}

/** The table's globals that are not the focus digits, the card size or Enter/Escape (handled as in the scripted game). */
export function tableGlobalOf(e: Mods, keymap: Keymap = DEFAULT_KEYMAP): TableGlobal | null {
  const cmd = commandOf(e, keymap);
  return cmd && 'global' in cmd ? cmd.global : null;
}

/** The key the menus write beside a card action, if it has one. */
export function cardKeyLabel(kind: CardKey, keymap: Keymap = DEFAULT_KEYMAP): string | undefined {
  const c = keymap.chords[kind];
  return c ? formatChord(c) : undefined;
}

export type Conflict = { command: CommandId } | { macro: string } | { reserved: string };

/** Who else already holds `c` besides `target` — a command, a macro or the table itself. */
export function findConflict(prefs: KeyBindings, target: BindTarget, c: Chord): Conflict | null {
  const reserved = reservedReason(c);
  if (reserved) return { reserved };
  const id = chordId(c);
  const { chords } = keymapOf(prefs);
  for (const cmd of COMMAND_IDS) {
    const held = chords[cmd];
    if (cmd !== target && held && chordId(held) === id) return { command: cmd };
  }
  for (const m of prefs.macros) {
    const self = typeof target === 'object' && target.macro === m.id;
    if (!self && m.chord && chordId(m.chord) === id) return { macro: m.id };
  }
  return null;
}

/** The help's list for the hand-played table: card keys, then the globals, then your macros. */
export function tableKeyHelp(prefs: KeyBindings = NO_BINDINGS): {
  card: { key: string; body: string }[];
  global: { key: string; body: string }[];
  macros: { key: string; body: string }[];
} {
  const { chords } = keymapOf(prefs);
  const keyOf = (id: CommandId) => {
    const c = chords[id];
    return c ? formatChord(c) : '—';
  };
  const global = (id: GlobalCommand) => ({ key: keyOf(id), body: commandLabel(id) });
  return {
    card: CARD_COMMANDS.map((kind) => ({ key: keyOf(kind), body: commandLabel(kind) })),
    global: [
      { key: tr("Espaço"), body: tr("Passar a etapa — vai para a seguinte na barra de etapas; no Final, passa o turno") },
      global('passTurn'),
      global('startTurn'),
      global('draw'),
      global('tokens'),
      global('kit'),
      { key: 'Ctrl/Cmd+Z', body: tr("Desfazer sua última decisão") },
      global('selectField'),
      { key: '1 / 2 / 3 / 4', body: tr("Foco: 1 é o seu campo; 2 a 4, os oponentes na ordem das faixas") },
      { key: '0', body: tr("Volta à mesa inteira (Esc também)") },
      { key: '= / −', body: tr("Cartas do seu campo maiores (=) ou menores (−)") },
      global('openGraveyard'),
      global('openExile'),
      global('flush'),
      { key: 'Enter', body: tr("Confirmar o botão principal do prompt") },
      { key: '? / F1', body: tr("Abrir / fechar esta ajuda") },
      { key: 'Escape', body: tr("Cancela a seta ou o anexar em curso e fecha o que abriu por último. Sem nada aberto, limpa a seleção") },
    ],
    macros: prefs.macros.map((m) => ({ key: m.chord ? formatChord(m.chord) : '—', body: m.label })),
  };
}

const MOVE: Partial<Record<CardKey, { to: Zone; position?: 'top' | 'bottom' }>> = {
  hand: { to: 'hand' },
  graveyard: { to: 'graveyard' },
  exile: { to: 'exile' },
  libraryTop: { to: 'library', position: 'top' },
  libraryBottom: { to: 'library', position: 'bottom' },
  stack: { to: 'stack' },
};

/** Card keys that open something instead of sending an action. */
export function isAimKey(kind: CardKey): kind is 'attach' | 'arrow' | 'counters' {
  return kind === 'attach' || kind === 'arrow' || kind === 'counters';
}

/**
 * What a card key sends for these cards — one card, or the selection it
 * belongs to. Cards the key does not apply to are skipped, like the batch
 * menu does; an empty list means nothing to do.
 */
export function cardKeyActions(kind: CardKey, cards: readonly ObjectView[], view: PlayerView, you: Seat): Action[] {
  const onBf = cards.filter((c) => c.zone === 'battlefield');
  const move = MOVE[kind];
  if (move) {
    const going = cards.filter((c) => c.zone !== move.to);
    if (going.length === 0) return [];
    const where = move.position ? { position: move.position } : {};
    if (going.length === 1) return [{ type: 'manual.moveCard', seat: you, objectId: going[0]!.objectId, to: move.to, ...where }];
    return [{ type: 'manual.moveCards', seat: you, objectIds: going.map((c) => c.objectId), to: move.to, ...where }];
  }
  switch (kind) {
    case 'tap': {
      // a mixed selection taps what is untapped first, like the batch menu's "Virar (n)"
      const tapped = onBf.some((c) => !c.tapped);
      return onBf
        .filter((c) => c.tapped !== tapped)
        .map((c): Action => ({ type: 'manual.tap', seat: you, objectId: c.objectId, tapped }));
    }
    case 'transform':
      // a face-down permanent flips face up; a double-faced one turns to its other face
      return onBf.flatMap((c): Action[] =>
        c.faceDown
          ? [{ type: 'manual.turnFaceUp', seat: you, objectId: c.objectId }]
          : (view.defs[c.oracleId]?.faces.length ?? 1) > 1 ? [{ type: 'manual.transform', seat: you, objectId: c.objectId }] : [],
      );
    case 'plusOne':
    case 'minusOne':
      return onBf
        .filter((c) => c.types.includes('Creature'))
        .map((c): Action => ({
          type: 'manual.adjustCounters',
          seat: you,
          objectId: c.objectId,
          counter: kind === 'plusOne' ? '+1/+1' : '-1/-1',
          delta: 1,
        }));
    case 'copy':
      return cards
        .filter((c) => c.zone !== 'hand' && !(c.zone === 'battlefield' && c.faceDown))
        .map((c): Action => ({ type: 'manual.copyToken', seat: you, objectId: c.objectId }));
    case 'reveal': {
      const ids = cards.filter((c) => canReveal(c, you)).map((c) => c.objectId);
      return ids.length > 0 ? [{ type: 'manual.reveal', seat: you, objectIds: ids, to: 'all', until: 'endOfTurn' }] : [];
    }
    default:
      return [];
  }
}
