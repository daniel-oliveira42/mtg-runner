/**
 * Face-down on the battlefield at the table (morph, manifest, disguise,
 * cloak — all by hand): a nameless 2/2 (CR 708.2). Its controller sees the
 * face; every other seat sees a 2/2 with no name, no card id and no art.
 * Turning it face up, or moving it off the battlefield, shows it to all.
 */
import { describe, expect, it } from 'vitest';
import {
  apply,
  computeCharacteristics,
  FACE_DOWN_ORACLE,
  fixtures,
  hidesFace,
  project,
  projectEvent,
  type GameEvent,
  type GameState,
  type ObjectId,
  type StepResult,
} from '@mtg-runner/engine';
import { act, mono, start, twoPlayerConfig } from './helpers';

const { TEST_ANGEL, TEST_BEAR } = fixtures;

function table(): GameState {
  return start(twoPlayerConfig(mono(TEST_ANGEL), mono(TEST_BEAR), { play: 'table' })).state;
}

/** Seat 0 puts the first card of its hand onto the battlefield face down. */
function faceDown(s: GameState = table()) {
  const r = act(s, { type: 'manual.moveCard', seat: 0, objectId: s.zones[0]!.hand[0]!, to: 'battlefield', faceDown: true });
  return { before: s, r, s: r.state, id: r.state.battlefield.at(-1)! };
}

const events = (r: StepResult): GameEvent[] => r.steps.map((x) => x.event);
type CardMoved = Extract<GameEvent, { type: 'cardMoved' }>;
const moved = (r: StepResult) => events(r).find((e): e is CardMoved => e.type === 'cardMoved')!;

describe('face down on the battlefield at the table', () => {
  it('enters as a nameless 2/2 creature with no text, and says it landed face down', () => {
    const { r, s, id } = faceDown();
    const o = s.objects[id]!;
    expect(o.faceDown).toBe(true);
    const ch = computeCharacteristics(s, o);
    expect(ch).toMatchObject({ name: '', types: ['Creature'], subtypes: [], colors: [], keywords: [], power: 2, toughness: 2, manaValue: 0 });
    expect(moved(r)).toMatchObject({ to: 'battlefield', faceDown: true });
  });

  it('counters and modifiers apply on top of the 2/2', () => {
    let { s, id } = faceDown();
    s = act(s, { type: 'manual.adjustCounters', seat: 0, objectId: id, counter: '+1/+1', delta: 1 }).state;
    expect(computeCharacteristics(s, s.objects[id]!)).toMatchObject({ power: 3, toughness: 3 });
  });

  it('only exile, or the battlefield at the table, holds a face-down card', () => {
    const s = table();
    const card = s.zones[0]!.hand[0]!;
    expect(apply(s, { type: 'manual.moveCard', seat: 0, objectId: card, to: 'graveyard', faceDown: true }).error).toMatch(/face-down/);
    const scripted = start(twoPlayerConfig(mono(TEST_ANGEL), mono(TEST_BEAR))).state;
    const r = apply(scripted, { type: 'manual.moveCard', seat: 0, objectId: scripted.zones[0]!.hand[0]!, to: 'battlefield', faceDown: true });
    expect(r.error).toMatch(/face-down/);
  });

  it('its controller sees the face; the other seat sees a 2/2 with no name, card id or print', () => {
    const { s, id } = faceDown();
    const cardId = s.objects[id]!.cardId;

    const mine = project(s, 0).battlefield.find((o) => o.objectId === id)!;
    expect(mine).toMatchObject({ cardId, oracleId: 'test-angel', name: 'Test Angel', faceDown: true, power: 2, toughness: 2 });
    expect(hidesFace(mine)).toBe(false);

    const view = project(s, 1);
    const theirs = view.battlefield.find((o) => o.objectId === id)!;
    expect(theirs).toMatchObject({ cardId: -id, oracleId: FACE_DOWN_ORACLE, name: '', faceDown: true, power: 2, toughness: 2, types: ['Creature'] });
    expect(theirs.printId).toBeUndefined();
    expect(hidesFace(theirs)).toBe(true);
    expect(view.defs['test-angel']).toBeUndefined();
    expect(JSON.stringify(view)).not.toContain('Test Angel');
    expect(view.battlefield.some((o) => o.cardId === cardId)).toBe(false);
  });

  it('the move reaches the other seat without its card id', () => {
    const { before, r, s } = faceDown();
    const e = moved(r);
    expect(projectEvent(e, 0, before, s)).toMatchObject({ cardId: e.cardId });
    expect(projectEvent(e, 1, before, s)).toMatchObject({ cardId: null, oldObjectId: null, faceDown: true });
  });

  it('turning it face up, in place, shows it to every seat', () => {
    const { s: down, id } = faceDown();
    expect(apply(down, { type: 'manual.turnFaceUp', seat: 1, objectId: id }).error).toMatch(/another player/);
    const r = act(down, { type: 'manual.turnFaceUp', seat: 0, objectId: id });
    expect(events(r)).toContainEqual({ type: 'turnedFaceUp', seat: 0, objectId: id, cardId: down.objects[id]!.cardId, name: 'Test Angel' });
    const s = r.state;
    expect(s.objects[id]!.faceDown).toBeUndefined();
    expect(s.battlefield).toContain(id);
    expect(project(s, 1).battlefield.find((o) => o.objectId === id)).toMatchObject({ oracleId: 'test-angel', name: 'Test Angel', power: 4, toughness: 4 });
    expect(apply(s, { type: 'manual.turnFaceUp', seat: 0, objectId: id }).error).toMatch(/already face up/);
  });

  it('turning face up is a table gesture', () => {
    const scripted = start(twoPlayerConfig(mono(TEST_ANGEL), mono(TEST_BEAR))).state;
    expect(apply(scripted, { type: 'manual.turnFaceUp', seat: 0, objectId: scripted.zones[0]!.hand[0]! }).error).toMatch(/not available/);
  });

  it('leaving for a public zone, it lands face up for all', () => {
    const { s: down, id } = faceDown();
    const r = act(down, { type: 'manual.moveCard', seat: 0, objectId: id, to: 'graveyard' });
    const grave = r.state.zones[0]!.graveyard.at(-1)!;
    expect(r.state.objects[grave]!.faceDown).toBeUndefined();
    expect((projectEvent(moved(r), 1, down, r.state) as CardMoved).cardId).toBe(down.objects[id]!.cardId);
    expect(project(r.state, 1).zones[0]!.graveyard.at(-1)).toMatchObject({ name: 'Test Angel' });
  });

  it('leaving for the hand, it is revealed to all first (CR 708.9)', () => {
    const { s: down, id } = faceDown();
    const r = act(down, { type: 'manual.moveCard', seat: 0, objectId: id, to: 'hand' });
    expect(events(r)[0]).toMatchObject({ type: 'revealed', by: 0, objectIds: [id], to: 'all' });
    // the step of the reveal shows the face to the other seat, and the move keeps its card id
    const revealedState = r.steps[0]!.state;
    expect(project(revealedState, 1).battlefield.find((o) => o.objectId === id)).toMatchObject({ name: 'Test Angel' });
    expect((projectEvent(moved(r), 1, revealedState, r.state) as CardMoved).cardId).toBe(down.objects[id]!.cardId);
    // in the hand it is hidden again — the reveal ended with the move
    expect(r.state.reveals).toEqual([]);
  });

  it('the other seat still aims at it and attaches to it, but cannot copy it', () => {
    let { s, id } = faceDown();
    s = act(s, { type: 'manual.moveCard', seat: 1, objectId: s.zones[1]!.hand[0]!, to: 'battlefield' }).state;
    const bear = s.battlefield.at(-1)!;
    expect(apply(s, { type: 'manual.attach', seat: 1, objectId: bear, to: id }).error).toBeUndefined();
    expect(apply(s, { type: 'manual.addMarks', seat: 1, turn: s.turn.number, marks: [{ kind: 'point', source: bear, target: { kind: 'object', objectId: id } }] }).error).toBeUndefined();
    expect(apply(s, { type: 'manual.copyToken', seat: 1, objectId: id }).error).toMatch(/face-down/);
    expect(apply(s, { type: 'manual.copyToken', seat: 0, objectId: id }).error).toMatch(/face-down/);
  });

  it('cannot transform while face down', () => {
    const { s, id } = faceDown();
    expect(apply(s, { type: 'manual.transform', seat: 0, objectId: id }).error).toMatch(/face up first/);
  });

  it('a new controller sees the face and the old one no longer does', () => {
    const { s: down, id } = faceDown();
    const s = act(down, { type: 'manual.setController', seat: 0, objectId: id, controller: 1 }).state;
    expect(hidesFace(project(s, 1).battlefield.find((o) => o.objectId === id)!)).toBe(false);
    expect(hidesFace(project(s, 0).battlefield.find((o) => o.objectId === id)!)).toBe(true);
  });

  it('a reveal opens the face to the seats it was shown to', () => {
    const { s: down, id } = faceDown();
    const s = act(down, { type: 'manual.reveal', seat: 0, objectIds: [id], to: [1], until: null }).state;
    expect(project(s, 1).battlefield.find((o) => o.objectId === id)).toMatchObject({ name: 'Test Angel' });
  });

  it('several cards move face down in one batch', () => {
    const s = table();
    const ids: ObjectId[] = s.zones[0]!.hand.slice(0, 2);
    const r = act(s, { type: 'manual.moveCards', seat: 0, objectIds: ids, to: 'battlefield', faceDown: true });
    expect(r.state.battlefield.map((b) => r.state.objects[b]!.faceDown)).toEqual([true, true]);
  });
});
