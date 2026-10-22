import { fixtures, type GameConfig, type GameEvent, type PlayerView, type TableStep } from '@mtg-runner/engine';
import type { Host } from './host';

const KEY = 'mtg-runner:onboarding-dismissed';
let dismissed = false;
export function onboardingDismissed(): boolean {
  try { return dismissed || localStorage.getItem(KEY) === '1'; } catch { return dismissed; }
}
export function dismissOnboarding(): void {
  dismissed = true;
  try { localStorage.setItem(KEY, '1'); } catch { /* Session-only when storage is unavailable. */ }
}

export function trainingConfig(): GameConfig {
  return {
    seed: 42, format: 'freeform', play: 'table',
    defs: [fixtures.FOREST, fixtures.TEST_BEAR],
    players: [0, 1].map(seat => ({ name: seat === 0 ? 'Alex' : 'Sam', manualAllowed: true,
      deck: fixtures.deck([[fixtures.FOREST, 12], [fixtures.TEST_BEAR, 20]]) })),
  };
}

/**
 * Uses only ordinary engine actions; the opponent has no controller or connection.
 * The turn course also starts with a Forest of yours in play, so the land
 * played this turn makes the two mana a Test Bear costs.
 */
export async function prepareTraining(host: Host, course: CourseId = 'mesa'): Promise<void> {
  for (const seat of [0, 1]) {
    const decision = host.getState()?.open.find(d => d.seat === seat && d.kind === 'mulligan');
    if (decision) await host.submit({ type: 'decide', seat, decisionId: decision.id, choice: { kind: 'mulligan', keep: true } });
  }
  for (const seat of [0, 1]) {
    const state = host.getState()!;
    const hand = state.zones[seat]!.hand;
    const creature = hand.find(id => state.cards[state.objects[id]!.cardId]?.oracleId === fixtures.TEST_BEAR.oracleId);
    if (creature !== undefined) await host.submit({ type: 'manual.moveCard', seat, objectId: creature, to: 'battlefield' });
  }
  if (course === 'turno') {
    const state = host.getState()!;
    const land = state.zones[0]!.hand.find(id => state.cards[state.objects[id]!.cardId]?.oracleId === fixtures.FOREST.oracleId);
    if (land !== undefined) await host.submit({ type: 'manual.moveCard', seat: 0, objectId: land, to: 'battlefield' });
  }
}

/** A course runs on the training table: `mesa` teaches the controls, `turno` (learner mode) the turn itself. */
export type CourseId = 'mesa' | 'turno';

export type Exercise = 'inspect' | 'move' | 'tap' | 'graveyard' | 'life' | 'counter' | 'token' | 'draw' | 'library' | 'shuffle' | 'batch' | 'turn'
  // the turn course (learner mode): the step marker, a land, its mana, a creature cast, the stack, an attack, damage
  | `step:${TableStep}` | 'land' | 'mana' | 'cast' | 'stack' | 'attack' | 'damage' | null;
export function exerciseComplete(exercise: Exercise, events: readonly GameEvent[], view: PlayerView | null): boolean {
  if (!view) return false;
  if (exercise?.startsWith('step:')) {
    const step = exercise.slice('step:'.length);
    return view.turn.step === step && events.some(e => e.type === 'stepBegan' && e.active === 0 && e.step === step);
  }
  switch (exercise) {
    case 'move': return events.some(e => e.type === 'cardMoved' && e.owner === 0 && e.to === 'battlefield' && e.reason === 'manual' && view.battlefield.some(c => c.objectId === e.newObjectId && c.controller === 0));
    case 'tap': return events.some(e => e.type === 'tapped' && e.manual && e.tapped && view.battlefield.some(c => c.objectId === e.objectId && c.controller === 0 && c.tapped));
    case 'graveyard': return events.some(e => e.type === 'cardMoved' && e.owner === 0 && e.to === 'graveyard' && e.reason === 'manual' && view.zones[0]?.graveyard.some(c => c.objectId === e.newObjectId));
    case 'life': return events.some(e => e.type === 'lifeChanged' && e.seat === 0);
    case 'counter': return events.some(e => e.type === 'countersChanged' && e.total > 0 && view.battlefield.some(c => c.controller === 0 && c.objectId === e.objectId && c.counters[e.counter] === e.total));
    case 'token': return events.some(e => e.type === 'cardMoved' && e.reason === 'token' && e.controller === 0 && view.battlefield.some(c => c.objectId === e.newObjectId && c.isToken));
    case 'draw': return events.some(e => e.type === 'cardMoved' && e.reason === 'draw' && e.owner === 0);
    case 'library': return view.pending?.seat === 0 && (view.pending.kind === 'arrangeTop' || view.pending.kind === 'librarySearch');
    case 'shuffle': return events.some(e => e.type === 'libraryShuffled' && e.seat === 0);
    case 'turn': return events.some(e => e.type === 'turnBegan' && e.active === 1) && view.turn.active === 1;
    case 'land': return events.some(e => e.type === 'cardMoved' && e.owner === 0 && e.to === 'battlefield' && e.reason === 'manual' && view.battlefield.some(c => c.objectId === e.newObjectId && c.controller === 0 && c.types.includes('Land')));
    case 'mana': return events.some(e => e.type === 'tapped' && e.manual && e.tapped && view.battlefield.some(c => c.objectId === e.objectId && c.controller === 0 && c.tapped && c.types.includes('Land')));
    case 'cast': return events.some(e => e.type === 'cardMoved' && e.owner === 0 && e.to === 'battlefield' && e.reason === 'manual' && view.battlefield.some(c => c.objectId === e.newObjectId && c.controller === 0 && c.types.includes('Creature')));
    // put an item on the stack, then take it off as if it resolved
    case 'stack': return events.some(e => e.type === 'stackNoteAdded' && e.seat === 0) && events.some(e => e.type === 'stackNoteRemoved' && e.seat === 0) && view.stack.length === 0;
    case 'attack': return view.marks.some(m => m.kind === 'attack' && m.by === 0);
    case 'damage': return events.some(e => e.type === 'lifeChanged' && e.seat === 1 && e.delta < 0);
    default: return false;
  }
}
