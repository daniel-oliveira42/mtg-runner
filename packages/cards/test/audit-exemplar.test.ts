import { describe, expect, it } from 'vitest';
import { act, decide } from '../../engine/test/helpers';
import { activate, game } from './auditGame';
import { nextTurn, onField, put, resolveAll } from './deckGame';

describe('Exemplar of Light', () => {
  it('draws for counters put on entry by Giada, once for the batch', () => {
    let s = game(['Exemplar of Light', 'Giada, Font of Hope', 'Segovian Angel']);
    s = put(put(put(s, 0, 'Giada, Font of Hope', 'battlefield'), 0, 'Segovian Angel', 'battlefield'), 0, 'Exemplar of Light', 'battlefield');
    const id = onField(s, 'Exemplar of Light')[0]!;
    expect(s.objects[id]!.counters['+1/+1']).toBe(2);
    expect(s.stack.filter(a => a.name === 'Exemplar of Light')).toHaveLength(1);
    const hand = s.zones[0]!.hand.length;
    s = resolveAll(s);
    expect(s.zones[0]!.hand).toHaveLength(hand + 1);
  });

  it('puts one counter per life-gain event, draws once per turn and resets next turn', () => {
    let s = game(['Exemplar of Light', 'Zuran Orb', 'Forest']);
    s = put(put(s, 0, 'Exemplar of Light', 'battlefield'), 0, 'Zuran Orb', 'battlefield');
    const id = onField(s, 'Exemplar of Light')[0]!;
    const orb = onField(s, 'Zuran Orb')[0]!;
    for (let i = 0; i < 3; i++) {
      if (i === 2) s = nextTurn(s);
      s = put(s, 0, 'Forest', 'battlefield');
      const hand = s.zones[0]!.hand.length;
      s = activate(s, orb, 0);
      s = resolveAll(s);
      expect(s.objects[id]!.counters['+1/+1']).toBe(i + 1);
      expect(s.zones[0]!.hand).toHaveLength(hand + (i === 1 ? 0 : 1));
    }
  });

  it('does not draw when removed before its life-gain counter trigger resolves', () => {
    let s = game(['Exemplar of Light', 'Zuran Orb', 'Forest']);
    s = put(put(put(s, 0, 'Exemplar of Light', 'battlefield'), 0, 'Zuran Orb', 'battlefield'), 0, 'Forest', 'battlefield');
    const id = onField(s, 'Exemplar of Light')[0]!;
    s = activate(s, onField(s, 'Zuran Orb')[0]!, 0);
    s = decide(decide(s, { kind: 'pass' }).state, { kind: 'pass' }).state;
    expect(s.pending?.kind).toBe('priority');
    expect(s.stack.filter(a => a.name === 'Exemplar of Light')).toHaveLength(1);
    s = act(s, { type: 'manual.moveCard', seat: 0, objectId: id, to: 'graveyard' }).state;
    const hand = s.zones[0]!.hand.length;
    s = resolveAll(s);
    expect(s.zones[0]!.hand).toHaveLength(hand);
  });
});
