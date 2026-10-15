/**
 * Base fixes for the hand-played table (polimento 0.5b): player counters move
 * by delta, a token is identified by its whole spec, and borrowed permanents go
 * back to their owners when the one controlling them leaves.
 */
import { describe, expect, it } from 'vitest';
import { act, multiplayerConfig, start } from './helpers';
import { apply, fixtures, objectView, project, tokenArtId, tokenArtIdOf, tokenOracleId, type TokenSpec } from '@mtg-runner/engine';

const { FOREST, TEST_BEAR } = fixtures;

const table = () =>
  start(multiplayerConfig([0, 1, 2].map(() => fixtures.deck([[TEST_BEAR, 10], [FOREST, 30]])), { play: 'table' })).state;

const GREEN_BUG: TokenSpec = { name: 'Bug', colors: ['G'], types: ['Creature'], subtypes: ['Insect'], power: 1, toughness: 1, keywords: [] };
const BLACK_BUG: TokenSpec = { ...GREEN_BUG, colors: ['B'] };

describe('manual.adjustPlayerCounter', () => {
  it('adds to what is there, so two clicks sent from the same view both count', () => {
    let s = table();
    // both seats saw 0 poison on seat 2 and clicked +1
    const click = { type: 'manual.adjustPlayerCounter', player: 2, counter: 'poison', delta: 1 } as const;
    s = act(s, { ...click, seat: 0 }).state;
    const r = act(s, { ...click, seat: 1 });
    expect(r.state.players[2]!.counters.poison).toBe(2);
    expect(r.steps.map((st) => st.event)).toContainEqual({ type: 'playerCounterChanged', seat: 2, counter: 'poison', delta: 1, total: 2 });
  });

  it('stops at zero and drops the counter there', () => {
    let s = table();
    s = act(s, { type: 'manual.adjustPlayerCounter', seat: 0, player: 0, counter: 'mana:G', delta: 2 }).state;
    s = act(s, { type: 'manual.adjustPlayerCounter', seat: 0, player: 0, counter: 'mana:G', delta: -5 }).state;
    expect(s.players[0]!.counters['mana:G']).toBeUndefined();
    expect(act(s, { type: 'manual.adjustPlayerCounter', seat: 0, player: 0, counter: 'mana:G', delta: -1 }).steps).toEqual([]);
  });

  it('refuses a fractional delta or a missing player', () => {
    const s = table();
    expect(apply(s, { type: 'manual.adjustPlayerCounter', seat: 0, player: 0, counter: 'poison', delta: 0.5 }).error).toBeDefined();
    expect(apply(s, { type: 'manual.adjustPlayerCounter', seat: 0, player: 7, counter: 'poison', delta: 1 }).error).toBeDefined();
  });
});

describe('a token is its whole spec', () => {
  it('two tokens with the same name and P/T but different colors keep their own colors', () => {
    let s = table();
    s = act(s, { type: 'manual.createToken', seat: 0, token: GREEN_BUG }).state;
    s = act(s, { type: 'manual.createToken', seat: 0, token: BLACK_BUG }).state;
    const [green, black] = s.battlefield.slice(-2).map((id) => s.defs[s.cards[s.objects[id]!.cardId]!.oracleId]!);
    expect(green!.oracleId).not.toBe(black!.oracleId);
    expect(green!.faces[0]!.colors).toEqual(['G']);
    expect(black!.faces[0]!.colors).toEqual(['B']);
  });

  it('keywords and script are part of the identity; identical specs share one definition', () => {
    expect(tokenOracleId({ ...GREEN_BUG, keywords: ['Flying'] })).not.toBe(tokenOracleId(GREEN_BUG));
    const scripted: TokenSpec = { ...GREEN_BUG, script: { abilities: [{ kind: 'mana', cost: { tap: true }, produces: [{ amount: 1, types: ['G'] }] }] } };
    expect(tokenOracleId(scripted)).not.toBe(tokenOracleId(GREEN_BUG));
    expect(tokenOracleId({ ...GREEN_BUG, colors: ['G'] })).toBe(tokenOracleId(GREEN_BUG));
    expect(tokenOracleId({ ...GREEN_BUG, colors: ['B', 'G'] })).toBe(tokenOracleId({ ...GREEN_BUG, colors: ['G', 'B'] }));
  });

  it('every variant still finds the curated art filed under name and P/T', () => {
    expect(tokenArtId(GREEN_BUG)).toBe('token:bug-1-1');
    expect(tokenArtIdOf(tokenOracleId(GREEN_BUG))).toBe('token:bug-1-1');
    expect(tokenArtIdOf(tokenOracleId(BLACK_BUG))).toBe('token:bug-1-1');
    expect(tokenArtIdOf(tokenOracleId({ ...GREEN_BUG, copyOf: TEST_BEAR.oracleId }))).toBeNull();
    expect(tokenArtIdOf(TEST_BEAR.oracleId)).toBeNull();
  });
});

describe('borrowed control ends when the controller leaves', () => {
  it("seat 1 concedes holding seat 0's bear: the bear goes back to seat 0, seat 1's own cards leave", () => {
    let s = table();
    const bear = s.zones[0]!.hand.find((id) => objectView(s, id).name === TEST_BEAR.name)
      ?? s.zones[0]!.library.find((id) => objectView(s, id).name === TEST_BEAR.name)!;
    s = act(fixtures.showTo(s, 0, bear), { type: 'manual.moveCard', seat: 0, objectId: bear, to: 'battlefield' }).state;
    const onField = s.battlefield[s.battlefield.length - 1]!;
    s = act(s, { type: 'manual.setController', seat: 0, objectId: onField, controller: 1 }).state;
    s = act(s, { type: 'manual.createToken', seat: 1, token: GREEN_BUG }).state;
    const own = s.battlefield[s.battlefield.length - 1]!;

    const r = act(s, { type: 'concede', seat: 1 });
    expect(r.state.objects[onField]!.controller).toBe(0);
    expect(r.state.battlefield).toContain(onField);
    expect(r.state.objects[own]).toBeUndefined();
    const events = r.steps.map((st) => st.event.type);
    expect(events.indexOf('controllerChanged')).toBeGreaterThan(events.indexOf('playerLost'));
    expect(project(r.state, 2).battlefield.find((c) => c.objectId === onField)?.controller).toBe(0);
  });
});

