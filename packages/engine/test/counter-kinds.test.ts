import { describe, expect, it } from 'vitest';
import { COMMON_COUNTER_KINDS, counterKindsInText, deckCounterKinds, fixtures } from '@mtg-runner/engine';

describe('counter kinds named by oracle text', () => {
  it('reads the kind before "counter(s)", in the engine spelling', () => {
    expect(counterKindsInText('Put a +1/+1 counter on target creature. It gets a −1/−1 counter.')).toEqual(['+1/+1', '-1/-1']);
    expect(counterKindsInText('This enters with three oil counters on it. Remove a glimmer counter: Draw a card.')).toEqual(['oil', 'glimmer']);
  });

  it('skips articles, numbers and "counter" as a verb', () => {
    expect(counterKindsInText('Counter target spell. Then counter it unless its controller pays {2}.')).toEqual([]);
    expect(counterKindsInText('Double the number of counters on it. Remove X counters of any kind.')).toEqual([]);
    expect(counterKindsInText('This spell can’t be countered.')).toEqual([]);
    expect(counterKindsInText("Put Vela's counters on it, then Zoe’s counters too. You get two energy counters.")).toEqual([]);
  });

  it('leaves ability counters to the ability toggles', () => {
    expect(counterKindsInText('Put a flying counter and a wish counter on it.')).toEqual(['wish']);
  });

  it('joins a deck’s faces, deduplicated and sorted', () => {
    const def = (text: string) => ({ faces: [{ ...fixtures.FOREST.faces[0]!, oracleText: text }] });
    expect(deckCounterKinds([def('Put a dream counter on it.'), def('Add an ember counter. Remove a dream counter.')])).toEqual(['dream', 'ember']);
    expect(COMMON_COUNTER_KINDS).toContain('+1/+1');
  });
});
