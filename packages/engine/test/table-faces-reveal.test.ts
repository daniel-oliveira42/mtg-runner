/**
 * Three hand-played gestures around faces and hidden cards: a double-faced
 * card put onto the battlefield with its other face up (CR 711.8, MDFC
 * 712.12), a face-down exile that whoever exiled it may look at, and a card
 * revealed to one player rather than the table.
 */
import { describe, expect, it } from 'vitest';
import {
  apply,
  computeCharacteristics,
  fixtures,
  project,
  projectEvent,
  seesObject,
  type GameEvent,
  type GameState,
  type StepResult,
} from '@mtg-runner/engine';
import { act, mono, multiplayerConfig, start, twoPlayerConfig } from './helpers';

const { TEST_BEAR, TEST_LARVA_DFC } = fixtures;
const BACK = TEST_LARVA_DFC.faces[1]!.name;

type CardMoved = Extract<GameEvent, { type: 'cardMoved' }>;
const moved = (r: StepResult) => r.steps.map((x) => x.event).find((e): e is CardMoved => e.type === 'cardMoved')!;

/** Three seats at the table, every hand full of bears. */
function three(): GameState {
  return start(multiplayerConfig([mono(TEST_BEAR), mono(TEST_BEAR), mono(TEST_BEAR)], { play: 'table' })).state;
}

describe('a double-faced card onto the battlefield with its other face', () => {
  const larvae = () => start(twoPlayerConfig(mono(TEST_LARVA_DFC), mono(TEST_BEAR), { play: 'table' })).state;

  it('enters with the back face up, and everyone sees that face', () => {
    const s0 = larvae();
    const r = act(s0, { type: 'manual.moveCard', seat: 0, objectId: s0.zones[0]!.hand[0]!, to: 'battlefield', faceIndex: 1 });
    const id = moved(r).newObjectId;
    const o = r.state.objects[id]!;
    expect(o.faceIndex).toBe(1);
    expect(computeCharacteristics(r.state, o).name).toBe(BACK);
    expect(project(r.state, 1).battlefield.find((v) => v.objectId === id)).toMatchObject({ name: BACK, faceIndex: 1 });
  });

  it('moving many cards carries the face too', () => {
    const s0 = larvae();
    const ids = s0.zones[0]!.hand.slice(0, 2);
    const s = act(s0, { type: 'manual.moveCards', seat: 0, objectIds: ids, to: 'battlefield', faceIndex: 1 }).state;
    expect(s.battlefield.map((id) => s.objects[id]!.faceIndex)).toEqual([1, 1]);
  });

  it('refuses a single-faced card, a zone other than the battlefield, a face-down card and a face it lacks', () => {
    const bears = three();
    expect(apply(bears, { type: 'manual.moveCard', seat: 0, objectId: bears.zones[0]!.hand[0]!, to: 'battlefield', faceIndex: 1 }).error).toMatch(/double-faced/);
    const s = larvae();
    const card = s.zones[0]!.hand[0]!;
    expect(apply(s, { type: 'manual.moveCard', seat: 0, objectId: card, to: 'graveyard', faceIndex: 1 }).error).toMatch(/other face/);
    expect(apply(s, { type: 'manual.moveCard', seat: 0, objectId: card, to: 'battlefield', faceIndex: 1, faceDown: true }).error).toMatch(/face-down/);
    expect(apply(s, { type: 'manual.moveCard', seat: 0, objectId: card, to: 'battlefield', faceIndex: 2 }).error).toMatch(/double-faced/);
  });
});

describe('exiled face down by another player', () => {
  /** Seat 0 exiles a card of its hand face down "for" seat 1 — an effect seat 1 controls. */
  function exiled(exiledBy?: number) {
    const s0 = three();
    const r = act(s0, { type: 'manual.moveCard', seat: 0, objectId: s0.zones[0]!.hand[0]!, to: 'exile', faceDown: true, ...(exiledBy !== undefined ? { exiledBy } : {}) });
    return { before: s0, r, s: r.state, id: moved(r).newObjectId };
  }

  it('the exiler and the owner see it; nobody else does', () => {
    const { s, id } = exiled(1);
    expect(s.objects[id]!.exiledBy).toBe(1);
    expect(seesObject(s, id, 0)).toBe(true);
    expect(seesObject(s, id, 1)).toBe(true);
    expect(seesObject(s, id, 2)).toBe(false);
    expect(project(s, 1).zones[0]!.exile[0]).toMatchObject({ objectId: id, name: 'Test Bear', faceDown: true, exiledBy: 1 });
    expect(project(s, 2).zones[0]!.exile[0]).toEqual({ hidden: true, objectId: id });
    expect(JSON.stringify(project(s, 2))).not.toContain(`"cardId":${s.objects[id]!.cardId},`);
  });

  it('the move names the card to the exiler, not to the others', () => {
    const { before, r, s } = exiled(1);
    const e = moved(r);
    expect(projectEvent(e, 1, before, s)).toMatchObject({ cardId: e.cardId });
    expect(projectEvent(e, 2, before, s)).toMatchObject({ cardId: null, oldObjectId: null });
  });

  it('the exiler looks but does not handle it — the owner still does', () => {
    const { s, id } = exiled(1);
    expect(apply(s, { type: 'manual.moveCard', seat: 1, objectId: id, to: 'graveyard' }).error).toMatch(/another player/);
    act(s, { type: 'manual.moveCard', seat: 0, objectId: id, to: 'graveyard' });
  });

  it('exiling your own card leaves no exiler behind, and a new zone forgets it', () => {
    expect(exiled().s.objects[exiled().id]!.exiledBy).toBeUndefined();
    const { s, id } = exiled(1);
    const back = act(s, { type: 'manual.moveCard', seat: 0, objectId: id, to: 'hand' });
    const again = act(back.state, { type: 'manual.moveCard', seat: 0, objectId: moved(back).newObjectId, to: 'exile', faceDown: true });
    expect(again.state.objects[moved(again).newObjectId]!.exiledBy).toBeUndefined();
  });

  it('only a face-down exile has an exiler, and only a seat at the table', () => {
    const s = three();
    const card = s.zones[0]!.hand[0]!;
    expect(apply(s, { type: 'manual.moveCard', seat: 0, objectId: card, to: 'exile', exiledBy: 1 }).error).toMatch(/face-down exile/);
    expect(apply(s, { type: 'manual.moveCard', seat: 0, objectId: card, to: 'exile', faceDown: true, exiledBy: 7 }).error).toMatch(/no such player/);
  });
});

describe('revealed to one player', () => {
  it('a hand card shown to one seat stays hidden from the other, until it changes zone', () => {
    const s0 = three();
    const card = s0.zones[0]!.hand[0]!;
    const s = act(s0, { type: 'manual.reveal', seat: 0, objectIds: [card], to: [2], until: 'endOfTurn' }).state;
    expect(seesObject(s, card, 2)).toBe(true);
    expect(seesObject(s, card, 1)).toBe(false);
    const r = act(s, { type: 'manual.moveCard', seat: 0, objectId: card, to: 'library', position: 'top' });
    expect(r.state.reveals).toEqual([]);
  });

  it('a face-down permanent shown to one seat: that seat sees the face, the other the 2/2', () => {
    const s0 = three();
    const placed = act(s0, { type: 'manual.moveCard', seat: 0, objectId: s0.zones[0]!.hand[0]!, to: 'battlefield', faceDown: true });
    const id = moved(placed).newObjectId;
    const s = act(placed.state, { type: 'manual.reveal', seat: 0, objectIds: [id], to: [1], until: 'endOfTurn' }).state;
    expect(project(s, 1).battlefield.find((v) => v.objectId === id)).toMatchObject({ name: 'Test Bear' });
    expect(project(s, 2).battlefield.find((v) => v.objectId === id)).toMatchObject({ name: '' });
  });
});
