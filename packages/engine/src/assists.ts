/**
 * Card assists (ADR-034): buttons a card carries for the parts of its text the
 * engine does not automate. An assist is plain JSON; clicking it expands into
 * ordinary `manual.*` actions for the clicking seat, so it passes through the
 * engine and the log like any gesture — it never decides legality, it only
 * saves the clicks. Bots never see them (`manualAllowed: false`).
 */
import type { ObjectId, Seat } from './ids';
import type { Action, TokenOverrides } from './actions';
import type { TokenSpec } from './cards';
import type { ModifierFlag } from './state';
import type { PlayerView } from './view';

export type AssistStep =
  | { do: 'createToken'; token: TokenSpec; count?: number }
  | { do: 'adjustLife'; who: 'you' | 'opponents' | 'each'; delta: number }
  /** each opponent loses `amount`, you gain the total — the drain the table does all the time */
  | { do: 'drain'; amount: number }
  | { do: 'draw'; count: number }
  | { do: 'mill'; count: number }
  | { do: 'searchLibrary' }
  | { do: 'lookTop'; count: number }
  | { do: 'revealTop'; count: number }
  | { do: 'shuffle' }
  /** counters on this card */
  | { do: 'counters'; counter: string; delta: number }
  | { do: 'tapSelf'; tapped: boolean }
  | { do: 'moveSelf'; to: 'hand' | 'battlefield' | 'graveyard' | 'exile' | 'library' | 'command'; faceDown?: boolean }
  | { do: 'modifySelf'; power?: number; toughness?: number; keywords?: string[]; flags?: ModifierFlag[]; untilEndOfTurn?: boolean; note?: string }
  | { do: 'copySelf'; count?: number; overrides?: TokenOverrides }
  | { do: 'playerCounter'; who: 'you' | 'opponents'; counter: string; delta: number }
  | { do: 'monarch' }
  | { do: 'initiative' }
  | { do: 'untapAll' }
  | { do: 'addCombat' }
  | { do: 'roll'; sides: number }
  | { do: 'emblem'; name: string; text: string };

export interface Assist {
  label: string;
  steps: AssistStep[];
}

/** The steps that act on a card — an assist's own card. A table macro has none. */
type CardStepKind = 'counters' | 'tapSelf' | 'moveSelf' | 'modifySelf' | 'copySelf';
const CARD_STEPS: ReadonlySet<AssistStep['do']> = new Set<CardStepKind>(['counters', 'tapSelf', 'moveSelf', 'modifySelf', 'copySelf']);

/** A step a table macro may hold: the table's, not a card's. */
export type MacroStep = Exclude<AssistStep, { do: CardStepKind }>;

export function isCardStep(step: AssistStep): step is Extract<AssistStep, { do: CardStepKind }> {
  return CARD_STEPS.has(step.do);
}

/** The `manual.*` actions an assist stands for, for `seat` clicking it on card `objectId`. */
export function expandAssist(view: PlayerView, seat: Seat, objectId: ObjectId, assist: Assist): Action[] {
  return expandSteps(view, seat, assist.steps, objectId);
}

/**
 * The `manual.*` actions `steps` stand for, for `seat`. The card steps act on
 * `objectId` and are skipped without one.
 */
export function expandSteps(view: PlayerView, seat: Seat, steps: readonly AssistStep[], objectId?: ObjectId): Action[] {
  const card = objectId === undefined ? undefined : [
    ...view.battlefield,
    ...view.zones.flatMap((z) => [...z.graveyard, ...z.command, ...z.exile.filter((c) => !('hidden' in c)), ...z.hand.filter((c) => !('hidden' in c))]),
  ].find((c) => c.objectId === objectId) as { counters: Record<string, number> } | undefined;
  const alive = view.players.filter((p) => !p.lost);
  const opponents = alive.filter((p) => p.seat !== seat).map((p) => p.seat);
  const out: Action[] = [];

  for (const step of steps) {
    if (isCardStep(step) && objectId === undefined) continue;
    switch (step.do) {
      case 'createToken':
        out.push({ type: 'manual.createToken', seat, token: step.token, ...(step.count && step.count > 1 ? { count: step.count } : {}) });
        break;
      case 'adjustLife': {
        const who = step.who === 'you' ? [seat] : step.who === 'opponents' ? opponents : alive.map((p) => p.seat);
        for (const player of who) out.push({ type: 'manual.adjustLife', seat, player, delta: step.delta });
        break;
      }
      case 'drain':
        for (const player of opponents) out.push({ type: 'manual.adjustLife', seat, player, delta: -step.amount });
        if (opponents.length) out.push({ type: 'manual.adjustLife', seat, player: seat, delta: step.amount * opponents.length });
        break;
      case 'draw':
        out.push({ type: 'manual.draw', seat, player: seat, count: step.count });
        break;
      case 'mill':
        out.push({ type: 'manual.mill', seat, player: seat, count: step.count });
        break;
      case 'searchLibrary':
        out.push({ type: 'manual.searchLibrary', seat });
        break;
      case 'lookTop':
        out.push({ type: 'manual.lookTop', seat, count: step.count });
        break;
      case 'revealTop':
        out.push({ type: 'manual.revealTop', seat, count: step.count });
        break;
      case 'shuffle':
        out.push({ type: 'manual.shuffle', seat, player: seat });
        break;
      case 'counters': {
        const now = card?.counters[step.counter] ?? 0;
        out.push({ type: 'manual.setCounters', seat, objectId: objectId!, counter: step.counter, count: Math.max(0, now + step.delta) });
        break;
      }
      case 'tapSelf':
        out.push({ type: 'manual.tap', seat, objectId: objectId!, tapped: step.tapped });
        break;
      case 'moveSelf':
        out.push({ type: 'manual.moveCard', seat, objectId: objectId!, to: step.to, ...(step.faceDown ? { faceDown: true } : {}) });
        break;
      case 'modifySelf':
        out.push({
          type: 'manual.addModifier',
          seat,
          objectId: objectId!,
          modifier: {
            ...(step.power !== undefined ? { power: step.power } : {}),
            ...(step.toughness !== undefined ? { toughness: step.toughness } : {}),
            ...(step.keywords ? { keywords: step.keywords } : {}),
            ...(step.flags ? { flags: step.flags } : {}),
            until: step.untilEndOfTurn ? 'endOfTurn' : null,
            ...(step.note ? { note: step.note } : {}),
          },
        });
        break;
      case 'copySelf':
        out.push({ type: 'manual.copyToken', seat, objectId: objectId!, ...(step.count ? { count: step.count } : {}), ...(step.overrides ? { overrides: step.overrides } : {}) });
        break;
      case 'playerCounter': {
        const who = step.who === 'you' ? [seat] : opponents;
        for (const player of who) out.push({ type: 'manual.adjustPlayerCounter', seat, player, counter: step.counter, delta: step.delta });
        break;
      }
      case 'monarch':
        out.push({ type: 'manual.setDesignation', seat, designation: 'monarch', player: seat });
        break;
      case 'initiative':
        out.push({ type: 'manual.setDesignation', seat, designation: 'initiative', player: seat });
        break;
      case 'untapAll':
        out.push({ type: 'manual.untapAll', seat, player: seat });
        break;
      case 'addCombat':
        out.push({ type: 'manual.addCombat', seat });
        break;
      case 'roll':
        out.push({ type: 'manual.roll', seat, sides: step.sides });
        break;
      case 'emblem':
        out.push({ type: 'manual.createEmblem', seat, name: step.name, text: step.text });
        break;
    }
  }
  return out;
}
