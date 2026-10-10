import { describe, expect, it } from 'vitest';
import { type GameState } from '@mtg-runner/engine';
import { act, decide } from '../../engine/test/helpers';
import { activate, game } from './auditGame';
import { nameOf, onField, put, resolveAll } from './deckGame';

function resolveEntry(s: GameState): GameState {
  const original = s.stack.at(-1)!.stackId;
  while (s.pending?.kind === 'priority' && s.stack.some(item => item.stackId === original)) s = decide(s, { kind: 'pass' }).state;
  // The old approximation asks which permanent to sacrifice, even for "it".
  if (s.pending?.kind === 'chooseObjects') s = decide(s, { kind: 'chooseObjects', objectIds: s.pending.candidates.slice(0, 1) }).state;
  return s;
}

describe.each([
  ['Cabaretti Courtyard', ['Mountain', 'Forest', 'Plains']],
  ['Maestros Theater', ['Island', 'Swamp', 'Mountain']],
  ['Riveteers Overlook', ['Swamp', 'Mountain', 'Forest']],
] as const)('%s', (name, basics) => {
  const setup = () => put(game([name, 'Plains', 'Island', 'Swamp', 'Mountain', 'Forest', 'Overgrown Tomb']), 0, name, 'battlefield');

  it.each(['hand', 'graveyard'] as const)('does not search or gain life if the land left for %s before the ETB resolves', to => {
    let s = setup();
    const life = s.players[0]!.life;
    s = act(s, { type: 'manual.moveCard', seat: 0, objectId: onField(s, name)[0]!, to }).state;
    s = resolveAll(s);
    expect(s.pending?.kind).toBe('priority');
    expect(s.stack).toHaveLength(0);
    expect(s.players[0]!.life).toBe(life);
    expect(s.battlefield).toHaveLength(0);
  });

  it('sacrifices on the first resolution and searches only after a separate response window', () => {
    let s = setup();
    const life = s.players[0]!.life;
    s = resolveEntry(s);
    expect(onField(s, name)).toEqual([]);
    expect(s.pending?.kind).toBe('priority');
    expect(s.stack).toHaveLength(1);
    expect(s.stack[0]!.kind).toBe('triggered');
    expect(s.players[0]!.life).toBe(life);
    s = resolveAll(s);
    if (s.pending?.kind !== 'librarySearch') throw new Error('missing reflexive search');
    expect(new Set(s.pending.candidates.map(id => nameOf(s, id)))).toEqual(new Set(basics));
    const r = decide(s, { kind: 'librarySearch', picks: [{ objectId: s.pending.candidates[0]!, to: 'battlefield' }], shuffle: false });
    expect(r.state.battlefield).toHaveLength(1);
    expect(r.state.objects[r.state.battlefield[0]!]!.tapped).toBe(true);
    expect(r.state.players[0]!.life).toBe(life + 1);
    const shuffled = r.steps.findIndex(step => step.event.type === 'libraryShuffled');
    const gained = r.steps.findIndex(step => step.event.type === 'lifeChanged');
    expect(shuffled).toBeGreaterThanOrEqual(0);
    expect(gained).toBeGreaterThan(shuffled);
  });

  it('still shuffles and gains life when the search finds no land', () => {
    let s = setup();
    const life = s.players[0]!.life;
    s = resolveAll(resolveEntry(s));
    expect(s.pending?.kind).toBe('librarySearch');
    const r = decide(s, { kind: 'librarySearch', picks: [], shuffle: false });
    expect(r.steps.some(step => step.event.type === 'libraryShuffled')).toBe(true);
    expect(r.state.players[0]!.life).toBe(life + 1);
    expect(r.state.battlefield).toHaveLength(0);
  });
});

it('a sacrifice to Zuran Orb in response cannot satisfy the Courtyard reflexive trigger', () => {
  let s = put(game(['Cabaretti Courtyard', 'Zuran Orb', 'Forest']), 0, 'Zuran Orb', 'battlefield');
  s = put(s, 0, 'Cabaretti Courtyard', 'battlefield');
  const life = s.players[0]!.life;
  s = activate(s, onField(s, 'Zuran Orb')[0]!, 0);
  if (s.pending?.kind === 'chooseObjects') s = decide(s, { kind: 'chooseObjects', objectIds: [onField(s, 'Cabaretti Courtyard')[0]!] }).state;
  s = resolveAll(s);
  expect(s.pending?.kind).toBe('priority');
  expect(s.stack).toHaveLength(0);
  expect(s.players[0]!.life).toBe(life + 2);
});
