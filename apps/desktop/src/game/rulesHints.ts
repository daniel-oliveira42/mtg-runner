import { TABLE_STEPS, type PlayerView, type Seat, type TableStep } from '@mtg-runner/engine';
import { tr } from '../i18n';

/**
 * Learner mode (settings.ts `rulesAssistant`): one turn tip at a time for the
 * hand-played table, derived from the public view only — the step marker,
 * whose turn it is, the stack and the arrows. It never reads a card's rules,
 * so it holds for any deck, and it never pretends the app tracks priority:
 * at the manual table priority is agreed by voice.
 */

export type HintId = `step:${TableStep}` | 'stack' | 'combat:arrows' | 'turn:other';
export interface RulesHint {
  id: HintId;
  /** one line for the topbar pill */
  short: string;
  /** the popover's paragraph */
  detail: string;
}

const STEP_HINT: Record<TableStep, { readonly short: string; readonly detail: string }> = {
  untap: {
    get short() { return tr("Desvirar: desvire suas permanentes. Ninguém joga mágicas aqui."); },
    get detail() { return tr("No começo do seu turno, desvire tudo o que é seu (U desvira e compra 1). Nesta etapa ninguém recebe prioridade: não há mágicas nem habilidades. Depois vem a manutenção."); },
  },
  upkeep: {
    get short() { return tr("Manutenção: resolva o que dispara “no início da sua manutenção”."); },
    get detail() { return tr("Cartas que dizem “no início da sua manutenção” disparam agora: anuncie cada uma e use Pôr na pilha… se alguém quiser responder. A partir daqui todos podem jogar mágicas instantâneas e ativar habilidades antes de a fase mudar."); },
  },
  draw: {
    get short() { return tr("Compra: compre 1 carta (D ou Comprar 1)."); },
    get detail() { return tr("Mover o marcador não compra cartas: use Comprar 1 na sua barra, D ou o Kit manual. Numa mesa com três ou mais jogadores, quem começa também compra no primeiro turno."); },
  },
  main1: {
    get short() { return tr("Principal: 1 terreno por turno; criaturas e feitiços com a pilha vazia."); },
    get detail() { return tr("Na fase principal do seu turno, com a pilha vazia, você pode baixar um terreno (um por turno) e conjurar criaturas, feitiços, artefatos, encantamentos e planeswalkers. Arraste a carta da mão ao campo e pague a mana virando terrenos. O comandante custa 2 a mais para cada vez que já foi conjurado da zona de comando."); },
  },
  beginCombat: {
    get short() { return tr("Combate: marque os ataques com setas; depois vêm bloqueios e dano."); },
    get detail() { return tr("Declare os atacantes: Shift+arraste (ou W) de cada criatura até o jogador ou planeswalker atacado. Atacar vira a criatura, salvo vigilância, e uma criatura que não está com você desde o início do turno só ataca se tiver ímpeto. Depois quem defende marca os bloqueios e vocês resolvem o dano."); },
  },
  main2: {
    get short() { return tr("Principal 2: mais uma janela para terreno e feitiços, depois do combate."); },
    get detail() { return tr("Igual à primeira: com a pilha vazia, baixe o terreno do turno se ainda não baixou e conjure o que quiser. Muita gente guarda criaturas para depois do combate, para não revelar o plano antes da hora."); },
  },
  end: {
    get short() { return tr("Final: gatilhos “no início da etapa final”; depois descarte até 7."); },
    get detail() { return tr("Resolva o que dispara “no início da etapa final”. Na limpeza, descarte até ficar com 7 cartas na mão, e o dano marcado nas criaturas some. Então passe o turno com F6 ou pelo botão na barra de cima."); },
  },
};

/** The step pill's tooltip in learner mode (PhaseBar.tsx `TableStepBar`). */
export function stepExplanation(step: TableStep): string {
  return STEP_HINT[step].short;
}

export function rulesHint(view: PlayerView, you: Seat): RulesHint | null {
  if (view.play !== 'table' || view.over || view.turn.number === 0) return null;
  if (view.stack.length > 0) return {
    id: 'stack',
    short: tr("Pilha: a última a entrar resolve primeiro. Pergunte se alguém responde."),
    detail: tr("Mágicas e habilidades esperam na pilha. Antes de cada uma resolver, todos podem responder com mágicas instantâneas ou habilidades, que entram por cima e resolvem antes. O app não controla a prioridade: pergunte na voz “alguém responde?”, aplique o efeito do topo e tire-o da pilha. Use Pôr na pilha… para habilidades e gatilhos."),
  };
  const step = view.turn.step as TableStep;
  if (!TABLE_STEPS.includes(step)) return null;
  // an attack arrow means combat even when nobody moved the marker off Principal 1; arrows stay until the
  // turn passes, so after combat the step's own tip comes back
  if ((step === 'main1' || step === 'beginCombat') && view.marks.some(m => m.kind === 'attack')) return {
    id: 'combat:arrows',
    short: tr("Bloqueios e dano: cada bloqueador para um atacante; quem passa causa dano."),
    detail: tr("Quem defende arrasta do bloqueador até o atacante. Um atacante bloqueado causa dano aos bloqueadores; um sem bloqueio causa dano ao jogador ou planeswalker atacado. Ajuste a vida na barra do jogador e anote o dano de comandante: 21 do mesmo comandante derrota. Criatura com dano igual ou maior que a resistência vai para o cemitério."),
  };
  if (view.turn.active !== you) return {
    id: 'turn:other',
    short: tr("Turno de {0}: você pode responder com instantâneas e habilidades.", [view.players[view.turn.active]?.name ?? '']),
    detail: tr("Fora do seu turno você não baixa terreno nem conjura feitiços, mas pode jogar mágicas instantâneas, cartas com lampejo e ativar habilidades. Avise na voz antes de quem está no turno mudar de fase: o marcador não espera ninguém."),
  };
  return { id: `step:${step}`, ...STEP_HINT[step] };
}

/* ---- tips the learner set aside ("Já entendi"), kept across visits ---- */

const SEEN_KEY = 'mtg-runner:rules-hints-seen';
let seen: ReadonlySet<HintId> = loadSeen();
const listeners = new Set<() => void>();

function loadSeen(): ReadonlySet<HintId> {
  try {
    const parsed: unknown = JSON.parse(localStorage.getItem(SEEN_KEY) ?? '[]');
    return new Set(Array.isArray(parsed) ? parsed.filter((id): id is HintId => typeof id === 'string') : []);
  } catch {
    return new Set();
  }
}

function setSeen(next: ReadonlySet<HintId>): void {
  seen = next;
  try { localStorage.setItem(SEEN_KEY, JSON.stringify([...next])); } catch { /* session-only when storage is unavailable */ }
  for (const l of listeners) l();
}

export function subscribeSeenHints(listener: () => void): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}
export function seenHints(): ReadonlySet<HintId> {
  return seen;
}
export function dismissHint(id: HintId): void {
  if (!seen.has(id)) setSeen(new Set([...seen, id]));
}
export function restoreHints(): void {
  if (seen.size) setSeen(new Set());
}
