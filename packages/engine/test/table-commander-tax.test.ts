/**
 * Table mode: your commander leaving the command zone for the stack or the
 * battlefield adds to its tax, per commander. Going back to the command zone,
 * or anywhere else, never does.
 */
import { describe, expect, it } from 'vitest';
import { act, multiplayerConfig, start } from './helpers';
import { apply, fixtures, type CardId, type GameState, type ObjectId } from '@mtg-runner/engine';

const { FOREST, TEST_COMMANDER, TEST_COMMANDER_COLORLESS } = fixtures;

function table(play: 'table' | 'scripted' = 'table'): GameState {
  const partners = fixtures.deck([[FOREST, 40]], [TEST_COMMANDER, TEST_COMMANDER_COLORLESS]);
  const other = fixtures.deck([[FOREST, 40]], [TEST_COMMANDER]);
  return start(multiplayerConfig([partners, other], { play, format: 'commander' })).state;
}

const commandOf = (s: GameState, seat: number, name: string): ObjectId =>
  s.zones[seat]!.command.find((id) => s.cards[s.objects[id]!.cardId]!.oracleId === fixtures.ALL_FIXTURES.find((d) => d.name === name)!.oracleId)!;
const cardOf = (s: GameState, id: ObjectId): CardId => s.objects[id]!.cardId;

describe('table mode: commander tax on leaving the command zone', () => {
  it('to the stack or the battlefield counts, each commander on its own', () => {
    let s = table();
    const first = commandOf(s, 0, 'Test Commander');
    const second = commandOf(s, 0, 'Test Colorless Commander');
    const a = cardOf(s, first);
    const b = cardOf(s, second);

    const r = act(s, { type: 'manual.moveCard', seat: 0, objectId: first, to: 'stack' });
    expect(r.steps.map((st) => st.event)).toContainEqual({ type: 'commanderCastsChanged', seat: 0, cardId: a, count: 1, reason: 'leftCommandZone' });
    s = r.state;
    expect(s.players[0]!.commanderCasts).toEqual({ [a]: 1 });

    // back to the command zone costs nothing; out again to the battlefield counts again
    const onStack = s.stack[0]!.objectId!;
    s = act(s, { type: 'manual.moveCard', seat: 0, objectId: onStack, to: 'command' }).state;
    expect(s.players[0]!.commanderCasts).toEqual({ [a]: 1 });
    s = act(s, { type: 'manual.moveCard', seat: 0, objectId: commandOf(s, 0, 'Test Commander'), to: 'battlefield' }).state;
    expect(s.players[0]!.commanderCasts).toEqual({ [a]: 2 });

    s = act(s, { type: 'manual.moveCard', seat: 0, objectId: second, to: 'battlefield' }).state;
    expect(s.players[0]!.commanderCasts).toEqual({ [a]: 2, [b]: 1 });
    expect(s.players[1]!.commanderCasts).toEqual({});
  });

  it('to the hand, graveyard, exile or library does not count', () => {
    for (const to of ['hand', 'graveyard', 'exile', 'library'] as const) {
      const s = table();
      const r = act(s, { type: 'manual.moveCard', seat: 0, objectId: commandOf(s, 0, 'Test Commander'), to });
      expect(r.state.players[0]!.commanderCasts).toEqual({});
      expect(r.steps.some((st) => st.event.type === 'commanderCastsChanged')).toBe(false);
    }
  });

  it('counts through a batch move too', () => {
    const s = table();
    const ids = [commandOf(s, 0, 'Test Commander'), commandOf(s, 0, 'Test Colorless Commander')];
    const r = act(s, { type: 'manual.moveCards', seat: 0, objectIds: ids, to: 'battlefield' });
    expect(Object.values(r.state.players[0]!.commanderCasts)).toEqual([1, 1]);
  });

  it('is part of the move: the state before it is the whole undo', () => {
    const s = table();
    const move = { type: 'manual.moveCard', seat: 0, objectId: commandOf(s, 0, 'Test Commander'), to: 'battlefield' } as const;
    const r = act(s, move);
    expect(r.state.players[0]!.commanderCasts).not.toEqual({});
    // the ring keeps the state before each action — undoing the move takes the tax with it
    expect(s.players[0]!.commanderCasts).toEqual({});
    expect(apply(s, move).state).toEqual(r.state);
  });

  it("someone else's commander, moved by another seat, counts nothing", () => {
    const s = table();
    const r = apply(s, { type: 'manual.moveCard', seat: 1, objectId: commandOf(s, 0, 'Test Commander'), to: 'battlefield' });
    expect(r.error).toBeUndefined();
    expect(r.state.players[0]!.commanderCasts).toEqual({});
    expect(r.state.players[1]!.commanderCasts).toEqual({});
  });

  it('the scripted game still counts only real casts', () => {
    const s = table('scripted');
    const r = act(s, { type: 'manual.moveCard', seat: 0, objectId: commandOf(s, 0, 'Test Commander'), to: 'battlefield' });
    expect(r.state.players[0]!.commanderCasts).toEqual({});
  });
});

describe('manual.returnCommander', () => {
  it('brings your commander back from any zone, a library card you cannot see included, with no tax', () => {
    for (const to of ['graveyard', 'exile', 'hand', 'library', 'battlefield'] as const) {
      let s = table();
      const cardId = cardOf(s, commandOf(s, 0, 'Test Commander'));
      s = act(s, { type: 'manual.moveCard', seat: 0, objectId: commandOf(s, 0, 'Test Commander'), to }).state;
      const casts = s.players[0]!.commanderCasts;
      const r = act(s, { type: 'manual.returnCommander', seat: 0, cardId });
      expect(r.steps.map((st) => st.event)).toContainEqual(expect.objectContaining({ type: 'cardMoved', from: to, to: 'command', reason: 'commanderReturn' }));
      expect(r.state.zones[0]!.command.map((id) => r.state.objects[id]!.cardId)).toContain(cardId);
      expect(r.state.players[0]!.commanderCasts).toEqual(casts);
    }
  });

  it('takes it off the stack too', () => {
    let s = table();
    const cardId = cardOf(s, commandOf(s, 0, 'Test Commander'));
    s = act(s, { type: 'manual.moveCard', seat: 0, objectId: commandOf(s, 0, 'Test Commander'), to: 'stack' }).state;
    s = act(s, { type: 'manual.returnCommander', seat: 0, cardId }).state;
    expect(s.stack).toHaveLength(0);
    expect(s.zones[0]!.command).toHaveLength(2);
  });

  it("refuses someone else's commander, one already home, and the scripted game", () => {
    const s = table();
    const mine = cardOf(s, commandOf(s, 0, 'Test Commander'));
    expect(apply(s, { type: 'manual.returnCommander', seat: 1, cardId: mine }).error).toMatch(/your commanders/);
    expect(apply(s, { type: 'manual.returnCommander', seat: 0, cardId: mine }).error).toMatch(/already/);
    const scripted = table('scripted');
    const id = cardOf(scripted, commandOf(scripted, 0, 'Test Commander'));
    expect(apply(scripted, { type: 'manual.returnCommander', seat: 0, cardId: id }).error).toMatch(/not available/);
  });
});
