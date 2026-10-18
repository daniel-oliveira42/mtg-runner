import { describe, expect, it } from 'vitest';
import type { PlayerView } from '@mtg-runner/engine';
import { strayCommanders, strayText } from '../src/ui/commanderReturn';

type Where = 'command' | 'battlefield' | 'graveyard' | 'exile' | 'hand' | 'library';

/** Seat 0 with two commanders (cards 100 and 101), each `where` — a library one is simply not in the view. */
function view(a: Where, b: Where = 'command', extra: Partial<PlayerView> = {}): PlayerView {
  const zone = { command: [] as unknown[], graveyard: [] as unknown[], exile: [] as unknown[], hand: [] as unknown[], libraryRevealed: [] };
  const battlefield: unknown[] = [];
  [a, b].forEach((where, i) => {
    const o = { objectId: 10 + i, cardId: 100 + i, name: i ? 'Bruna' : 'Aragorn', zone: where, controller: 0, owner: 0 };
    if (where === 'battlefield') battlefield.push(o);
    else if (where !== 'library') zone[where].push(o);
  });
  return {
    viewer: 0, play: 'table', over: null,
    players: [{ seat: 0, name: 'Jean', lost: false, commanders: [100, 101], commanderCasts: {}, commanderDamage: {} }, { seat: 1, name: 'Ana', lost: false, commanders: [], commanderCasts: {}, commanderDamage: {} }],
    zones: [zone, { command: [], graveyard: [], exile: [], hand: [], libraryRevealed: [] }],
    battlefield, stack: [],
    ...extra,
  } as unknown as PlayerView;
}

describe('strayCommanders', () => {
  it('asks only for a commander in a graveyard, exile, the hand or the library', () => {
    expect(strayCommanders(view('command', 'battlefield'), 0)).toEqual([]);
    for (const z of ['graveyard', 'exile', 'hand', 'library'] as const) {
      expect(strayCommanders(view(z), 0).map((c) => c.zone)).toEqual([z]);
    }
  });

  it('per commander, each with its own text', () => {
    const s = strayCommanders(view('graveyard', 'exile'), 0);
    expect(s.map(strayText)).toEqual([
      'Aragorn foi para o cemitério — mandar para a zona de comando?',
      'Bruna foi para o exílio — mandar para a zona de comando?',
    ]);
  });

  it('names one gone into the library from what you saw before', () => {
    expect(strayCommanders(view('library'), 0, new Map([[100, 'Aragorn']]))[0]!.name).toBe('Aragorn');
    expect(strayCommanders(view('library'), 0)[0]!.name).toBe('Seu comandante');
  });

  it('the key changes with the zone, so a "Não" holds only for this visit', () => {
    const [g] = strayCommanders(view('graveyard'), 0);
    const [e] = strayCommanders(view('exile'), 0);
    expect(g!.key).not.toBe(e!.key);
  });

  it('only the hand-played table, only your own, only while you are in the game', () => {
    expect(strayCommanders(view('graveyard', 'command', { play: 'scripted' } as Partial<PlayerView>), 0)).toEqual([]);
    expect(strayCommanders(view('graveyard'), 1)).toEqual([]);
    expect(strayCommanders(view('graveyard', 'command', { over: { winner: 1 } } as Partial<PlayerView>), 0)).toEqual([]);
  });
});
