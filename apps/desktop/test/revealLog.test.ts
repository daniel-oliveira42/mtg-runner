import { afterEach, describe, expect, it } from 'vitest';
import { DEFAULT_SETTINGS, updateSettings } from '../src/game/settings';
import type { Fact, FactReveal, FactTurn, NarrativeSnapshot } from '../src/game/narrative';
import { filterMoments, revealCardCount, revealMoments, revealSeats, revealZoneLabel } from '../src/ui/revealLog';

afterEach(() => updateSettings(DEFAULT_SETTINGS));

const card = (name: string, zone: 'hand' | 'library' | 'exile' = 'hand') => ({ name, oracleId: name, faceIndex: 0, zone });

function reveal(partial: Partial<FactReveal> & Pick<FactReveal, 'by'>): FactReveal {
  return { cards: [], hidden: 0, to: 'all', until: 'endOfTurn', wholeHand: false, ...partial };
}

function fact(id: number, text: string, r?: FactReveal, extra: Partial<Fact> = {}): Fact {
  return { id, seq: id, epoch: 1, turn: 1, seat: r?.by ?? 0, kind: r ? 'revealed' : 'lifeChanged', text, ...(r ? { reveal: r } : {}), ...extra };
}

function turn(id: number, number: number, facts: Fact[]): FactTurn {
  return { id, number, active: 0, name: 'Ana', complete: true, facts };
}

function snap(turns: FactTurn[]): NarrativeSnapshot {
  return { turns, raw: [], defs: {} };
}

const plains = fact(1, 'Ana revelou: Plains', reveal({ by: 0, cards: [card('Plains')] }));
const life = fact(2, 'Ana perde 1');
const undone = fact(3, 'Beto revelou: Swamp', reveal({ by: 1, cards: [card('Swamp')] }), { undone: true });
const hand = fact(4, 'Beto revelou a mão: Forest, Ogre', reveal({ by: 1, cards: [card('Forest'), card('Ogre')], wholeHand: true }));
const secret = fact(5, 'Caio revelou 2 cartas a Beto', reveal({ by: 2, hidden: 2, to: [1] }));
const narrative = snap([turn(10, 1, [plains, life]), turn(11, 2, [undone, hand]), turn(12, 3, [secret])]);

describe('revealMoments', () => {
  it('lists standing reveals newest first and skips undone ones', () => {
    const moments = revealMoments(narrative);
    expect(moments.map((m) => m.fact.text)).toEqual([secret.text, hand.text, plains.text]);
    expect(moments.map((m) => m.turn.number)).toEqual([3, 2, 1]);
  });

  it('is empty when nothing was revealed', () => {
    expect(revealMoments(snap([turn(1, 1, [life])]))).toEqual([]);
  });
});

describe('filterMoments', () => {
  const moments = revealMoments(narrative);
  it('narrows to one seat', () => {
    expect(filterMoments(moments, { seat: 1, query: '' }).map((m) => m.id)).toEqual([4]);
  });
  it('finds a card by name, case-insensitively', () => {
    expect(filterMoments(moments, { seat: null, query: 'ogre' }).map((m) => m.id)).toEqual([4]);
  });
  it('finds a turn', () => {
    expect(filterMoments(moments, { seat: null, query: 'turno 1' }).map((m) => m.id)).toEqual([1]);
  });
  it('searches translated history in the selected language, with a fallback for older facts', () => {
    const translated = fact(20, 'Ana revelou uma carta', reveal({ by: 0, cards: [card('Plains')] }), {
      translations: { 'pt-BR': { text: 'Ana revelou uma carta' }, en: { text: 'Ana reveals a card' } },
    });
    const moments = revealMoments(snap([turn(20, 1, [translated, plains])]));
    updateSettings({ language: 'en' });
    expect(filterMoments(moments, { seat: null, query: 'REVEALS' }).map(m => m.id)).toEqual([20]);
    expect(filterMoments(moments, { seat: null, query: 'turn 1' })).toHaveLength(2);
    expect(filterMoments(moments, { seat: null, query: 'revelou' }).map(m => m.id)).toEqual([1]);
    updateSettings({ language: 'pt-BR' });
    expect(filterMoments(moments, { seat: null, query: 'revelou' })).toHaveLength(2);
  });
});

describe('reveal summaries', () => {
  it('counts each seat\'s cards, hidden ones included', () => {
    const moments = revealMoments(narrative);
    expect(revealSeats(moments)).toEqual([{ seat: 0, cards: 1 }, { seat: 1, cards: 2 }, { seat: 2, cards: 2 }]);
    expect(revealCardCount(moments)).toBe(5);
  });

  it('labels where the cards came from', () => {
    expect(revealZoneLabel(reveal({ by: 0, wholeHand: true, cards: [card('A')] }))).toBe('mão inteira');
    expect(revealZoneLabel(reveal({ by: 0, cards: [card('A', 'library')] }))).toBe('topo do grimório');
    expect(revealZoneLabel(reveal({ by: 0, cards: [card('A'), card('B', 'exile')] }))).toBe('mão + exílio');
    expect(revealZoneLabel(reveal({ by: 0, hidden: 2 }))).toBeNull();
  });
});
