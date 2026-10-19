import { describe, expect, it } from 'vitest';
import type { ObjectView, Target } from '@mtg-runner/engine';
import { SUPPORTED_KEYWORDS } from '@mtg-runner/engine';
import { statusIcon } from '../src/ui/CardStatus';
import { CircleDot } from 'lucide-react';
import {
  STATUS_MAX,
  STATUS_MAX_COMPACT,
  cardStatusItems,
  describeModifier,
  formatPump,
  statusTitle,
  visibleStatus,
} from '../src/ui/statusItems';
import { describeEvent } from '../src/ui/format';

function view(over: Partial<ObjectView> = {}): ObjectView {
  return {
    objectId: 1,
    cardId: 1,
    oracleId: 'bear',
    name: 'Bear',
    owner: 0,
    controller: 0,
    zone: 'battlefield',
    tapped: false,
    summoningSick: false,
    damage: 0,
    counters: {},
    modifiers: [],
    types: ['Creature'],
    subtypes: ['Bear'],
    keywords: [],
    power: 2,
    toughness: 2,
    manaValue: 2,
    isToken: false,
    scripted: true,
    attacking: null,
    blocking: [],
    attachedTo: null,
    faceIndex: 0,
    ...over,
  };
}

describe('cardStatusItems', () => {
  it('lists computed keywords with Portuguese labels', () => {
    const items = cardStatusItems(view({ keywords: ['flying', 'hexproof'] }));
    expect(items.map((i) => i.key)).toEqual(['flying', 'hexproof']);
    expect(items.map((i) => i.label)).toEqual(['voar', 'resistência a magia']);
  });

  it('does not duplicate a keyword that also exists as a counter', () => {
    const items = cardStatusItems(view({ keywords: ['flying'], counters: { flying: 1, '+1/+1': 2 } }));
    expect(items.map((i) => i.kind)).toEqual(['keyword', 'plus']);
    expect(items.find((i) => i.kind === 'plus')?.text).toBe('+2/+2');
    expect(items[0]?.count).toBeUndefined();
    expect(items[0]?.label).toBe('voar');
  });

  it('renders +1/+1 and −1/−1 as distinct chips, skipping walker loyalty', () => {
    const items = cardStatusItems(
      view({
        types: ['Planeswalker'],
        power: null,
        toughness: null,
        counters: { loyalty: 4, '+1/+1': 1, '-1/-1': 2, charge: 3 },
      }),
    );
    expect(items.map((i) => i.kind)).toEqual(['plus', 'minus', 'counter']);
    expect(items.find((i) => i.kind === 'counter')?.label).toBe('charge 3');
  });

  it('has icons for all supported keyword counters, shown on or off without a quantity', () => {
    expect(SUPPORTED_KEYWORDS.size).toBe(15);
    for (const keyword of SUPPORTED_KEYWORDS) {
      expect(statusIcon(keyword)).not.toBe(CircleDot);
      const items = cardStatusItems(view({ keywords: [keyword], counters: { [keyword]: 3 } }));
      expect(items).toHaveLength(1);
      expect(items[0]?.count).toBeUndefined();
      expect(items[0]?.label).not.toContain('×');
    }
  });

  it('shows mixed P/T counters multiplied by quantity', () => {
    const items = cardStatusItems(view({ counters: { '+3/+0': 2, '-2/+1': 3 } }));
    expect(items.map((item) => item.text)).toEqual(['+6/+0', '−6/+3']);
  });

  it('sums temporary pumps and lists unique flags', () => {
    const items = cardStatusItems(
      view({
        modifiers: [
          { id: 1, source: 'effect', power: 2, toughness: 2, until: 'endOfTurn' },
          { id: 2, source: 'manual', flags: ['doesntUntap'], until: null, note: 'does not untap' },
          { id: 3, source: 'effect', power: 1, toughness: 0, flags: ['doesntUntap'], until: 'endOfTurn' },
        ],
      }),
    );
    expect(items.find((i) => i.kind === 'flag')?.key).toBe('doesntUntap');
    expect(items.filter((i) => i.kind === 'flag')).toHaveLength(1);
    expect(items.find((i) => i.kind === 'pump')?.text).toBe('+3/+2');
  });

  it('caps the strip and reports overflow', () => {
    const items = cardStatusItems(
      view({
        keywords: ['flying', 'reach', 'trample', 'hexproof', 'indestructible', 'vigilance'],
      }),
    );
    expect(items.length).toBe(6);
    expect(visibleStatus(items, STATUS_MAX)).toEqual({ shown: items.slice(0, 4), overflow: 2 });
    expect(visibleStatus(items, STATUS_MAX_COMPACT).overflow).toBe(4);
    expect(visibleStatus(items, 8).overflow).toBe(0);
  });

  it('puts status labels on the card title', () => {
    expect(statusTitle(view({ keywords: ['hexproof'] }))).toBe('Bear: resistência a magia');
    expect(statusTitle(view())).toBe('Bear');
  });
});

describe('describeModifier', () => {
  it('names pump, keywords, flags and end-of-turn', () => {
    expect(
      describeModifier({
        id: 1,
        source: 'effect',
        power: 2,
        toughness: 2,
        keywords: ['hexproof'],
        until: 'endOfTurn',
      }),
    ).toBe('+2/+2, resistência a magia até o fim do turno');
  });

  it('falls back to the note when there is nothing else', () => {
    expect(describeModifier({ id: 2, source: 'manual', until: null, note: 'efeito do lorde' })).toBe('efeito do lorde');
  });
});

describe('formatPump', () => {
  it('signs both halves', () => {
    expect(formatPump(2, 2)).toBe('+2/+2');
    expect(formatPump(-1, -1)).toBe('−1/−1');
    expect(formatPump(3, 0)).toBe('+3/+0');
  });
});

describe('describeEvent', () => {
  const nameOf = (seat: number) => `P${seat}`;
  const targetName = (t: Target) => (t.kind === 'player' ? nameOf(t.seat) : 'Bear');

  it('names the card on counter and modifier events', () => {
    expect(
      describeEvent({ type: 'countersChanged', objectId: 1, counter: '+1/+1', delta: 2, total: 2 }, nameOf, targetName),
    ).toBe('Bear: +1/+1 +2 (total 2)');
    expect(
      describeEvent(
        {
          type: 'modifierAdded',
          objectId: 1,
          modifier: { id: 1, source: 'effect', power: 2, toughness: 2, until: 'endOfTurn' },
        },
        nameOf,
        targetName,
      ),
    ).toBe('Bear ganha +2/+2 até o fim do turno');
    expect(describeEvent({ type: 'modifierRemoved', objectId: 1, modifierId: 1 }, nameOf, targetName)).toBe(
      'Bear perde um efeito',
    );
  });
});

