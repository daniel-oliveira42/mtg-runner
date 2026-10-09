import { describe, expect, it } from 'vitest';
import { project, type GameState } from '@mtg-runner/engine';
import { act, decide } from '../../engine/test/helpers';
import { game, mana } from './auditGame';
import { cast, nameOf, onField, put, resolveAll } from './deckGame';

const source = (s: GameState, id: number) => project(s, 0).players[0]!.manaSources.find(m => m.objectId === id);

describe.each([
  ['Blood Crypt', ['B', 'R']], ['Hallowed Fountain', ['W', 'U']], ['Overgrown Tomb', ['B', 'G']],
  ['Sacred Foundry', ['R', 'W']], ['Steam Vents', ['U', 'R']], ['Stomping Ground', ['R', 'G']],
] as const)('%s', (name, colors) => {
  it('offers paying life or declining, and produces mana from its land types', () => {
    const base = put(game([name]), 0, name, 'battlefield');
    const id = onField(base, name)[0]!;
    expect(base.pending?.kind).toBe('enterUntapped');
    const paid = decide(base, { kind: 'enterUntapped', with: 'payLife' });
    expect(paid.state.players[0]!.life).toBe(base.players[0]!.life - 2);
    expect(paid.steps.some(step => step.event.type === 'damageDealt')).toBe(false);
    expect(paid.state.objects[id]!.tapped).toBe(false);
    expect(source(paid.state, id)!.mana).toEqual([colors]);
    const declined = decide(base, { kind: 'enterUntapped', with: 'decline' }).state;
    expect(declined.players[0]!.life).toBe(base.players[0]!.life);
    expect(declined.objects[id]!.tapped).toBe(true);
  });
});

it('cannot pay two life at one, but can at exactly two and loses after paying', () => {
  for (const life of [1, 2]) {
    let s = game(['Overgrown Tomb']);
    s = act(s, { type: 'manual.adjustLife', seat: 0, player: 0, delta: life - s.players[0]!.life }).state;
    s = put(s, 0, 'Overgrown Tomb', 'battlefield');
    if (life === 1) {
      expect(s.pending?.kind).toBe('priority');
      expect(s.objects[onField(s, 'Overgrown Tomb')[0]!]!.tapped).toBe(true);
    } else {
      expect(s.pending?.kind).toBe('enterUntapped');
      s = decide(s, { kind: 'enterUntapped', with: 'payLife' }).state;
      expect(s.players[0]!.life).toBe(0);
      expect(s.players[0]!.lost).toBe(true);
    }
  }
});

it.each([
  ['Furycalm Snarl', 'Mountain', 'Plains', 'Sacred Foundry', ['R', 'W']],
  ['Necroblossom Snarl', 'Swamp', 'Forest', 'Overgrown Tomb', ['B', 'G']],
  ['Fortified Village', 'Forest', 'Plains', 'Stomping Ground', ['G', 'W']],
  ['Foreboding Ruins', 'Swamp', 'Mountain', 'Blood Crypt', ['B', 'R']],
  ['Game Trail', 'Mountain', 'Forest', 'Stomping Ground', ['R', 'G']],
  ['Port Town', 'Plains', 'Island', 'Hallowed Fountain', ['W', 'U']],
] as const)('%s can reveal either type, including nonbasic lands, or decline', (name, first, second, nonbasic, colors) => {
  let s = game([name, first, second, nonbasic, 'Command Tower']);
  for (const card of [first, second, nonbasic, 'Command Tower']) s = put(s, 0, card, 'hand');
  s = put(s, 0, name, 'battlefield');
  const pending = s.pending;
  expect(pending?.kind).toBe('enterUntapped');
  if (pending?.kind !== 'enterUntapped') throw new Error('missing entry choice');
  const offered = pending.reveal!;
  expect(new Set(offered.map(id => nameOf(s, id)))).toEqual(new Set([first, second, nonbasic]));
  const id = onField(s, name)[0]!;
  for (const card of [first, second, nonbasic]) {
    const reveal = offered.find(o => nameOf(s, o) === card)!;
    const r = decide(s, { kind: 'enterUntapped', with: { reveal } });
    expect(r.state.objects[id]!.tapped).toBe(false);
    expect(source(r.state, id)!.mana).toEqual([colors]);
    expect(r.state.zones[0]!.hand).toContain(reveal);
    expect(r.state.reveals.some(r => r.objectId === reveal && r.to === 'all')).toBe(true);
  }
  expect(decide(s, { kind: 'enterUntapped', with: 'decline' }).state.objects[id]!.tapped).toBe(true);
});

function farseek(): GameState {
  let s = game(['Farseek', 'Overgrown Tomb', 'Forest', 'Plains', 'Command Tower']);
  s = put(mana(mana(s, 'G', 1), 'C', 1), 0, 'Farseek', 'hand');
  s = resolveAll(cast(s, 'Farseek'));
  if (s.pending?.kind !== 'librarySearch') throw new Error('missing search');
  return s;
}

it.each(['payLife', 'decline'] as const)('Farseek keeps a shockland tapped even when choosing %s', withChoice => {
  let s = farseek();
  if (s.pending?.kind !== 'librarySearch') throw new Error('missing search');
  const names = new Set(s.pending.candidates.map(id => nameOf(s, id)));
  expect(names).toEqual(new Set(['Overgrown Tomb', 'Plains']));
  const pick = s.pending.candidates.find(id => nameOf(s, id) === 'Overgrown Tomb')!;
  const life = s.players[0]!.life;
  const searched = decide(s, { kind: 'librarySearch', picks: [{ objectId: pick, to: 'battlefield' }], shuffle: false });
  expect(searched.steps.some(step => step.event.type === 'libraryShuffled')).toBe(true);
  s = searched.state;
  expect(s.pending?.kind).toBe('enterUntapped');
  s = decide(s, { kind: 'enterUntapped', with: withChoice }).state;
  expect(s.players[0]!.life).toBe(life - (withChoice === 'payLife' ? 2 : 0));
  expect(s.objects[onField(s, 'Overgrown Tomb')[0]!]!.tapped).toBe(true);
});

it('Farseek permits failing to find and still shuffles', () => {
  const base = farseek();
  const r = decide(base, { kind: 'librarySearch', picks: [], shuffle: false });
  expect(r.steps.some(step => step.event.type === 'libraryShuffled')).toBe(true);
  expect(r.state.battlefield).toHaveLength(0);
  expect(r.state.zones[0]!.library).toHaveLength(base.zones[0]!.library.length);
});
