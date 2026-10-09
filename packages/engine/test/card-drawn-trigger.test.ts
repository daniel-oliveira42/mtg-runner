import { expect, it } from 'vitest';
import { fixtures, type CardDefinition, type GameState, type Trigger } from '@mtg-runner/engine';
import { act, atStep, decide, passUntil, place, start, twoPlayerConfig } from './helpers';

const watcher = (name: string, trigger: Trigger): CardDefinition => ({
  ...fixtures.TEST_BEAR, oracleId: `test-${name.toLowerCase().replace(/ /g, '-')}`, name,
  faces: [{ ...fixtures.TEST_BEAR.faces[0]!, name, oracleText: '', script: { abilities: [
    { kind: 'triggered', trigger, effect: { op: 'gainLife', player: 'controller', amount: 1 } },
  ] } }],
});
const second = watcher('Test Second Scribe', { on: 'cardDrawn', whose: 'you', nth: 2 });
const rival = watcher('Test Rival Scribe', { on: 'cardDrawn', whose: 'opponents', nth: 2 });
const library: CardDefinition = {
  ...fixtures.TEST_BEAR, oracleId: 'test-library-lever', name: 'Test Library Lever',
  faces: [{ ...fixtures.TEST_BEAR.faces[0]!, name: 'Test Library Lever', types: ['Land'], subtypes: [], oracleText: '', script: { abilities: [
    { kind: 'activated', cost: { tap: true }, effect: { op: 'draw', player: 'controller', count: 3 } },
  ] } }],
};
const defs = [second, rival, library, fixtures.FOREST];
const deck = fixtures.deck([[second, 3], [rival, 3], [library, 3], [fixtures.FOREST, 30]]);
const setup = () => passUntil(start(twoPlayerConfig(deck, deck, { defs })).state, atStep(0, 'main1'));
const settle = (s: GameState) => passUntil(s, (x) => x.pending?.kind !== 'priority' || (x.stack.length === 0 && x.triggerBatches.length === 0));
const drawOne = (s: GameState, seat: number) => settle(act(s, { type: 'manual.draw', seat, player: seat, count: 1 }).state);

it('fires on exactly the nth card a player draws this turn, once inside a multi-card draw, and counts again next turn', () => {
  let s = place(place(setup(), 0, second.name), 0, library.name);
  const drawn = s.players[0]!.cardsDrawnThisTurn ?? 0;
  const life = s.players[0]!.life;
  const lever = s.battlefield.find((id) => s.objects[id]!.controller === 0 && s.cards[s.objects[id]!.cardId]!.oracleId === library.oracleId)!;
  s = settle(decide(s, { kind: 'activate', objectId: lever, abilityIndex: 0 }).state);
  expect(s.players[0]!.cardsDrawnThisTurn).toBe(drawn + 3);
  expect(s.players[0]!.life).toBe(life + 1);
  s = drawOne(s, 0);
  expect(s.players[0]!.life).toBe(life + 1);
  const turn = s.turn.number;
  s = passUntil(s, (x) => atStep(0, 'main1')(x) && x.turn.number > turn, 400);
  expect(s.players[0]!.cardsDrawnThisTurn).toBe(1);
  s = drawOne(JSON.parse(JSON.stringify(s)) as GameState, 0);
  expect(s.players[0]!.life).toBe(life + 2);
});

it("whose: 'opponents' sees another player's second card, not yours", () => {
  let s = place(setup(), 0, rival.name);
  const life = s.players[0]!.life;
  s = drawOne(drawOne(drawOne(s, 0), 0), 0);
  expect(s.players[0]!.life).toBe(life);
  s = drawOne(drawOne(s, 1), 1);
  expect(s.players[0]!.life).toBe(life + 1);
});
