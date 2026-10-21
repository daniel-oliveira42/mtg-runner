import { tr } from '../i18n';
import { withLanguage, type Language } from '../i18n';
/** Presentation helpers: no rules here, only how things read on screen. */
import type { GameEvent, ManaSource, PlayerView, Seat, Step, Target } from '@mtg-runner/engine';
import { describeModifier } from './statusItems';
import { reasonLabel } from '../game/gameSummary';

const cardCount = (n: number) => (n === 1 ? tr("1 carta") : tr("{0} cartas", [n]));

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
  get untap() { return tr("Desvirar"); },
  get upkeep() { return tr("Manutenção"); },
  get draw() { return tr("Compra"); },
  get main1() { return tr("Principal 1"); },
  get beginCombat() { return tr("Início do combate"); },
  get declareAttackers() { return tr("Atacantes"); },
  get declareBlockers() { return tr("Bloqueadores"); },
  get combatDamage() { return tr("Dano de combate"); },
  get endCombat() { return tr("Fim do combate"); },
  get main2() { return tr("Principal 2"); },
  get end() { return tr("Final"); },
  get cleanup() { return tr("Limpeza"); },
};

const ZONE_LABEL: Record<string, string> = {
  get library() { return tr("biblioteca"); },
  get hand() { return tr("mão"); },
  get battlefield() { return tr("campo"); },
  get graveyard() { return tr("cemitério"); },
  get exile() { return tr("exílio"); },
  get command() { return tr("comando"); },
  stack: 'stack',
};

/** One line for the event feed. `null` = not worth a line. */
export function describeEvent(e: GameEvent, nameOf: (seat: Seat) => string, targetName: (t: Target) => string, language?: Language): string | null {
  // Omitted locale inherits the surrounding synchronous formatting scope.
  return language ? withLanguage(language, () => describeEventText(e, nameOf, targetName)) : describeEventText(e, nameOf, targetName);
}
function describeEventText(e: GameEvent, nameOf: (seat: Seat) => string, targetName: (t: Target) => string): string | null {
  switch (e.type) {
    case 'gameStarted':
      return tr("partida iniciada");
    case 'startingRollMade':
      return tr("{0} rola d20 para começar: {1}", [nameOf(e.seat), e.result]);
    case 'startingRollTied':
      return tr("empate no dado — {0} rolam de novo", [e.seats.map(nameOf).join(tr(" e "))]);
    case 'startingPlayerChosen':
      return e.rule === 'd20' ? tr("{0} tira o maior dado e começa", [nameOf(e.seat)]) : tr("{0} foi sorteado para começar", [nameOf(e.seat)]);
    case 'turnBegan':
      return tr("— turno {0}: {1}", [e.turn, nameOf(e.active)]);
    case 'stepBegan':
      return null;
    case 'priorityPassed':
      return null;
    case 'cardMoved':
      if (e.reason === 'draw') return tr("{0} compra", [nameOf(e.owner)]);
      if (e.from === 'stack' && e.to === 'battlefield') return null; // spellResolved já contou
      return `${ZONE_LABEL[e.from ?? 'stack'] ?? e.from} → ${ZONE_LABEL[e.to] ?? e.to} (${e.reason})`;
    case 'landPlayed':
      return tr("{0} joga um terreno", [nameOf(e.seat)]);
    case 'spellCast':
      return tr("{0} conjura {1}{2}{3}", [nameOf(e.seat), e.name, e.modeLabels?.length ? ` (${e.modeLabels.join(' + ')})` : '', e.targets.length ? ' → ' + e.targets.map(targetName).join(', ') : '']);
    case 'spellResolved':
      return tr("{0} resolve", [e.name]);
    case 'unscriptedResolved':
      return tr("{0} resolve (sem script — resolva na mão)", [e.name]);
    case 'spellFizzled':
      return tr("{0} é anulada (alvo ilegal)", [e.name]);
    case 'triggerPushed':
      return tr("gatilho: {0} — {1}", [e.name, e.description]);
    case 'abilityActivated':
      return tr("{0} ativa {1}{2}", [nameOf(e.seat), e.name, e.targets.length ? ' → ' + e.targets.map(targetName).join(', ') : '']);
    case 'abilityResolved':
      return tr("{0} resolve", [e.name]);
    case 'manaPaid':
      return null;
    case 'manaChanged':
      return `${nameOf(e.seat)}: ${e.delta > 0 ? '+' : ''}${e.delta} ${e.pip} (${e.total})`;
    case 'manaEmptied':
      return tr("{0}: mana não usado esvaziou", [nameOf(e.seat)]);
    case 'tapped':
      return null;
    case 'damageDealt':
      return tr("{0} de dano → {1}{2}", [e.amount, targetName(e.target), e.lifeAfter !== undefined ? ` (${e.lifeAfter})` : '']);
    case 'lifeChanged':
      return tr("{0}: {1}{2} de vida ({3})", [nameOf(e.seat), e.delta > 0 ? '+' : '', e.delta, e.life]);
    case 'countersChanged':
      return `${targetName({ kind: 'object', objectId: e.objectId })}: ${e.counter} ${e.delta > 0 ? '+' : ''}${e.delta} (total ${e.total})`;
    case 'modifierAdded':
      return tr("{0} ganha {1}", [targetName({ kind: 'object', objectId: e.objectId }), describeModifier(e.modifier)]);
    case 'modifierRemoved':
      return tr("{0} perde um efeito", [targetName({ kind: 'object', objectId: e.objectId })]);
    case 'attackersDeclared':
      return e.attackers.length ? tr("{0} ataca com {1}", [nameOf(e.seat), e.attackers.length]) : tr("{0} não ataca", [nameOf(e.seat)]);
    case 'blockersDeclared':
      return e.blockers.length ? tr("{0} bloqueia {1}", [nameOf(e.seat), e.blockers.length]) : tr("{0} não bloqueia", [nameOf(e.seat)]);
    case 'combatEnded':
      return null;
    case 'revealed':
      return tr("{0} revelou {1}", [nameOf(e.by), cardCount(e.objectIds.length)]);
    case 'drewFromEmptyLibrary':
      return tr("{0} compra de uma biblioteca vazia", [nameOf(e.seat)]);
    case 'playerLost':
      return tr("{0} perdeu ({1})", [nameOf(e.seat), reasonLabel(e.reason)]);
    case 'gameEnded':
      return e.winner === null ? tr("=== empate") : tr("=== vitória de {0}", [nameOf(e.winner)]);
    case 'mulliganDecided':
      return e.keep
        ? e.mulligans > 0
          ? tr("{0} fica com a mão ({1}x mulligan)", [nameOf(e.seat), e.mulligans])
          : tr("{0} fica com a mão inicial", [nameOf(e.seat)])
        : tr("{0} dá mulligan", [nameOf(e.seat)]);
    case 'cardsBottomed':
      return tr("{0} põe {1} no fundo", [nameOf(e.seat), cardCount(e.objectIds.length)]);
    case 'discarded':
      return tr("{0} descarta {1} (limite de mão)", [nameOf(e.seat), cardCount(e.objectIds.length)]);
    case 'spellCountered':
      return tr("{0} é anulada", [e.name]);
    case 'attached':
      return e.to === null ? tr("desanexou") : tr("anexou");
    case 'controllerChanged':
      return tr("controle → {0}", [nameOf(e.controller)]);
    case 'milled':
      return tr("{0} moe {1}", [nameOf(e.seat), e.objectIds.length]);
    case 'libraryOpened': {
      const of = e.player !== e.seat ? tr(" de {0}", [nameOf(e.player)]) : '';
      if (e.look === 'all') return tr("{0} olha o grimório{1} inteiro ({2} cartas)", [nameOf(e.seat), of, e.count]);
      return e.look === 'search'
        ? tr("{0} abre a biblioteca{1}", [nameOf(e.seat), of])
        : tr("{0} olha {1} do topo{2}", [nameOf(e.seat), cardCount(e.count), of]);
    }
    case 'libraryShuffled':
      return tr("{0} embaralha a biblioteca", [nameOf(e.seat)]);
    case 'librarySearched':
      return tr("{0} procura no grimório{1} e tira {2}", [nameOf(e.seat), e.player !== e.seat ? tr(" de {0}", [nameOf(e.player)]) : '', cardCount(e.found)]);
    case 'libraryArranged':
      return tr("{0} olha o topo{1}: {2} no topo, {3} no fundo", [nameOf(e.seat), e.player !== e.seat ? tr(" de {0}", [nameOf(e.player)]) : '', e.top, e.bottom]);
    case 'libraryClosed':
      return tr("{0} {1} a visualização do grimório", [nameOf(e.seat), e.cancelled ? 'cancela' : 'conclui']);
    case 'playerCounterChanged':
      return `${nameOf(e.seat)}: ${COUNTER_LABEL[e.counter] ?? e.counter} ${e.delta > 0 ? '+' : ''}${e.delta} (${e.total})`;
    case 'commanderCastsChanged':
      return tr("{0} ajusta a taxa de comandante: +{1}", [nameOf(e.seat), 2 * e.count]);
    case 'commanderDamageChanged':
      return tr("{0}: dano de comandante {1}{2} ({3})", [nameOf(e.seat), e.delta > 0 ? '+' : '', e.delta, e.total]);
    case 'designationChanged':
      return e.seat === null
        ? tr("ninguém mais tem {0}", [e.designation === 'monarch' ? 'a coroa' : tr("a iniciativa")])
        : `${nameOf(e.seat)} ${e.designation === 'monarch' ? tr("se torna o monarca") : tr("toma a iniciativa")}`;
    case 'dieRolled':
      return `${nameOf(e.seat)} ${e.sides === 2 ? tr("joga a moeda: {0}", [e.result === 1 ? 'cara' : 'coroa']) : tr("rola d{0}: {1}", [e.sides, e.result])}`;
    case 'playPermissionChanged':
      return e.seat === null ? tr("permissão de jogar a carta removida") : tr("{0} pode jogar uma carta de outra zona", [nameOf(e.seat)]);
    case 'combatAdded':
      return tr("{0} adiciona uma fase de combate", [nameOf(e.seat)]);
    case 'turnStarted':
      return tr("{0} começa o turno: desvira {1}, compra {2}", [nameOf(e.seat), e.untapped, e.drew]);
    case 'macroUsed':
      return e.label ? tr("{0} usa a macro {1}", [nameOf(e.seat), e.label]) : tr("{0} usa uma macro", [nameOf(e.seat)]);
    case 'emblemCreated':
      return tr("{0} ganha o emblema {1}", [nameOf(e.emblem.controller), e.emblem.name]);
    case 'emblemRemoved':
      return tr("emblema removido");
    case 'transformed':
      return tr("transforma: {0}", [e.name]);
    case 'turnedFaceUp':
      return `${tr("{0} vira para cima ", [nameOf(e.seat)])}${e.name}`;
    case 'cardsMovedBatch':
      return e.failed.length === 0
        ? null
        : tr("{0} move {1} para {2}; {3} ficaram onde estavam", [nameOf(e.seat), cardCount(e.moved.length), ZONE_LABEL[e.to] ?? e.to, e.failed.length]);
    case 'marksAdded':
      return tr("{0} marca {1} {2}", [
        nameOf(e.by),
        e.marks.length,
        e.marks.every((m) => m.kind === 'block') ? tr("bloqueio(s)") : e.marks.every((m) => m.kind === 'attack') ? tr("ataque(s)") : tr("seta(s)"),
      ]);
    case 'marksRemoved':
      return e.by === null ? null : tr("{0} apaga {1} seta(s)", [nameOf(e.by), e.marks.length]);
    case 'marksCleared':
      return e.by === null ? null : tr("{0} limpa as setas da mesa", [nameOf(e.by)]);
    case 'stackReordered':
      return tr("{0} põe {1} na posição {2} da pilha", [nameOf(e.seat), e.name, e.position + 1]);
    case 'stackNoteAdded':
      return tr("{0} põe na pilha: {1}", [nameOf(e.seat), e.text]);
    case 'stackNoteRemoved':
      return tr("{0} tira da pilha: {1}", [nameOf(e.seat), e.text]);
    case 'permanentsReordered':
      return null;
  }
}

export const COUNTER_LABEL: Record<string, string> = {
  get poison() { return tr("veneno"); },
  get energy() { return tr("energia"); },
  get experience() { return tr("experiência"); },
  get rad() { return tr("rad"); },
  get ticket() { return tr("bilhetes"); },
  get loyalty() { return tr("lealdade"); },
  get charge() { return tr("carga"); },
  get lore() { return tr("saga"); },
  get time() { return tr("tempo"); },
  get stun() { return tr("atordoamento"); },
  get shield() { return tr("escudo"); },
  get oil() { return tr("óleo"); },
  get quest() { return tr("missão"); },
  get level() { return tr("nível"); },
  get defense() { return tr("defesa"); },
  get 'mana:W'() { return tr("mana W"); },
  get 'mana:U'() { return tr("mana U"); },
  get 'mana:B'() { return tr("mana B"); },
  get 'mana:R'() { return tr("mana R"); },
  get 'mana:G'() { return tr("mana G"); },
  get 'mana:C'() { return tr("mana C"); },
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
