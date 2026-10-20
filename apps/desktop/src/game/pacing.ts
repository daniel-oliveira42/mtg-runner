/**
 * How long each step of a burst holds the board — decided for the whole batch
 * before it reaches the AnimationQueue, because the right hold depends on
 * neighbours (a combat-damage volley) and on the batch's total (a whole round
 * of bot turns arrives as one `steps` message).
 *
 * What someone else did gets a full beat: a spell, an attack, a block, damage,
 * a death. The bookkeeping around it (untaps, mana, draws) runs quick. What
 * you did yourself keeps `defaultDuration` — you already know what happened.
 *
 * Nothing is skipped silently any more: a batch only loses whole turns, oldest
 * first, when it would take longer than `HARD_CAP_MS`. A zero hold is still
 * consumed (the log keeps it); it just never paints.
 */
import { PT_CORRECTION, type GameEvent, type MoveReason, type PlayerView, type Seat } from '@mtg-runner/engine';
import { defaultDuration, type PlaybackStep } from './animationQueue';
import type { RewindAnchor, ViewStep } from './protocol';
import { actorAt } from './touches';

/** Longest a single batch may play at speed 1 before its oldest turns are dropped. */
export const HARD_CAP_MS = 40_000;

/** Combat damage is simultaneous: each hit fires this far after the previous one… */
export const VOLLEY_STAGGER_MS = 90;
/** …and the last hit of the volley holds the board for the contact to read. */
const VOLLEY_HOLD = { others: 850, own: 600 };

const DEATHS: ReadonlySet<MoveReason> = new Set(['destroy', 'sba', 'sacrifice']);
export const DEATH_MS = 480;

/** Someone else's substantive moment — the beats a table watches for. */
function othersBeat(e: GameEvent): number | null {
  switch (e.type) {
    case 'spellCast':
    case 'attackersDeclared':
      return 900;
    case 'blockersDeclared':
      return 800;
    case 'revealed':
      // the fan has flipped by now; gathering it away runs past the hold
      return 1000;
    case 'abilityActivated':
      return 600;
    case 'triggerPushed':
      return 500;
    case 'damageDealt':
      return 650;
    case 'lifeChanged':
      return 450;
    case 'turnBegan':
      return 450;
    case 'spellResolved':
    case 'abilityResolved':
      return 280;
    default:
      return null;
  }
}

/** Someone else's bookkeeping: still shown, never dwelt on. */
const MINOR = 70;
function isMinor(e: GameEvent): boolean {
  switch (e.type) {
    case 'tapped':
    case 'manaPaid':
    case 'manaChanged':
    case 'manaEmptied':
    case 'combatEnded':
    case 'libraryShuffled':
      return true;
    case 'cardMoved':
      return e.reason === 'draw';
    default:
      return false;
  }
}

/** A trigger is announced once per card per turn; later firings are repeats. */
export function triggerKey(e: Extract<GameEvent, { type: 'triggerPushed' }>, turn: number): string {
  return `${turn}:${e.controller}:${e.sourceCardId}`;
}
/** A repeated trigger: only its ring and streaks, so it barely holds the board. */
export const REPEAT_TRIGGER_MS = 200;

export function isDeath(e: GameEvent): boolean {
  return e.type === 'cardMoved' && e.from === 'battlefield' && DEATHS.has(e.reason);
}

/** A permanent exiled: it burns where it stood before flying off, like a death. */
export function isExiledPermanent(e: GameEvent): boolean {
  return e.type === 'cardMoved' && e.from === 'battlefield' && e.to === 'exile';
}

/** Who did it — the active player unless the event names its actor. */
function actorOf(e: GameEvent, active: Seat | null): Seat | null {
  switch (e.type) {
    case 'spellCast':
    case 'abilityActivated':
    case 'attackersDeclared':
    case 'blockersDeclared':
      return e.seat;
    case 'triggerPushed':
      return e.controller;
    case 'revealed':
      return e.by;
    case 'turnBegan':
      return e.active;
    default:
      return active;
  }
}

const isCombatHit = (e: GameEvent) => e.type === 'damageDealt' && e.combat;

/** Someone else's play from hand to the battlefield or the stack: long enough to see what it was. */
export const PLAY_FROM_HAND_MS = 450;
function isPlayFromHand(e: GameEvent): boolean {
  if (e.type === 'landPlayed') return true;
  // a cast already holds on its spellCast beat
  return e.type === 'cardMoved' && e.from === 'hand' && (e.to === 'battlefield' || e.to === 'stack') && e.reason !== 'cast';
}

/** A typed P/T: remove the standing correction, then add the folded one. */
function isPtCorrection(e: GameEvent): boolean {
  if (e.type === 'modifierAdded') return e.modifier.note === PT_CORRECTION;
  if (e.type === 'modifierRemoved') return e.note === PT_CORRECTION;
  return false;
}

/**
 * `you`: the seat whose own actions keep the short default holds — the solo
 * human, or the claimed seat online. `null` (spectating) treats every seat as
 * someone else. `anchors` name who submitted each action: at the hand-played
 * table anyone acts on anyone's turn, so there the active player is only a fallback.
 */
export function pace(steps: readonly ViewStep[], you: Seat | null, anchors: readonly RewindAnchor[] = []): PlaybackStep[] {
  let view: PlayerView | null = null;
  let active: Seat | null = null;
  // the turn each step belongs to, to drop whole turns when over budget
  const turnOf: number[] = [];
  let turn = 0;
  const announced = new Set<string>();
  const out: PlaybackStep[] = steps.map((s, i) => {
    const e = s.event;
    if (s.view) view = s.view;
    if (view) active = view.turn.active;
    if (e.type === 'turnBegan') {
      active = e.active;
      turn++;
    }
    turnOf.push(turn);
    // ADR-051: the pregame deal and mulligans keep their own pacing.
    if (view && view.turn.number === 0) return s;
    // the automated drive runs bots inside a human's action: there the anchor would name the human
    const actor = view?.play === 'table' ? actorAt(anchors, s.seq) ?? actorOf(e, active) : actorOf(e, active);
    const own = you !== null && actor === you;
    if (isCombatHit(e)) {
      const next = steps[i + 1]?.event;
      const last = !next || !isCombatHit(next);
      return { ...s, holdMs: last ? VOLLEY_HOLD[own ? 'own' : 'others'] : VOLLEY_STAGGER_MS };
    }
    if (isDeath(e) || isExiledPermanent(e)) return { ...s, holdMs: DEATH_MS };
    if (e.type === 'triggerPushed' && view) {
      const key = triggerKey(e, view.turn.number);
      const repeat = announced.has(key);
      announced.add(key);
      if (repeat) return { ...s, holdMs: Math.min(REPEAT_TRIGGER_MS, defaultDuration(e, view)) };
    }
    // Keep one paint so ImpactLayer can spawn the floating delta. Its effect
    // outlives this short hold; the optimistic score already painted each press.
    if (e.type === 'lifeChanged' && e.reason === 'manual') return { ...s, holdMs: 100 };
    // Holding the remove paints the uncorrected P/T, then the add paints the
    // typed one. Zero collapses the pair into the final view on drain.
    if (isPtCorrection(e)) return { ...s, holdMs: 0 };
    if (own) return s;
    if (isPlayFromHand(e)) return { ...s, holdMs: Math.max(PLAY_FROM_HAND_MS, othersBeat(e) ?? 0, defaultDuration(e, s.view)) };
    const beat = othersBeat(e);
    if (beat !== null) return { ...s, holdMs: beat };
    if (isMinor(e)) return { ...s, holdMs: MINOR };
    return s;
  });
  return fitBudget(out, turnOf);
}

function holdOf(s: PlaybackStep): number {
  return s.holdMs ?? defaultDuration(s.event, s.view);
}

/** Drop the oldest whole turns until the batch fits; the newest turn always plays. */
function fitBudget(steps: PlaybackStep[], turnOf: number[]): PlaybackStep[] {
  let total = steps.reduce((sum, s) => sum + holdOf(s), 0);
  if (total <= HARD_CAP_MS) return steps;
  const lastTurn = turnOf[turnOf.length - 1] ?? 0;
  const out = [...steps];
  for (let t = turnOf[0] ?? 0; t < lastTurn && total > HARD_CAP_MS; t++) {
    out.forEach((s, i) => {
      if (turnOf[i] !== t) return;
      total -= holdOf(s);
      out[i] = { ...s, holdMs: 0 };
    });
  }
  if (total > HARD_CAP_MS) {
    out.forEach((s, i) => {
      if (turnOf[i] === lastTurn && isMinor(s.event)) out[i] = { ...s, holdMs: 0 };
    });
  }
  return out;
}
