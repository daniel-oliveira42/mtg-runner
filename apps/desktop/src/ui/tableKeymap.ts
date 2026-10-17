import { tr } from '../i18n';
/**
 * The hand-played table's keyboard, in one place (polimento §3.3). A card key
 * acts on the card under the pointer — or on the whole selection when that
 * card is part of it, or on the card whose menu is open. The globals act on
 * the table. The scripted game keeps its own map in useShortcuts.ts.
 *
 * Everything here is pure: which key means what, the label the menus and the
 * help show, and the actions a card key sends. Finding the card under the
 * pointer and opening menus or aiming is the table's (useCardKeys.ts).
 */
import type { Action, ObjectView, PlayerView, Seat, Zone } from '@mtg-runner/engine';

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

/** The key as the menus and the help write it. */
export const CARD_KEY: Record<CardKey, string> = {
  tap: 'T',
  hand: 'H',
  graveyard: 'G',
  exile: 'E',
  libraryTop: 'L',
  libraryBottom: 'B',
  stack: 'K',
  transform: 'F',
  attach: 'A',
  arrow: 'W',
  counters: 'J',
  plusOne: '+',
  minusOne: '_',
  copy: 'X',
  reveal: 'R',
};

const CARD_KEY_LABEL: Record<CardKey, () => string> = {
  tap: () => tr("Virar / desvirar"),
  hand: () => tr("Para a mão"),
  graveyard: () => tr("Para o cemitério"),
  exile: () => tr("Para o exílio"),
  libraryTop: () => tr("Para o topo do grimório"),
  libraryBottom: () => tr("Para o fundo do grimório"),
  stack: () => tr("Para a pilha"),
  transform: () => tr("Transformar"),
  attach: () => tr("Anexar a… (clique na permanente; Esc cancela)"),
  arrow: () => tr("Seta (clique no alvo; Esc cancela)"),
  counters: () => tr("Marcadores… (abre o menu da carta)"),
  plusOne: () => tr("Marcador +1/+1"),
  minusOne: () => tr("Marcador −1/−1"),
  copy: () => tr("Criar ficha cópia"),
  reveal: () => tr("Revelar a todos (mão ou exílio virado)"),
};

const BY_KEY: Record<string, CardKey> = Object.fromEntries(
  (Object.entries(CARD_KEY) as [CardKey, string][]).map(([kind, key]) => [key.toLowerCase(), kind]),
);

type Mods = Pick<KeyboardEvent, 'key' | 'shiftKey' | 'ctrlKey' | 'metaKey' | 'altKey'>;

/** The card key an event means, if any: letters without Shift (Shift+G/E/F are globals), + and _ as typed. */
export function cardKeyOf(e: Mods): CardKey | null {
  if (e.ctrlKey || e.metaKey || e.altKey) return null;
  const key = e.key.toLowerCase();
  if (key.length !== 1) return null;
  if (/[a-z]/.test(key) && e.shiftKey) return null;
  return BY_KEY[key] ?? null;
}

export type TableGlobal =
  | 'passTurn'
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

/** The table's globals that are not the focus digits, the card size or Enter/Escape (handled as in the scripted game). */
export function tableGlobalOf(e: Mods): TableGlobal | null {
  const key = e.key.toLowerCase();
  if (e.key === '?' || e.key === 'F1') return 'help';
  if (e.key === 'F6') return 'passTurn';
  if (e.altKey) return null;
  if (e.ctrlKey || e.metaKey) {
    if (e.shiftKey) return null;
    if (key === 'z') return 'undo';
    if (key === 'a') return 'selectField';
    return null;
  }
  if (e.shiftKey) {
    if (key === 'g') return 'graveyard';
    if (key === 'e') return 'exile';
    if (key === 'f') return 'flush';
    return null;
  }
  if (key === 'd') return 'draw';
  if (key === 'u') return 'startTurn';
  if (key === 'n') return 'tokens';
  if (key === 'z') return 'kit';
  return null;
}

/** The help's list for the hand-played table: card keys, then the globals. */
export function tableKeyHelp(): { card: { key: string; body: string }[]; global: { key: string; body: string }[] } {
  return {
    card: (Object.keys(CARD_KEY) as CardKey[]).map((kind) => ({ key: CARD_KEY[kind], body: CARD_KEY_LABEL[kind]() })),
    global: [
      { key: 'F6', body: tr("Passar o turno — o próximo jogador começa no Desvirar. Nada acontece sozinho.") },
      { key: 'U', body: tr("Começar turno: desvira o que pode, compra 1 e vai para Principal") },
      { key: 'D', body: tr("Comprar 1") },
      { key: 'N', body: tr("Nova ficha: sugestões do deck, recentes ou livre") },
      { key: 'Z', body: tr("Abrir / fechar o kit manual") },
      { key: 'Ctrl/Cmd+Z', body: tr("Desfazer sua última decisão") },
      { key: 'Ctrl/Cmd+A', body: tr("Selecionar as permanentes do seu campo") },
      { key: '1 / 2 / 3 / 4', body: tr("Foco: 1 é o seu campo; 2 a 4, os oponentes na ordem das faixas") },
      { key: '0', body: tr("Volta à mesa inteira (Esc também)") },
      { key: '= / −', body: tr("Cartas do seu campo maiores (=) ou menores (−)") },
      { key: 'Shift+G', body: tr("Abrir / fechar o seu cemitério") },
      { key: 'Shift+E', body: tr("Abrir / fechar o seu exílio. Com uma das duas abertas, a outra tecla troca de zona no mesmo jogador") },
      { key: 'Shift+F', body: tr("Pular animações enfileiradas") },
      { key: 'Enter', body: tr("Confirmar o botão principal do prompt") },
      { key: '? / F1', body: tr("Abrir / fechar esta ajuda") },
      { key: 'Escape', body: tr("Cancela a seta ou o anexar em curso e fecha o que abriu por último. Sem nada aberto, limpa a seleção") },
    ],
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
      return onBf
        .filter((c) => (view.defs[c.oracleId]?.faces.length ?? 1) > 1)
        .map((c): Action => ({ type: 'manual.transform', seat: you, objectId: c.objectId }));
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
        .filter((c) => c.zone !== 'hand')
        .map((c): Action => ({ type: 'manual.copyToken', seat: you, objectId: c.objectId }));
    case 'reveal': {
      const ids = cards.filter((c) => c.owner === you && (c.zone === 'hand' || (c.zone === 'exile' && c.faceDown))).map((c) => c.objectId);
      return ids.length > 0 ? [{ type: 'manual.reveal', seat: you, objectIds: ids, to: 'all', until: 'endOfTurn' }] : [];
    }
    default:
      return [];
  }
}
