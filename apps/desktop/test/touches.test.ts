import { afterEach, describe, expect, it } from 'vitest';
import type { GameEvent } from '@mtg-runner/engine';
import { actorAt, applyTouches, clearTouches, seeTouch, touchedBy, touchesFrom } from '../src/game/touches';
import type { ViewStep } from '../src/game/protocol';

const step = (event: GameEvent, seq: number): ViewStep => ({ event, seq });
const put = (id: number, to: 'battlefield' | 'stack' | 'graveyard', controller = 1): GameEvent => ({ type: 'cardMoved', cardId: id,
  oldObjectId: id - 100, newObjectId: id, from: 'hand', to, owner: controller, controller, reason: 'manual' });
const tap = (id: number, manual = true): GameEvent => ({ type: 'tapped', objectId: id, tapped: true, ...(manual ? { manual } : {}) });
// Beto (1) acted from seq 0, you (0) from seq 10
const anchors = [{ seq: 0, label: 'Beto', seat: 1 }, { seq: 10, label: 'você', seat: 0 }];

afterEach(() => clearTouches());

describe('cards another seat touched', () => {
  it('names the actor from the latest anchor at or before the step', () => {
    expect(actorAt(anchors, 3)).toBe(1);
    expect(actorAt(anchors, 10)).toBe(0);
    expect(actorAt([], 3)).toBeNull();
    expect(actorAt([{ seq: 0, label: 'auto' }], 3)).toBeNull();
    // one anchor per step: only the action's first step carries the seat
    expect(actorAt([{ seq: 0, label: 'a', seat: 2 }, { seq: 1, label: 'b' }, { seq: 2, label: 'c' }], 2)).toBe(2);
  });

  it('outlines what another seat put onto the battlefield or the stack, tapped by hand or changed', () => {
    const steps = [
      step(put(1, 'battlefield'), 1), step(put(2, 'stack'), 2), step(put(3, 'graveyard'), 3),
      step(tap(4), 4), step(tap(5, false), 5),
      step({ type: 'countersChanged', objectId: 6, counter: '+1/+1', delta: 1, total: 1 }, 6),
      step({ type: 'modifierAdded', objectId: 7, modifier: { id: 1, source: 'manual', power: 2, toughness: 2, until: null } }, 7),
    ];
    expect([...touchesFrom(steps, anchors, 0).touched]).toEqual([[1, 1], [2, 1], [4, 1], [6, 1], [7, 1]]);
  });

  it('mana does not count: a hand tap followed by mana', () => {
    const steps = [step(tap(4), 1), step({ type: 'manaChanged', seat: 1, pip: 'G', delta: 1, total: 1 }, 2)];
    expect(touchesFrom(steps, anchors, 0).touched.size).toBe(0);
  });

  it('your own actions never outline, even on another seat\'s card', () => {
    expect(touchesFrom([step(tap(4), 11), step(put(8, 'battlefield', 1), 12)], anchors, 0).touched.size).toBe(0);
  });

  it('stays until you hover it or your own turn begins', () => {
    applyTouches(touchesFrom([step(put(1, 'battlefield'), 1), step(tap(4), 2)], anchors, 0));
    expect(touchedBy(1)).toBe(1);
    seeTouch(1);
    expect(touchedBy(1)).toBeNull();
    expect(touchedBy(4)).toBe(1);
    // Beto passes; another seat's turn keeps it, yours clears it
    applyTouches(touchesFrom([step({ type: 'turnBegan', turn: 2, active: 2 }, 3)], anchors, 0));
    expect(touchedBy(4)).toBe(1);
    applyTouches(touchesFrom([step({ type: 'turnBegan', turn: 3, active: 0 }, 4)], anchors, 0));
    expect(touchedBy(4)).toBeNull();
  });
});
