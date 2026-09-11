/**
 * The declare-attackers pick at a table of four: which player each attacker
 * goes at (ADR-023). Same treatment as blockAssign — the gesture is pure, so
 * the prompt and the tests read it identically.
 */
import { describe, expect, it } from 'vitest';
import type { ObjectId, Seat } from '@mtg-runner/engine';
import { attackPairs, defenderFor, possibleDefenders, toggleAttacker } from '../src/ui/attackAssign';

const bear = { objectId: 10, defenders: [1, 2, 3] };
const loyal = { objectId: 11, defenders: [2] }; // can only attack seat 2
const candidates = [bear, loyal];

const picked = (...pairs: [ObjectId, Seat][]) => new Map<ObjectId, Seat>(pairs);

describe('possibleDefenders', () => {
  it('unions the seats the engine offered, keeping its order', () => {
    expect(possibleDefenders(candidates)).toEqual([1, 2, 3]);
    expect(possibleDefenders([{ objectId: 1, defenders: [3, 1] }, loyal])).toEqual([3, 1, 2]);
  });

  it('is empty when nothing may attack', () => {
    expect(possibleDefenders([])).toEqual([]);
  });
});

describe('defenderFor', () => {
  it('uses the focused player when that creature may attack it', () => {
    expect(defenderFor(bear, 3)).toBe(3);
  });

  it('falls back to a player the creature actually may attack', () => {
    expect(defenderFor(loyal, 3)).toBe(2);
  });

  it('falls back to the first offered player when nothing is focused', () => {
    expect(defenderFor(bear, null)).toBe(1);
  });

  it('is null when the creature has no legal defender', () => {
    expect(defenderFor({ objectId: 12, defenders: [] }, 1)).toBeNull();
  });
});

describe('toggleAttacker', () => {
  it('picks a creature at the focused player', () => {
    expect([...toggleAttacker(picked(), candidates, 10, 2)]).toEqual([[10, 2]]);
  });

  it('unpicks a creature already in, whoever it was attacking', () => {
    expect([...toggleAttacker(picked([10, 3]), candidates, 10, 1)]).toEqual([]);
  });

  it('lets one declaration split between two players', () => {
    let m = toggleAttacker(picked(), candidates, 10, 3);
    m = toggleAttacker(m, candidates, 11, 3); // loyal cannot reach seat 3
    expect([...m]).toEqual([
      [10, 3],
      [11, 2],
    ]);
  });

  it('leaves the picks already made alone when the focus changes', () => {
    const m = toggleAttacker(picked([10, 1]), candidates, 11, 2);
    expect(m.get(10)).toBe(1); // retargeting is unpick + pick, like the blockers prompt
  });

  it('ignores a creature the engine never offered', () => {
    expect([...toggleAttacker(picked(), candidates, 999, 1)]).toEqual([]);
  });
});

describe('attackPairs', () => {
  it('sends exactly the pairs picked, in pick order', () => {
    expect(attackPairs(picked([10, 3], [11, 2]))).toEqual([
      { objectId: 10, defender: 3 },
      { objectId: 11, defender: 2 },
    ]);
  });

  it('sends nothing for "não atacar"', () => {
    expect(attackPairs(picked())).toEqual([]);
  });
});
