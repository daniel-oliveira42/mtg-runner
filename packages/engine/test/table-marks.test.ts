/**
 * Table mode gestures: arrows drawn on the table (`manual.addMarks` /
 * `removeMarks` / `clearMarks`), moving a batch of cards with partial success
 * (`manual.moveCards`) and counters by delta (`manual.adjustCounters`).
 */
import { describe, expect, it } from 'vitest';
import { act, multiplayerConfig, start, twoPlayerConfig } from './helpers';
import { apply, fixtures, migrateState, type Action, objectView, project, type DeckList, type GameState, type MarkSpec, type Seat } from '@mtg-runner/engine';

const { FOREST, TEST_BEAR, TEST_WALKER, TEST_ORACLE } = fixtures;

const mixed = (): DeckList =>
  fixtures.deck([
    [FOREST, 20],
    [TEST_BEAR, 12],
    [TEST_WALKER, 4],
    [TEST_ORACLE, 4],
  ]);

const tableOf = (n: number) => multiplayerConfig(Array.from({ length: n }, mixed), { play: 'table' });

function find(state: GameState, seat: Seat, name: string, skip: number[] = []): number {
  const z = state.zones[seat]!;
  const id = [...z.hand, ...z.library].find((o) => !skip.includes(o) && objectView(state, o).name === name);
  if (id === undefined) throw new Error(`${name} not found for seat ${seat}`);
  return id;
}

function onField(state: GameState, seat: Seat, name: string): { state: GameState; id: number } {
  const s = act(fixtures.showTo(state, seat, find(state, seat, name)), { type: 'manual.moveCard', seat, objectId: find(state, seat, name), to: 'battlefield' }).state;
  return { state: s, id: s.battlefield[s.battlefield.length - 1]! };
}

const attack = (source: number, seat: Seat): MarkSpec => ({ kind: 'attack', source, target: { kind: 'player', seat } });
const block = (source: number, attacker: number): MarkSpec => ({ kind: 'block', source, target: { kind: 'object', objectId: attacker } });

/** Four seats: two bears for seat 0, one bear each for seats 1 and 2, a walker for seat 3. */
function table4() {
  let s = start(tableOf(4)).state;
  let r = onField(s, 0, 'Test Bear');
  const a1 = r.id;
  r = onField(r.state, 0, 'Test Bear');
  const a2 = r.id;
  r = onField(r.state, 1, 'Test Bear');
  const b1 = r.id;
  r = onField(r.state, 2, 'Test Bear');
  const b2 = r.id;
  r = onField(r.state, 3, 'Test Swarm Queen');
  const pw = r.id;
  s = r.state;
  return { s, a1, a2, b1, b2, pw };
}

describe('table marks', () => {
  it('any seat draws an attack, everyone sees it, and nothing in the game moves', () => {
    const { s, a1 } = table4();
    const r = act(s, { type: 'manual.addMarks', seat: 2, turn: s.turn.number, marks: [attack(a1, 1)] });
    expect(r.state.marks).toEqual([{ kind: 'attack', source: a1, target: { kind: 'player', seat: 1 }, by: 2 }]);
    expect(r.steps.map((st) => st.event.type)).toEqual(['marksAdded']);
    for (const seat of [0, 1, 2, 3] as const) expect(project(r.state, seat).marks).toEqual(r.state.marks);
    // no damage, no tap, no priority, no attacking flag
    expect(r.state.objects[a1]).toEqual(s.objects[a1]);
    expect(r.state.players.map((p) => p.life)).toEqual(s.players.map((p) => p.life));
    expect(r.pending).toBeNull();
  });

  it('one attack per source: a new target replaces the old one; a planeswalker is a target too', () => {
    const { s, a1, pw } = table4();
    let r = act(s, { type: 'manual.addMarks', seat: 0, turn: 1, marks: [attack(a1, 1)] });
    r = act(r.state, { type: 'manual.addMarks', seat: 0, turn: 1, marks: [{ kind: 'attack', source: a1, target: { kind: 'object', objectId: pw } }] });
    expect(r.state.marks).toHaveLength(1);
    expect(r.state.marks[0]!.target).toEqual({ kind: 'object', objectId: pw });
    expect(r.steps.map((st) => st.event.type)).toEqual(['marksRemoved', 'marksAdded']);
  });

  it('a blocker may block several attackers; a block needs a marked attacker; no self link', () => {
    const { s, a1, a2, b1 } = table4();
    let r = act(s, { type: 'manual.addMarks', seat: 0, turn: 1, marks: [attack(a1, 1), attack(a2, 1)] });
    expect(apply(s, { type: 'manual.addMarks', seat: 1, turn: 1, marks: [block(b1, a1)] }).error).toMatch(/not marked as attacking/);
    r = act(r.state, { type: 'manual.addMarks', seat: 1, turn: 1, marks: [block(b1, a1)] });
    r = act(r.state, { type: 'manual.addMarks', seat: 3, turn: 1, marks: [block(b1, a2)] });
    expect(r.state.marks.filter((m) => m.kind === 'block')).toHaveLength(2);
    const same = act(r.state, { type: 'manual.addMarks', seat: 1, turn: 1, marks: [block(a1, a1), block(b1, a1)] });
    expect(same.steps).toEqual([]);
  });

  it('removing an attack takes the blocks on it along; a repeated mark is a no-op', () => {
    const { s, a1, b1, b2 } = table4();
    let r = act(s, { type: 'manual.addMarks', seat: 0, turn: 1, marks: [attack(a1, 1)] });
    r = act(r.state, { type: 'manual.addMarks', seat: 1, turn: 1, marks: [block(b1, a1), block(b2, a1)] });
    expect(act(r.state, { type: 'manual.addMarks', seat: 1, turn: 1, marks: [block(b1, a1)] }).steps).toEqual([]);
    r = act(r.state, { type: 'manual.removeMarks', seat: 2, turn: 1, marks: [attack(a1, 1)] });
    expect(r.state.marks).toEqual([]);
    expect(r.steps).toHaveLength(1);
    expect(r.steps[0]!.event).toMatchObject({ type: 'marksRemoved', by: 2 });
  });

  it('a plain arrow goes from any permanent to any other, several per source, and leaves with them', () => {
    const { s, a1, a2, b1, pw } = table4();
    const point = (source: number, objectId: number): MarkSpec => ({ kind: 'point', source, target: { kind: 'object', objectId } });
    let r = act(s, { type: 'manual.addMarks', seat: 2, turn: 1, marks: [point(b1, a1), point(b1, pw)] });
    r = act(r.state, { type: 'manual.addMarks', seat: 2, turn: 1, marks: [point(b1, a2), point(pw, pw)] });
    expect(r.state.marks.map((m) => [m.kind, m.source, m.target.kind === 'object' ? m.target.objectId : null])).toEqual([
      ['point', b1, a1],
      ['point', b1, pw],
      ['point', b1, a2],
    ]);
    // a point is not an attack: nothing can block what it points at
    expect(apply(r.state, { type: 'manual.addMarks', seat: 0, turn: 1, marks: [block(a2, b1)] }).error).toMatch(/not marked as attacking/);
    r = act(r.state, { type: 'manual.moveCard', seat: 0, objectId: a1, to: 'graveyard' });
    expect(r.state.marks.map((m) => m.target)).toEqual([{ kind: 'object', objectId: pw }, { kind: 'object', objectId: a2 }]);
  });

  it('two seats drawing at once never overwrite each other', () => {
    const { s, a1, a2 } = table4();
    let r = act(s, { type: 'manual.addMarks', seat: 0, turn: 1, marks: [attack(a1, 1)] });
    r = act(r.state, { type: 'manual.addMarks', seat: 3, turn: 1, marks: [attack(a2, 2)] });
    expect(r.state.marks.map((m) => [m.source, m.by])).toEqual([[a1, 0], [a2, 3]]);
  });

  it('a permanent leaving the battlefield takes its marks along; coming back it gets none', () => {
    const { s, a1, b1 } = table4();
    let r = act(s, { type: 'manual.addMarks', seat: 0, turn: 1, marks: [attack(a1, 1)] });
    r = act(r.state, { type: 'manual.addMarks', seat: 1, turn: 1, marks: [block(b1, a1)] });
    r = act(r.state, { type: 'manual.moveCard', seat: 0, objectId: a1, to: 'graveyard' });
    expect(r.state.marks).toEqual([]);
    expect(r.steps.at(-1)!.event).toMatchObject({ type: 'marksRemoved', by: null });
    const back = r.state.zones[0]!.graveyard.at(-1)!;
    r = act(r.state, { type: 'manual.moveCard', seat: 0, objectId: back, to: 'battlefield' });
    expect(r.state.marks).toEqual([]);
  });

  it('a gone target cancels the request; a gone source is skipped and reported', () => {
    const { s, a1, a2, b1 } = table4();
    let r = act(s, { type: 'manual.addMarks', seat: 0, turn: 1, marks: [attack(a1, 1)] });
    const gone = act(r.state, { type: 'manual.moveCard', seat: 0, objectId: a1, to: 'hand' }).state;
    expect(apply(gone, { type: 'manual.addMarks', seat: 1, turn: 1, marks: [block(b1, a1)] }).error).toBeTruthy();
    r = act(gone, { type: 'manual.addMarks', seat: 0, turn: 1, marks: [attack(a1, 2), attack(a2, 2)] });
    expect(r.state.marks.map((m) => m.source)).toEqual([a2]);
    expect(r.steps.at(-1)!.event).toMatchObject({ type: 'marksAdded', skipped: [a1] });
    expect(apply(gone, { type: 'manual.addMarks', seat: 0, turn: 1, marks: [attack(a1, 2)] }).error).toMatch(/left the table/);
  });

  it('an attack on a seat that conceded goes away', () => {
    const { s, a1, a2 } = table4();
    let r = act(s, { type: 'manual.addMarks', seat: 0, turn: 1, marks: [attack(a1, 2), attack(a2, 1)] });
    r = act(r.state, { type: 'concede', seat: 2 });
    expect(r.state.marks.map((m) => m.source)).toEqual([a2]);
  });

  it('passing the turn wipes every mark (the host as author), moving the phase marker does not', () => {
    const { s, a1 } = table4();
    let r = act(s, { type: 'manual.addMarks', seat: 0, turn: 1, marks: [attack(a1, 1)] });
    r = act(r.state, { type: 'manual.setStep', seat: 0, step: 'beginCombat' });
    expect(r.state.marks).toHaveLength(1);
    r = act(r.state, { type: 'manual.passTurn', seat: 0 });
    expect(r.state.marks).toEqual([]);
    expect(r.steps.find((st) => st.event.type === 'marksCleared')!.event).toEqual({ type: 'marksCleared', by: null, count: 1 });
  });

  it('the active seat conceding wipes them too, and the game ending leaves none', () => {
    const { s, b1 } = table4();
    const marked = act(s, { type: 'manual.addMarks', seat: 1, turn: 1, marks: [attack(b1, 2)] }).state;
    expect(act(marked, { type: 'concede', seat: 0 }).state.marks).toEqual([]);
    let two = start(tableOf(2)).state;
    const r = onField(two, 0, 'Test Bear');
    two = act(r.state, { type: 'manual.addMarks', seat: 0, turn: 1, marks: [attack(r.id, 1)] }).state;
    const over = act(two, { type: 'concede', seat: 1 }).state;
    expect(over.over).toBeTruthy();
    expect(over.marks).toEqual([]);
  });

  it('a request from a turn that already passed is refused', () => {
    const { s, a1 } = table4();
    const next = act(s, { type: 'manual.passTurn', seat: 0 }).state;
    const r = apply(next, { type: 'manual.addMarks', seat: 0, turn: 1, marks: [attack(a1, 1)] });
    expect(r.error).toMatch(/turn already passed/);
    expect(r.state).toBe(next);
    expect(apply(next, { type: 'manual.clearMarks', seat: 0, turn: 1 }).error).toMatch(/turn already passed/);
  });

  it('a seat clears only the arrows it drew, and the blocks on its attacks go with them', () => {
    const { s, a1, a2, b1, b2 } = table4();
    let r = act(s, { type: 'manual.addMarks', seat: 0, turn: 1, marks: [attack(a1, 1), attack(a2, 2)] });
    r = act(r.state, { type: 'manual.addMarks', seat: 1, turn: 1, marks: [block(b1, a1)] });
    r = act(r.state, { type: 'manual.addMarks', seat: 2, turn: 1, marks: [attack(b2, 1)] });
    const marked = r.state;

    // someone else's click leaves seat 0's arrows alone
    r = act(marked, { type: 'manual.clearMarks', seat: 3, turn: 1 });
    expect(r.steps).toEqual([]);
    expect(r.state.marks).toEqual(marked.marks);

    r = act(marked, { type: 'manual.clearMarks', seat: 0, turn: 1 });
    expect(r.state.marks).toEqual([{ kind: 'attack', source: b2, target: { kind: 'player', seat: 1 }, by: 2 }]);
    expect(r.steps.map((st) => st.event)).toEqual([
      {
        type: 'marksRemoved',
        by: 0,
        marks: [
          { kind: 'attack', source: a1, target: { kind: 'player', seat: 1 }, by: 0 },
          { kind: 'attack', source: a2, target: { kind: 'player', seat: 2 }, by: 0 },
          { kind: 'block', source: b1, target: { kind: 'object', objectId: a1 }, by: 1 },
        ],
      },
    ]);
  });

  it('marks are refused in the scripted game', () => {
    const s = start(twoPlayerConfig(fixtures.RED_AGGRO, fixtures.GREEN_STOMPY)).state;
    const actions: Action[] = [
      { type: 'manual.addMarks', seat: 0, turn: s.turn.number, marks: [] },
      { type: 'manual.removeMarks', seat: 0, turn: s.turn.number, marks: [] },
      { type: 'manual.clearMarks', seat: 0, turn: s.turn.number },
    ];
    for (const action of actions) {
      const r = apply(s, action);
      expect(r.error).toMatch(/not available in scripted/);
      expect(r.state).toBe(s);
    }
    expect(s.marks).toEqual([]);
  });

  it('an old snapshot without marks migrates to an empty list', () => {
    const { s } = table4();
    const { marks: _drop, ...old } = s;
    expect(migrateState(old as GameState).marks).toEqual([]);
  });
});

describe('manual.moveCards', () => {
  it('moves each card in order; the first given ends on top of the library', () => {
    const s = start(tableOf(2)).state;
    const hand = s.zones[0]!.hand.slice(0, 3);
    const r = act(s, { type: 'manual.moveCards', seat: 0, objectIds: hand, to: 'library', position: 'top' });
    const ev = r.steps.at(-1)!.event;
    expect(ev).toMatchObject({ type: 'cardsMovedBatch', to: 'library', failed: [] });
    if (ev.type !== 'cardsMovedBatch') throw new Error();
    expect(r.state.zones[0]!.library.slice(0, 3)).toEqual(ev.moved.map((m) => m.to));
    expect(ev.moved.map((m) => m.from)).toEqual(hand);
  });

  it('to the bottom, the first given stays above the rest', () => {
    const s = start(tableOf(2)).state;
    const hand = s.zones[0]!.hand.slice(0, 3);
    const r = act(s, { type: 'manual.moveCards', seat: 0, objectIds: hand, to: 'library', position: 'bottom' });
    const ev = r.steps.at(-1)!.event;
    if (ev.type !== 'cardsMovedBatch') throw new Error();
    expect(r.state.zones[0]!.library.slice(-3)).toEqual(ev.moved.map((m) => m.to));
  });

  it('onto the stack, the first given is the top item', () => {
    const s = start(tableOf(2)).state;
    const hand = s.zones[0]!.hand.slice(0, 2);
    const r = act(s, { type: 'manual.moveCards', seat: 0, objectIds: hand, to: 'stack' });
    const ev = r.steps.at(-1)!.event;
    if (ev.type !== 'cardsMovedBatch') throw new Error();
    expect(r.state.stack.map((i) => i.objectId)).toEqual([ev.moved[1]!.to, ev.moved[0]!.to]);
  });

  it('a card already there stays and is reported; a refused one does not stop the others', () => {
    const s0 = start(tableOf(2)).state;
    const { state: s, id: bear } = onField(s0, 0, 'Test Bear');
    const hand = s.zones[0]!.hand[0]!;
    const r = act(s, { type: 'manual.moveCards', seat: 0, objectIds: [bear, hand, 9999], to: 'battlefield' });
    const ev = r.steps.at(-1)!.event;
    expect(ev).toMatchObject({
      type: 'cardsMovedBatch',
      failed: [
        { objectId: bear, reason: 'alreadyThere' },
        { objectId: 9999, reason: 'gone' },
      ],
    });
    if (ev.type !== 'cardsMovedBatch') throw new Error();
    expect(ev.moved.map((m) => m.from)).toEqual([hand]);
    expect(r.state.objects[bear]).toEqual(s.objects[bear]);
  });

  it('a move the engine refuses rolls back on its own, with nothing half done', () => {
    const s = start(tableOf(2)).state;
    const hand = s.zones[0]!.hand.slice(0, 2);
    // face down only into exile: every move is refused, the state stays as it was
    const r = act(s, { type: 'manual.moveCards', seat: 0, objectIds: hand, to: 'graveyard', faceDown: true });
    expect(r.state.zones).toEqual(s.zones);
    expect(r.steps.map((st) => st.event.type)).toEqual(['cardsMovedBatch']);
  });

  it('cards of different owners go each to its own owner zone', () => {
    let s = start(tableOf(2)).state;
    let r = onField(s, 0, 'Test Bear');
    const mine = r.id;
    r = onField(r.state, 1, 'Test Bear');
    const theirs = r.id;
    // seat 0 handles only what it controls: seat 1 hands its bear over first
    s = act(r.state, { type: 'manual.setController', seat: 1, objectId: theirs, controller: 0 }).state;
    s = act(s, { type: 'manual.moveCards', seat: 0, objectIds: [mine, theirs], to: 'graveyard' }).state;
    expect(s.zones[0]!.graveyard).toHaveLength(1);
    expect(s.zones[1]!.graveyard).toHaveLength(1);
  });
});

describe('manual.adjustCounters', () => {
  it('adds to the current total, never below zero, and two deltas both count', () => {
    const s0 = start(tableOf(2)).state;
    const { state: s, id } = onField(s0, 0, 'Test Bear');
    let r = act(s, { type: 'manual.adjustCounters', seat: 0, objectId: id, counter: '+1/+1', delta: 1 });
    r = act(r.state, { type: 'manual.adjustCounters', seat: 0, objectId: id, counter: '+1/+1', delta: 1 });
    expect(r.state.objects[id]!.counters['+1/+1']).toBe(2);
    r = act(r.state, { type: 'manual.adjustCounters', seat: 0, objectId: id, counter: '+1/+1', delta: -5 });
    expect(r.state.objects[id]!.counters['+1/+1']).toBeUndefined();
    expect(r.steps[0]!.event).toMatchObject({ type: 'countersChanged', delta: -2, total: 0 });
    expect(apply(r.state, { type: 'manual.adjustCounters', seat: 0, objectId: id, counter: '+1/+1', delta: -1 }).steps).toEqual([]);
    expect(apply(r.state, { type: 'manual.adjustCounters', seat: 0, objectId: id, counter: '+1/+1', delta: 0.5 }).error).toBeTruthy();
  });
});

describe('manual.reorderStack', () => {
  it('moves one item to a position from the top; nothing resolves', () => {
    const s0 = start(tableOf(2)).state;
    const hand = s0.zones[0]!.hand.slice(0, 3);
    let s = act(s0, { type: 'manual.moveCards', seat: 0, objectIds: hand, to: 'stack' }).state;
    const top = () => [...s.stack].reverse().map((i) => i.stackId);
    const [a, b, c] = top();
    const r = act(s, { type: 'manual.reorderStack', seat: 1, stackId: c!, position: 0 });
    s = r.state;
    expect(top()).toEqual([c, a, b]);
    expect(r.steps.map((st) => st.event.type)).toEqual(['stackReordered']);
    expect(act(s, { type: 'manual.reorderStack', seat: 0, stackId: c!, position: 0 }).steps).toEqual([]);
    s = act(s, { type: 'manual.reorderStack', seat: 0, stackId: c!, position: 2 }).state;
    expect(top()).toEqual([a, b, c]);
    expect(apply(s, { type: 'manual.reorderStack', seat: 0, stackId: c!, position: 3 }).error).toBeTruthy();
    expect(apply(s, { type: 'manual.reorderStack', seat: 0, stackId: 999, position: 0 }).error).toBeTruthy();
  });

  it('is refused in the scripted game', () => {
    const s = start(twoPlayerConfig(fixtures.RED_AGGRO, fixtures.GREEN_STOMPY)).state;
    expect(apply(s, { type: 'manual.reorderStack', seat: 0, stackId: 0, position: 0 }).error).toMatch(/not available in scripted/);
  });
});
