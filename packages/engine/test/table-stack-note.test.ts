/**
 * Table mode: a note on the stack (`manual.stackNote`) — a free-text item for
 * an ability, a trigger or a copy of a spell, with an optional source card.
 * It reorders and leaves like any item; nothing ever resolves it.
 */
import { describe, expect, it } from 'vitest';
import { act, multiplayerConfig, start, twoPlayerConfig } from './helpers';
import { apply, fixtures, objectView, project, type DeckList, type GameState, type Seat } from '@mtg-runner/engine';

const { FOREST, TEST_BEAR } = fixtures;

const deck = (): DeckList => fixtures.deck([[FOREST, 20], [TEST_BEAR, 20]]);
const table = () => start(multiplayerConfig([deck(), deck(), deck()], { play: 'table' })).state;

function bearInHand(state: GameState, seat: Seat): number {
  const id = state.zones[seat]!.hand.find((o) => objectView(state, o).name === 'Test Bear');
  if (id === undefined) throw new Error(`no bear in hand for seat ${seat}`);
  return id;
}

function bearOnField(state: GameState, seat: Seat, faceDown = false): { state: GameState; id: number } {
  const s = act(state, { type: 'manual.moveCard', seat, objectId: bearInHand(state, seat), to: 'battlefield', faceDown }).state;
  return { state: s, id: s.battlefield.at(-1)! };
}

const top = (s: GameState) => [...s.stack].reverse().map((i) => i.stackId);

describe('manual.stackNote', () => {
  it('puts a text item on top; it reorders, leaves by its controller, and nothing resolves', () => {
    const s0 = table();
    let s = act(s0, { type: 'manual.moveCard', seat: 0, objectId: bearInHand(s0, 0), to: 'stack' }).state;
    const spell = s.stack[0]!.stackId;
    const r = act(s, { type: 'manual.stackNote', seat: 1, text: '  Copy of the bear spell  ' });
    s = r.state;
    const note = s.stack.at(-1)!;
    expect(note).toMatchObject({ kind: 'note', controller: 1, name: 'Copy of the bear spell', objectId: null, cardId: null, effect: null });
    expect(r.steps.map((st) => st.event)).toEqual([
      { type: 'stackNoteAdded', seat: 1, stackId: note.stackId, text: 'Copy of the bear spell', sourceObjectId: null },
    ]);
    expect(top(s)).toEqual([note.stackId, spell]);

    s = act(s, { type: 'manual.reorderStack', seat: 0, stackId: note.stackId, position: 1 }).state;
    expect(top(s)).toEqual([spell, note.stackId]);

    // the phase moves and the turn passes: the stack stays as it is
    s = act(s, { type: 'manual.setStep', seat: 0, step: 'end' }).state;
    s = act(s, { type: 'manual.passTurn', seat: 0 }).state;
    expect(top(s)).toEqual([spell, note.stackId]);

    expect(apply(s, { type: 'manual.counter', seat: 0, stackId: note.stackId }).error).toMatch(/another player/);
    const zonesBefore = JSON.stringify(s.zones);
    const out = act(s, { type: 'manual.counter', seat: 1, stackId: note.stackId });
    expect(out.steps.map((st) => st.event)).toEqual([{ type: 'stackNoteRemoved', seat: 1, stackId: note.stackId, text: 'Copy of the bear spell' }]);
    expect(top(out.state)).toEqual([spell]);
    expect(JSON.stringify(out.state.zones)).toBe(zonesBefore);
  });

  it('points at a source card, which may move on without taking the note along', () => {
    const s0 = table();
    let s = act(s0, { type: 'manual.moveCard', seat: 1, objectId: bearInHand(s0, 1), to: 'stack' }).state;
    const spellObject = s.stack[0]!.objectId!;
    // seat 0 copies seat 1's spell
    s = act(s, { type: 'manual.stackNote', seat: 0, text: 'Copy', sourceObjectId: spellObject }).state;
    const note = s.stack.at(-1)!;
    expect(note.objectId).toBe(spellObject);
    const view = project(s, 2);
    expect(view.stack.at(-1)).toMatchObject({ kind: 'note', spell: null, cardId: null });

    s = act(s, { type: 'manual.moveCard', seat: 1, objectId: spellObject, to: 'graveyard' }).state;
    expect(s.stack.map((i) => i.stackId)).toEqual([note.stackId]);
  });

  it('a face-down source names nothing to the other seats', () => {
    const f = bearOnField(table(), 0, true);
    const s = act(f.state, { type: 'manual.stackNote', seat: 0, text: 'Turned up: draw a card', sourceObjectId: f.id }).state;
    const item = project(s, 1).stack.at(-1)!;
    expect(item).toMatchObject({ kind: 'note', objectId: f.id, cardId: null, spell: null });
    expect(JSON.stringify(item)).not.toContain('Test Bear');
    expect(JSON.stringify(item)).not.toContain(String(s.objects[f.id]!.cardId));
  });

  it('refuses no text, too much text, a card you cannot see, a missing card and the scripted game', () => {
    const s = table();
    expect(apply(s, { type: 'manual.stackNote', seat: 0, text: '   ' }).error).toMatch(/needs some text/);
    expect(apply(s, { type: 'manual.stackNote', seat: 0, text: 'x'.repeat(201) }).error).toMatch(/at most 200/);
    expect(apply(s, { type: 'manual.stackNote', seat: 0, text: 'x'.repeat(200) }).error).toBeUndefined();
    expect(apply(s, { type: 'manual.stackNote', seat: 0, text: 'Trigger', sourceObjectId: bearInHand(s, 1) }).error).toMatch(/cannot see/);
    expect(apply(s, { type: 'manual.stackNote', seat: 0, text: 'Trigger', sourceObjectId: 99999 }).error).toMatch(/no such object/);
    // another seat's permanent is a fine source: it is only pointed at
    const f = bearOnField(s, 1);
    expect(apply(f.state, { type: 'manual.stackNote', seat: 0, text: 'Trigger', sourceObjectId: f.id }).error).toBeUndefined();

    const scripted = start(twoPlayerConfig(fixtures.RED_AGGRO, fixtures.GREEN_STOMPY)).state;
    expect(apply(scripted, { type: 'manual.stackNote', seat: 0, text: 'Trigger' }).error).toMatch(/not available in scripted/);
  });
});
