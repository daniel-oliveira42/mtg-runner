import { describe, expect, it } from 'vitest';
import { act, multiplayerConfig, start } from './helpers';
import { apply, fixtures, formatPtCounter, normalizeCounterName, objectView, parsePtCounter, PT_CORRECTION, type CardDefinition } from '@mtg-runner/engine';

const table = () => start(multiplayerConfig([0, 1].map(() => fixtures.deck([[fixtures.TEST_BEAR, 10], [fixtures.FOREST, 30]])), { play: 'table' })).state;

describe('manual direct values', () => {
  it('sets life and table mana, rejecting fractional values', () => {
    let s = table();
    s = act(s, { type: 'manual.setLife', seat: 0, player: 1, life: -3 }).state;
    expect(s.players[1]!.life).toBe(-3);
    s = act(s, { type: 'manual.setMana', seat: 0, player: 1, pip: 'G', count: 8 }).state;
    expect(s.players[1]!.counters['mana:G']).toBe(8);
    expect(apply(s, { type: 'manual.setLife', seat: 0, player: 1, life: 1.5 }).error).toBeTruthy();
    expect(apply(s, { type: 'manual.setMana', seat: 0, player: 1, pip: 'G', count: -1 }).error).toBeTruthy();
  });

  it('applies simultaneous life deltas to the host total', () => {
    let s = table();
    const before = s.players[1]!.life;
    s = act(s, { type: 'manual.adjustLife', seat: 0, player: 1, delta: -3 }).state;
    s = act(s, { type: 'manual.adjustLife', seat: 1, player: 1, delta: 2 }).state;
    expect(s.players[1]!.life).toBe(before - 1);
  });

  it('accepts custom and keyword counters on visible objects outside the battlefield', () => {
    let s = table();
    const id = s.zones[0]!.hand[0]!;
    s = act(s, { type: 'manual.setCounters', seat: 0, objectId: id, counter: 'Earthbend', count: 7 }).state;
    expect(s.objects[id]!.counters.Earthbend).toBe(7);
    s = act(s, { type: 'manual.createToken', seat: 0, token: { name: 'Bear', colors: ['G'], types: ['Creature'], subtypes: ['Bear'], power: 2, toughness: 2, keywords: [] } }).state;
    const bear = s.battlefield.at(-1)!;
    s = act(s, { type: 'manual.setCounters', seat: 0, objectId: bear, counter: '+1/+1', count: 2 }).state;
    s = act(s, { type: 'manual.setCounters', seat: 0, objectId: bear, counter: '-1/-1', count: 1 }).state;
    s = act(s, { type: 'manual.setCounters', seat: 0, objectId: bear, counter: 'lifelink', count: 1 }).state;
    s = act(s, { type: 'manual.setCounters', seat: 0, objectId: bear, counter: 'vigilance', count: 1 }).state;
    expect(objectView(s, bear).keywords).toContain('lifelink');
    expect(objectView(s, bear).keywords).toContain('vigilance');
    expect(objectView(s, bear).power).toBe(3);
    expect(apply(s, { type: 'manual.setCounters', seat: 0, objectId: bear, counter: 'time', count: -1 }).error).toBeTruthy();
  });

  it('corrects P/T against live state without overwriting another dimension or counters', () => {
    let s = table();
    s = act(s, { type: 'manual.createToken', seat: 0, token: { name: 'Bear', colors: ['G'], types: ['Creature'], subtypes: ['Bear'], power: 2, toughness: 2, keywords: [] } }).state;
    const bear = s.battlefield.at(-1)!;
    s = act(s, { type: 'manual.setCounters', seat: 0, objectId: bear, counter: '+1/+1', count: 2 }).state;
    s = act(s, { type: 'manual.setPowerToughness', seat: 0, objectId: bear, power: 9 }).state;
    s = act(s, { type: 'manual.setPowerToughness', seat: 0, objectId: bear, toughness: 1 }).state;
    expect([objectView(s, bear).power, objectView(s, bear).toughness]).toEqual([9, 1]);
    expect(s.objects[bear]!.counters['+1/+1']).toBe(2);
    expect(apply(s, { type: 'manual.setPowerToughness', seat: 0, objectId: bear, power: 1.5 }).error).toBeTruthy();
  });

  it('keeps one standing P/T correction per permanent, gone when typed back to the printed value', () => {
    let s = table();
    s = act(s, { type: 'manual.createToken', seat: 0, token: { name: 'Bear', colors: ['G'], types: ['Creature'], subtypes: ['Bear'], power: 2, toughness: 2, keywords: [] } }).state;
    const bear = s.battlefield.at(-1)!;
    s = act(s, { type: 'manual.setPowerToughness', seat: 0, objectId: bear, power: 5 }).state;
    const replaced = act(s, { type: 'manual.setPowerToughness', seat: 0, objectId: bear, toughness: 7 });
    expect(replaced.steps.find((step) => step.event.type === 'modifierRemoved')?.event).toMatchObject({ note: PT_CORRECTION });
    s = replaced.state;
    s = act(s, { type: 'manual.setPowerToughness', seat: 0, objectId: bear, power: 4 }).state;
    expect(s.objects[bear]!.modifiers).toHaveLength(1);
    expect(s.objects[bear]!.modifiers[0]).toMatchObject({ power: 2, toughness: 5, until: null });
    s = act(s, { type: 'manual.setPowerToughness', seat: 0, objectId: bear, power: 2, toughness: 2 }).state;
    expect(s.objects[bear]!.modifiers).toHaveLength(0);
    expect([objectView(s, bear).power, objectView(s, bear).toughness]).toEqual([2, 2]);
  });

  it('sets P/T on any permanent: a land shows it once corrected and loses it when typed back', () => {
    let s = table();
    const forest = s.zones[0]!.hand.find((id) => s.cards[s.objects[id]!.cardId]!.oracleId === fixtures.FOREST.oracleId)!;
    s = act(s, { type: 'manual.moveCard', seat: 0, objectId: forest, to: 'battlefield' }).state;
    const land = s.battlefield.at(-1)!;
    expect(objectView(s, land).power).toBeNull();
    s = act(s, { type: 'manual.setPowerToughness', seat: 0, objectId: land, power: 3, toughness: 3 }).state;
    expect([objectView(s, land).power, objectView(s, land).toughness]).toEqual([3, 3]);
    expect(objectView(s, land).types).not.toContain('Creature');
    s = act(s, { type: 'manual.setPowerToughness', seat: 0, objectId: land, toughness: 0 }).state;
    expect(s.objects[land]!.zone).toBe('battlefield');
    s = act(s, { type: 'manual.setPowerToughness', seat: 0, objectId: land, power: 0 }).state;
    expect(objectView(s, land).power).toBeNull();
    expect(s.objects[land]!.modifiers).toHaveLength(0);
  });

  it('normalizes and multiplies independent signed P/T counter components', () => {
    expect(parsePtCounter('−2 / +1')).toEqual({ power: -2, toughness: 1 });
    expect(normalizeCounterName('3/0')).toBe('+3/+0');
    expect(formatPtCounter(0, -4)).toBe('+0/-4');
    expect(parsePtCounter('0/0')).toBeNull();
    let s = table();
    s = act(s, { type: 'manual.createToken', seat: 0, token: { name: 'Bear', colors: ['G'], types: ['Creature'], subtypes: [], power: 3, toughness: 4, keywords: [] } }).state;
    const bear = s.battlefield.at(-1)!;
    for (const [counter, count] of [['+3/0', 2], ['0/-1', 1], ['-2/+1', 2], ['+1/+1', 1]] as const) {
      s = act(s, { type: 'manual.adjustCounters', seat: 0, objectId: bear, counter, delta: count }).state;
    }
    expect(s.objects[bear]!.counters['+3/+0']).toBe(2);
    expect([objectView(s, bear).power, objectView(s, bear).toughness]).toEqual([6, 6]);
    s = act(s, { type: 'manual.setCounters', seat: 0, objectId: bear, counter: '+3/+0', count: 1 }).state;
    expect([objectView(s, bear).power, objectView(s, bear).toughness]).toEqual([3, 6]);
    s = act(s, { type: 'manual.setPowerToughness', seat: 0, objectId: bear, power: 10 }).state;
    expect(objectView(s, bear).power).toBe(10);
    s = act(s, { type: 'manual.adjustCounters', seat: 0, objectId: bear, counter: '+3/+0', delta: 1 }).state;
    expect(objectView(s, bear).power).toBe(13);
  });

  it('keeps P/T counters on a noncreature permanent, shown but never a creature, through a transform', () => {
    const base = fixtures.TEST_SOLDIER_DFC;
    const dfc: CardDefinition = { ...base, oracleId: 'test-counter-dfc', name: 'Counter relic // Counter creature', faces: [
      { ...base.faces[0]!, name: 'Counter relic', types: ['Artifact'], subtypes: [], power: undefined, toughness: undefined, script: undefined },
      { ...base.faces[1]!, name: 'Counter creature', types: ['Creature'], power: 2, toughness: 3, script: undefined },
    ] };
    let s = start(multiplayerConfig([
      fixtures.deck([[dfc, 10], [fixtures.FOREST, 30]]),
      fixtures.deck([[fixtures.TEST_BEAR, 10], [fixtures.FOREST, 30]]),
    ], { play: 'table', defs: [...fixtures.ALL_FIXTURES, dfc] })).state;
    const id = s.zones[0]!.hand.find((objectId) => s.cards[s.objects[objectId]!.cardId]!.oracleId === dfc.oracleId)!;
    expect(id).toBeDefined();
    s = act(s, { type: 'manual.moveCard', seat: 0, objectId: id, to: 'battlefield' }).state;
    const relic = s.battlefield.find((objectId) => s.cards[s.objects[objectId]!.cardId]!.oracleId === dfc.oracleId)!;
    s = act(s, { type: 'manual.setCounters', seat: 0, objectId: relic, counter: '+3/+0', count: 2 }).state;
    // annotated at the table: P/T shows (base 0) but it is still no creature, so toughness 0 kills nothing
    expect([objectView(s, relic).power, objectView(s, relic).toughness]).toEqual([6, 0]);
    expect(objectView(s, relic).types).not.toContain('Creature');
    expect(s.objects[relic]!.zone).toBe('battlefield');
    s = act(s, { type: 'manual.transform', seat: 0, objectId: relic }).state;
    expect([objectView(s, relic).power, objectView(s, relic).toughness]).toEqual([8, 3]);
  });
});
