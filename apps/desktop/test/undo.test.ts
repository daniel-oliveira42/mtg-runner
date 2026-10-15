import { describe, expect, it } from 'vitest';
import { createGame, fixtures, project, type GameEvent, type PlayerView, type Viewer } from '@mtg-runner/engine';
import { NarrativeStore } from '../src/game/narrative';
import type { ViewStep } from '../src/game/protocol';
import { myUndoAnchor, summarizeUndo } from '../src/game/undo';
import { noticeText } from '../src/ui/UndoBanners';
import { errorMessage } from '../src/i18n/errors';

const game = createGame({ seed: 42, format: 'freeform', defs: fixtures.ALL_FIXTURES,
  players: [{ name: 'Ana', deck: fixtures.RED_AGGRO }, { name: 'Beto', deck: fixtures.GREEN_STOMPY }] });
const viewFor = (viewer: Viewer = 0): PlayerView => {
  const v = project(game.state, viewer);
  return { ...v, turn: { ...v.turn, number: 1, active: 0 } };
};
const step = (event: GameEvent, seq: number): ViewStep => ({ event, seq, view: viewFor() });
const life = (seat: number, delta: number): GameEvent => ({ type: 'lifeChanged', seat, delta, life: 40 + delta, reason: 'manual' });
const name = (s: number) => ['Ana', 'Beto', 'Caio'][s]!;

describe('undo anchor', () => {
  it('is the newest point your own action produced', () => {
    const anchors = [{ seq: 3, label: 'tapped', seat: 0 }, { seq: 5, label: 'lifeChanged', seat: 1 }, { seq: 7, label: 'tapped', seat: 0 }, { seq: 8, label: 'stepBegan' }];
    expect(myUndoAnchor(anchors, 0)?.seq).toBe(7);
    expect(myUndoAnchor(anchors, 1)?.seq).toBe(5);
    expect(myUndoAnchor(anchors, 2)).toBeNull();
    expect(myUndoAnchor([], 0)).toBeNull();
  });
});

describe('undo summary from the log', () => {
  it('reads what goes back, shown and still queued, and what other seats lose with it', () => {
    const store = new NarrativeStore();
    const steps = [step(life(0, -1), 1), step(life(0, -2), 2), step(life(1, -5), 3)];
    store.prepare(steps, viewFor());
    store.consume(steps.slice(0, 2)); // the last one is still animating
    const facts = store.factsFrom(2);
    expect(facts.map((f) => f.seq)).toEqual([2, 3]);
    const summary = summarizeUndo(facts, 0);
    expect(summary.first).toBe(facts[0]!.text);
    expect(summary.count).toBe(2);
    expect(summary.others.map((f) => f.seat)).toEqual([1]);
    expect(summary.others[0]!.text).toContain('Beto');
  });
  it('leaves out what an earlier rewind already took back, and a previous epoch', () => {
    const store = new NarrativeStore();
    const first = [step(life(0, -1), 10), step(life(1, -5), 11)];
    store.prepare(first, viewFor()); store.consume(first);
    store.rewind(11, 0);
    expect(store.factsFrom(10).map((f) => f.seq)).toEqual([10]);
    // the host restored: seq restarts, and the old archive is not undone by it
    store.replace(viewFor(), true);
    const restored = [step(life(0, -1), 0)];
    store.prepare(restored, viewFor()); store.consume(restored);
    expect(store.factsFrom(0).map((f) => f.epoch)).toEqual([1]);
  });
  it('has no first line when nothing visible was written', () => {
    expect(summarizeUndo([], 0)).toEqual({ first: null, count: 0, others: [] });
  });
});

describe('how a request ended', () => {
  it('names who refused, to the requester and to the rest', () => {
    expect(noticeText({ id: 1, by: 0, outcome: 'refused', seat: 1 }, 0, name)).toBe('Beto recusou o desfazer.');
    expect(noticeText({ id: 1, by: 0, outcome: 'refused', seat: 1 }, 2, name)).toBe('Beto recusou o desfazer de Ana.');
  });
  it('says the table changed, and keeps quiet to the one who cancelled', () => {
    expect(noticeText({ id: 1, by: 0, outcome: 'stale' }, 0, name)).toBe('A mesa mudou — seu pedido de desfazer caiu.');
    expect(noticeText({ id: 1, by: 0, outcome: 'stale' }, 1, name)).toBe('A mesa mudou — o pedido de desfazer de Ana caiu.');
    expect(noticeText({ id: 1, by: 0, outcome: 'cancelled' }, 0, name)).toBeNull();
    expect(noticeText({ id: 1, by: 0, outcome: 'cancelled' }, 1, name)).toBe('Ana cancelou o pedido de desfazer.');
  });
  it('translates the host refusals', () => {
    expect(errorMessage('quem saiu da partida não desfaz', 'pt-BR')).toBe('Quem saiu da partida não desfaz.');
    expect(errorMessage('já há um pedido de desfazer esperando resposta', 'en')).toBe('An undo request is already waiting for answers.');
    expect(errorMessage('fora do alcance — só dentro do turno', 'pt-BR')).toBe('Só dá para desfazer dentro do turno.');
    expect(errorMessage('esse pedido de desfazer não está mais aberto', 'pt-BR')).toBe('Esse pedido de desfazer não está mais aberto.');
  });
});
