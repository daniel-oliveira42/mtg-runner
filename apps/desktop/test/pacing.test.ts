import { describe, expect, it } from 'vitest';
import { createGame, fixtures, project, PT_CORRECTION, type GameEvent, type PlayerView } from '@mtg-runner/engine';
import { defaultDuration } from '../src/game/animationQueue';
import { DEATH_MS, HARD_CAP_MS, PLAY_FROM_HAND_MS, REPEAT_TRIGGER_MS, VOLLEY_STAGGER_MS, pace } from '../src/game/pacing';
import type { ViewStep } from '../src/game/protocol';

const game = createGame({ seed: 42, format: 'freeform', defs: fixtures.ALL_FIXTURES,
  players: [{ name: 'Ana', deck: fixtures.RED_AGGRO }, { name: 'Beto', deck: fixtures.GREEN_STOMPY }] });
const viewFor = (active = 1, turn = 3): PlayerView => {
  const v = project(game.state, 0);
  return { ...v, turn: { ...v.turn, number: turn, active } };
};
const tableView = (active = 1): PlayerView => ({ ...viewFor(active), play: 'table' });
const step = (event: GameEvent, seq = 0, view: PlayerView | undefined = viewFor()): ViewStep => ({ event, seq, view });
const cast = (seat: number): GameEvent => ({ type: 'spellCast', seat, stackId: 1, objectId: 1, cardId: 1,
  name: 'Faísca', scripted: true, fromZone: 'hand', targets: [], x: 0 });
const hit = (combat: boolean): GameEvent => ({ type: 'damageDealt', source: 5, target: { kind: 'player', seat: 0 },
  amount: 2, combat, deathtouch: false, lifelink: false });
const tap: GameEvent = { type: 'tapped', objectId: 5, tapped: true };
const pass = { event: { type: 'priorityPassed', seat: 1 } as GameEvent, seq: 0 };
const hold = (s: ViewStep & { holdMs?: number }) => s.holdMs ?? defaultDuration(s.event, s.view);

describe('pacing', () => {
  it("gives someone else's spell a full beat and keeps your own on the default", () => {
    const [theirs, mine] = pace([step(cast(1)), step(cast(0), 1, viewFor(0))], 0);
    expect(hold(theirs!)).toBeGreaterThanOrEqual(800);
    expect(mine!.holdMs).toBeUndefined();
  });

  it("holds someone else's reveal long enough to see the cards turn, and yours on the default", () => {
    const reveal = (by: number): GameEvent => ({ type: 'revealed', by, objectIds: [5], to: 'all', until: 'endOfTurn' });
    // whose reveal it is follows `by`, not whose turn it is
    const [theirs, mine] = pace([step(reveal(1), 0, viewFor(0)), step(reveal(0), 1)], 0);
    expect(hold(theirs!)).toBeGreaterThanOrEqual(900);
    expect(mine!.holdMs).toBeUndefined();
    expect(hold(mine!)).toBeGreaterThan(400);
  });

  it("runs someone else's bookkeeping quick", () => {
    const [t] = pace([step(tap)], 0);
    expect(hold(t!)).toBeLessThan(defaultDuration(tap));
  });

  it('does not hold a typed P/T correction, and still holds a pump', () => {
    const removed: GameEvent = { type: 'modifierRemoved', objectId: 5, modifierId: 1, note: PT_CORRECTION };
    const added: GameEvent = {
      type: 'modifierAdded', objectId: 5,
      modifier: { id: 2, source: 'manual', power: 3, toughness: 0, until: null, note: PT_CORRECTION },
    };
    const pump: GameEvent = {
      type: 'modifierAdded', objectId: 5,
      modifier: { id: 3, source: 'manual', power: 2, toughness: 2, until: 'endOfTurn', note: 'manual +2/+2' },
    };
    const out = pace([step(removed), step(added, 1), step(pump, 2)], 0);
    expect(out[0]!.holdMs).toBe(0);
    expect(out[1]!.holdMs).toBe(0);
    expect(out[2]!.holdMs).toBeUndefined();
    expect(hold(out[2]!)).toBe(defaultDuration(pump));
  });

  it('paints the accumulated manual life event for its floating number without a long hold', () => {
    const life: GameEvent = { type: 'lifeChanged', seat: 0, delta: -3, life: 37, reason: 'manual' };
    const hold = pace([step(life, 0, viewFor(1))], 0)[0]?.holdMs;
    expect(hold).toBeGreaterThan(0);
    expect(hold).toBeLessThan(150);
  });

  it('plays combat damage as one volley: quick hits, the last one holds', () => {
    const out = pace([step(hit(true)), step(hit(true)), step(hit(true)), step(hit(false))], 0);
    expect(out.slice(0, 2).map((s) => s.holdMs)).toEqual([VOLLEY_STAGGER_MS, VOLLEY_STAGGER_MS]);
    expect(hold(out[2]!)).toBeGreaterThan(500);
    expect(hold(out[3]!)).toBeGreaterThan(500);
  });

  it('gives a creature dying time to be seen, for anyone', () => {
    const dies: GameEvent = { type: 'cardMoved', cardId: 1, from: 'battlefield', to: 'graveyard', oldObjectId: 5,
      newObjectId: 6, owner: 0, controller: 0, reason: 'sba' };
    expect(pace([step(dies, 0, viewFor(0))], 0)[0]!.holdMs).toBe(DEATH_MS);
  });

  it('holds an exiled permanent as long as a death, so it burns before it flies', () => {
    const exiled: GameEvent = { type: 'cardMoved', cardId: 1, from: 'battlefield', to: 'exile', oldObjectId: 5,
      newObjectId: 6, owner: 1, controller: 1, reason: 'exile' };
    expect(pace([step(exiled)], 0)[0]!.holdMs).toBe(DEATH_MS);
    expect(pace([step(exiled, 0, viewFor(0))], 0)[0]!.holdMs).toBe(DEATH_MS);
  });

  it('a card triggering again the same turn barely holds the board', () => {
    const trig = (sourceCardId: number): GameEvent => ({ type: 'triggerPushed', stackId: 1, sourceObjectId: 5, sourceCardId,
      name: 'Enxame', controller: 1, description: '', targets: [] });
    const out = pace([step(trig(7)), step(trig(7)), step(trig(8))], 0);
    expect(hold(out[0]!)).toBeGreaterThanOrEqual(500);
    expect(out[1]!.holdMs).toBe(REPEAT_TRIGGER_MS);
    expect(hold(out[2]!)).toBeGreaterThanOrEqual(500);
  });

  it('a spectator sees every seat as someone else', () => {
    expect(hold(pace([step(cast(0), 0, viewFor(0))], null)[0]!)).toBeGreaterThanOrEqual(800);
  });

  it('leaves the pregame deal alone', () => {
    expect(pace([step(cast(1), 0, viewFor(1, 0))], 0)[0]!.holdMs).toBeUndefined();
  });

  it('silent steps stay silent', () => {
    expect(hold(pace([pass], 0)[0]!)).toBe(0);
  });

  it('over budget, drops the oldest whole turns and plays the newest one', () => {
    const turn = (n: number, active: number): ViewStep[] => [
      step({ type: 'turnBegan', turn: n, active }, 0, viewFor(active, n)),
      ...Array.from({ length: 30 }, () => step(cast(active), 0, viewFor(active, n))),
    ];
    const out = pace([...turn(4, 1), ...turn(5, 2), ...turn(6, 3)], 0);
    const total = out.reduce((sum, s) => sum + hold(s), 0);
    expect(total).toBeLessThanOrEqual(HARD_CAP_MS);
    expect(out.slice(0, 31).every((s) => s.holdMs === 0)).toBe(true);
    expect(out.slice(-30).every((s) => hold(s) >= 800)).toBe(true);
  });

  it("holds someone else's play from hand to the battlefield or the stack, whoever's turn it is", () => {
    const put = (to: 'battlefield' | 'stack'): GameEvent => ({ type: 'cardMoved', cardId: 7, oldObjectId: 7, newObjectId: 8,
      from: 'hand', to, owner: 1, controller: 1, reason: 'manual' });
    const anchors = [{ seq: 0, label: 'a', seat: 1 }, { seq: 2, label: 'b', seat: 0 }];
    // your turn (active 0), but seat 1 acted: the anchor names the actor
    const [field, stack, mine] = pace([step(put('battlefield'), 0, tableView(0)), step(put('stack'), 1, tableView(0)),
      step(put('battlefield'), 2, tableView(0))], 0, anchors);
    expect(hold(field!)).toBeGreaterThanOrEqual(PLAY_FROM_HAND_MS);
    expect(hold(stack!)).toBeGreaterThanOrEqual(PLAY_FROM_HAND_MS);
    expect(mine!.holdMs).toBeUndefined();
  });

  it("at the hand-played table an anchor makes your gesture yours, on someone else's turn", () => {
    const [t] = pace([step(tap, 4, tableView(1))], 0, [{ seq: 3, label: 'virar', seat: 0 }]);
    expect(t!.holdMs).toBeUndefined();
  });

  it('in the automated table a bot turn inside your pass stays theirs', () => {
    // your pass started the batch; the bot's spell came out of the same drive
    const [t] = pace([step(cast(1), 4, viewFor(1))], 0, [{ seq: 3, label: 'passar', seat: 0 }]);
    expect(hold(t!)).toBeGreaterThanOrEqual(800);
  });
});
