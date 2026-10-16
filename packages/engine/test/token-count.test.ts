/**
 * The token window (polimento 1.4b) creates N tokens in one gesture:
 * `manual.createToken` takes a `count`, so they enter together and one undo
 * takes them all back.
 */
import { describe, expect, it } from 'vitest';
import { act, multiplayerConfig, start } from './helpers';
import { apply, fixtures, tokenOracleId, type TokenSpec } from '@mtg-runner/engine';

const { FOREST, TEST_BEAR } = fixtures;

const table = () =>
  start(multiplayerConfig([0, 1, 2].map(() => fixtures.deck([[TEST_BEAR, 10], [FOREST, 30]])), { play: 'table' })).state;

const SPROUT: TokenSpec = { name: 'Sprout', colors: ['G'], types: ['Creature'], subtypes: ['Plant'], power: 0, toughness: 1, keywords: ['defender'] };

const sprouts = (s: ReturnType<typeof table>) =>
  s.battlefield.map((id) => s.objects[id]!).filter((o) => s.cards[o.cardId]!.oracleId === tokenOracleId(SPROUT));

describe('manual.createToken with count', () => {
  it('makes count tokens in one action, under the chosen controller', () => {
    const r = act(table(), { type: 'manual.createToken', seat: 0, token: SPROUT, count: 3, controller: 1 });
    const made = sprouts(r.state);
    expect(made).toHaveLength(3);
    expect(made.map((o) => o.controller)).toEqual([1, 1, 1]);
    expect(r.steps.filter((st) => st.event.type === 'cardMoved')).toHaveLength(3);
  });

  it('defaults to one token for whoever made it', () => {
    const made = sprouts(act(table(), { type: 'manual.createToken', seat: 2, token: SPROUT }).state);
    expect(made.map((o) => o.controller)).toEqual([2]);
  });

  it('refuses a count out of 1–99 or not whole, leaving the table as it was', () => {
    const s = table();
    for (const count of [0, 100, 1.5, -2]) {
      const r = apply(s, { type: 'manual.createToken', seat: 0, token: SPROUT, count });
      expect(r.error).toBeDefined();
      expect(sprouts(r.state)).toHaveLength(0);
    }
  });

  it('refuses a controller who is not at the table or has already left', () => {
    let s = table();
    expect(apply(s, { type: 'manual.createToken', seat: 0, token: SPROUT, controller: 7 }).error).toBeDefined();
    s = act(s, { type: 'concede', seat: 2 }).state;
    expect(apply(s, { type: 'manual.createToken', seat: 0, token: SPROUT, controller: 2 }).error).toBeDefined();
  });
});
