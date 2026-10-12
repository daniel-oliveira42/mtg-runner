/** Presentation helpers: no rules here, only how things read on screen. */
import type { GameEvent, ManaSource, PlayerView, Seat, Step, Target } from '@mtg-runner/engine';
import { describeModifier } from './statusItems';
import { reasonLabel } from '../game/gameSummary';

/**
 * Gold tag on a player bar. Driven by the *settled* decision (`pending`, or
 * `nextPending` while the queue is still playing) — never `view.turn.priority`,
 * which flickers through every auto-passed window.
 */
export function priorityCue(
  deciding: { seat: Seat; kind: string } | null | undefined,
  seat: Seat,
  you: boolean,
): 'priority' | 'yours' | null {
  if (!deciding || deciding.seat !== seat) return null;
  if (deciding.kind === 'priority') return 'priority';
  return you ? 'yours' : 'priority';
}

export function manaSymbols(cost: string | undefined): string[] {
  if (!cost) return [];
  return [...cost.matchAll(/\{([^}]+)\}/g)].map((m) => m[1] as string);
}

/** The symbol a mana source's own list of types is drawn with — `*` when the payment picks (ADR-022). */
export const ANY_MANA = '*';

/** One symbol per mana the source adds when tapped, so a two-mana rock reads as two pips. */
export function manaSourceSymbols(source: ManaSource): string[] {
  return source.mana.map((unit) => (unit.length === 1 ? unit[0]! : ANY_MANA));
}

/** Pips `manual.produceMana` can send without a color picker — `null` if the source needs a choice or has debt. */
export function fixedProducePips(source: ManaSource): string[] | null {
  if (source.debt) return null;
  if (source.mana.some((u) => u.length !== 1)) return null;
  return source.mana.map((u) => u[0]!);
}

/** `*` is not a CSS-safe modifier and has no letter to print, so it gets a name and a glyph of its own. */
export function pipClass(symbol: string): string {
  return `pip pip--${symbol === ANY_MANA ? 'any' : symbol}`;
}

export function pipGlyph(symbol: string): string {
  return symbol === ANY_MANA ? '✳' : symbol;
}

export const STEP_LABEL: Record<Step, string> = {
  untap: 'Desvirar',
  upkeep: 'Manutenção',
  draw: 'Compra',
  main1: 'Principal 1',
  beginCombat: 'Início do combate',
  declareAttackers: 'Atacantes',
  declareBlockers: 'Bloqueadores',
  combatDamage: 'Dano de combate',
  endCombat: 'Fim do combate',
  main2: 'Principal 2',
  end: 'Final',
  cleanup: 'Limpeza',
};

const ZONE_LABEL: Record<string, string> = {
  library: 'biblioteca',
  hand: 'mão',
  battlefield: 'campo',
  graveyard: 'cemitério',
  exile: 'exílio',
  command: 'comando',
  stack: 'stack',
};

/** One line for the event feed. `null` = not worth a line. */
export function describeEvent(e: GameEvent, nameOf: (seat: Seat) => string, targetName: (t: Target) => string): string | null {
  switch (e.type) {
    case 'gameStarted':
      return `partida iniciada (seed ${e.seed})`;
    case 'startingRollMade':
      return `${nameOf(e.seat)} rola d20 para começar: ${e.result}`;
    case 'startingRollTied':
      return `empate no dado — ${e.seats.map(nameOf).join(' e ')} rolam de novo`;
    case 'startingPlayerChosen':
      return e.rule === 'd20' ? `${nameOf(e.seat)} tira o maior dado e começa` : `${nameOf(e.seat)} foi sorteado para começar`;
    case 'turnBegan':
      return `— turno ${e.turn}: ${nameOf(e.active)}`;
    case 'stepBegan':
      return null;
    case 'priorityPassed':
      return null;
    case 'cardMoved':
      if (e.reason === 'draw') return `${nameOf(e.owner)} compra`;
      if (e.from === 'stack' && e.to === 'battlefield') return null; // spellResolved já contou
      return `${ZONE_LABEL[e.from ?? 'stack'] ?? e.from} → ${ZONE_LABEL[e.to] ?? e.to} (${e.reason})`;
    case 'landPlayed':
      return `${nameOf(e.seat)} joga um terreno`;
    case 'spellCast':
      return `${nameOf(e.seat)} conjura ${e.name}${e.modeLabels?.length ? ` (${e.modeLabels.join(' + ')})` : ''}${e.targets.length ? ' → ' + e.targets.map(targetName).join(', ') : ''}`;
    case 'spellResolved':
      return `${e.name} resolve`;
    case 'unscriptedResolved':
      return `${e.name} resolve (sem script — resolva na mão)`;
    case 'spellFizzled':
      return `${e.name} é anulada (alvo ilegal)`;
    case 'triggerPushed':
      return `gatilho: ${e.name} — ${e.description}`;
    case 'abilityActivated':
      return `${nameOf(e.seat)} ativa ${e.name}${e.targets.length ? ' → ' + e.targets.map(targetName).join(', ') : ''}`;
    case 'abilityResolved':
      return `${e.name} resolve`;
    case 'manaPaid':
      return null;
    case 'manaChanged':
      return `${nameOf(e.seat)}: ${e.delta > 0 ? '+' : ''}${e.delta} ${e.pip} (${e.total})`;
    case 'manaEmptied':
      return `${nameOf(e.seat)}: mana não usado esvaziou`;
    case 'tapped':
      return null;
    case 'damageDealt':
      return `${e.amount} de dano → ${targetName(e.target)}${e.lifeAfter !== undefined ? ` (${e.lifeAfter})` : ''}`;
    case 'lifeChanged':
      return `${nameOf(e.seat)}: ${e.delta > 0 ? '+' : ''}${e.delta} de vida (${e.life})`;
    case 'countersChanged':
      return `${targetName({ kind: 'object', objectId: e.objectId })}: ${e.counter} ${e.delta > 0 ? '+' : ''}${e.delta} (total ${e.total})`;
    case 'modifierAdded':
      return `${targetName({ kind: 'object', objectId: e.objectId })} ganha ${describeModifier(e.modifier)}`;
    case 'modifierRemoved':
      return `${targetName({ kind: 'object', objectId: e.objectId })} perde um efeito`;
    case 'attackersDeclared':
      return e.attackers.length ? `${nameOf(e.seat)} ataca com ${e.attackers.length}` : `${nameOf(e.seat)} não ataca`;
    case 'blockersDeclared':
      return e.blockers.length ? `${nameOf(e.seat)} bloqueia ${e.blockers.length}` : `${nameOf(e.seat)} não bloqueia`;
    case 'combatEnded':
      return null;
    case 'revealed':
      return `${nameOf(e.by)} revelou ${e.objectIds.length} carta(s)`;
    case 'drewFromEmptyLibrary':
      return `${nameOf(e.seat)} compra de uma biblioteca vazia`;
    case 'playerLost':
      return `${nameOf(e.seat)} perdeu (${reasonLabel(e.reason)})`;
    case 'gameEnded':
      return e.winner === null ? '=== empate' : `=== vitória de ${nameOf(e.winner)}`;
    case 'mulliganDecided':
      return e.keep
        ? e.mulligans > 0
          ? `${nameOf(e.seat)} fica com a mão (${e.mulligans}x mulligan)`
          : `${nameOf(e.seat)} fica com a mão inicial`
        : `${nameOf(e.seat)} dá mulligan`;
    case 'cardsBottomed':
      return `${nameOf(e.seat)} põe ${e.objectIds.length} carta(s) no fundo`;
    case 'discarded':
      return `${nameOf(e.seat)} descarta ${e.objectIds.length} carta(s) (limite de mão)`;
    case 'spellCountered':
      return `${e.name} é anulada`;
    case 'attached':
      return e.to === null ? 'desanexou' : 'anexou';
    case 'controllerChanged':
      return `controle → ${nameOf(e.controller)}`;
    case 'milled':
      return `${nameOf(e.seat)} moe ${e.objectIds.length}`;
    case 'libraryOpened':
      if (e.look === 'all') return `${nameOf(e.seat)} olha o grimório inteiro (${e.count} cartas)`;
      return e.look === 'search'
        ? `${nameOf(e.seat)} abre a biblioteca${e.player !== e.seat ? ` de ${nameOf(e.player)}` : ''}`
        : `${nameOf(e.seat)} olha as ${e.count} carta(s) do topo`;
    case 'libraryShuffled':
      return `${nameOf(e.seat)} embaralha a biblioteca`;
    case 'librarySearched':
      return `${nameOf(e.seat)} procura na biblioteca${e.player !== e.seat ? ` de ${nameOf(e.player)}` : ''} e tira ${e.found} carta(s)`;
    case 'libraryArranged':
      return `${nameOf(e.seat)} olha o topo: ${e.top} no topo, ${e.bottom} no fundo`;
    case 'libraryClosed':
      return `${nameOf(e.seat)} ${e.cancelled ? 'cancela' : 'conclui'} a visualização do grimório`;
    case 'playerCounterChanged':
      return `${nameOf(e.seat)}: ${COUNTER_LABEL[e.counter] ?? e.counter} ${e.delta > 0 ? '+' : ''}${e.delta} (${e.total})`;
    case 'commanderCastsChanged':
      return `${nameOf(e.seat)} ajusta a taxa de comandante: +${2 * e.count}`;
    case 'commanderDamageChanged':
      return `${nameOf(e.seat)}: dano de comandante ${e.delta > 0 ? '+' : ''}${e.delta} (${e.total})`;
    case 'designationChanged':
      return e.seat === null
        ? `ninguém mais tem ${e.designation === 'monarch' ? 'a coroa' : 'a iniciativa'}`
        : `${nameOf(e.seat)} ${e.designation === 'monarch' ? 'se torna o monarca' : 'toma a iniciativa'}`;
    case 'dieRolled':
      return `${nameOf(e.seat)} ${e.sides === 2 ? `joga a moeda: ${e.result === 1 ? 'cara' : 'coroa'}` : `rola d${e.sides}: ${e.result}`}`;
    case 'playPermissionChanged':
      return e.seat === null ? 'permissão de jogar a carta removida' : `${nameOf(e.seat)} pode jogar uma carta de outra zona`;
    case 'combatAdded':
      return `${nameOf(e.seat)} adiciona uma fase de combate`;
    case 'emblemCreated':
      return `${nameOf(e.emblem.controller)} ganha o emblema ${e.emblem.name}`;
    case 'emblemRemoved':
      return 'emblema removido';
    case 'transformed':
      return `transforma: ${e.name}`;
    case 'cardsMovedBatch':
      return e.failed.length === 0
        ? null
        : `${nameOf(e.seat)} move ${e.moved.length} carta(s) para ${ZONE_LABEL[e.to] ?? e.to}; ${e.failed.length} ficaram onde estavam`;
    case 'marksAdded':
      return `${nameOf(e.by)} marca ${e.marks.length} ${e.marks.every((m) => m.kind === 'block') ? 'bloqueio(s)' : 'ataque(s)'}`;
    case 'marksRemoved':
      return e.by === null ? null : `${nameOf(e.by)} apaga ${e.marks.length} seta(s)`;
    case 'marksCleared':
      return e.by === null ? null : `${nameOf(e.by)} limpa as setas da mesa`;
    case 'stackReordered':
      return `${nameOf(e.seat)} põe ${e.name} na posição ${e.position + 1} da pilha`;
  }
}

export const COUNTER_LABEL: Record<string, string> = {
  poison: 'veneno',
  energy: 'energia',
  experience: 'experiência',
  'mana:W': 'mana W',
  'mana:U': 'mana U',
  'mana:B': 'mana B',
  'mana:R': 'mana R',
  'mana:G': 'mana G',
  'mana:C': 'mana C',
};

/**
 * The mana a seat has floating, by type. The scripted game keeps it in the
 * payment pool; the hand-played table keeps it in `mana:*` player counters
 * (tapping a basic land adds one, the table adjusts the rest by hand).
 */
export function manaPoolOf(view: PlayerView, seat: Seat): Partial<Record<string, number>> {
  const p = view.players[seat];
  if (!p) return {};
  if (view.play !== 'table') return p.mana ?? {};
  const out: Record<string, number> = {};
  for (const [counter, n] of Object.entries(p.counters)) if (counter.startsWith('mana:') && n > 0) out[counter.slice(5)] = n;
  return out;
}
