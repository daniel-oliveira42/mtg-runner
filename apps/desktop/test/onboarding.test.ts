import { afterEach, describe, expect, it, vi } from 'vitest';
import { BEAR_TOKEN, project, type Action, type GameEvent } from '@mtg-runner/engine';
import { Host } from '../src/game/host';
import { exerciseComplete, prepareTraining, trainingConfig } from '../src/game/onboarding';
import { loadPlayModeChoice, savePlayModeChoice } from '../src/ui/PlayModePicker';

function storage() {
  const data = new Map<string, string>();
  return { getItem: (key: string) => data.get(key) ?? null, setItem: (key: string, value: string) => { data.set(key, value); } };
}
afterEach(() => vi.unstubAllGlobals());

describe('first visit and remembered mode', () => {
  it('offers onboarding once after either accepting or skipping, including when storage is blocked', async () => {
    vi.stubGlobal('localStorage', storage());
    vi.resetModules();
    const first = await import('../src/game/onboarding');
    expect(first.onboardingDismissed()).toBe(false);
    first.dismissOnboarding();
    expect(first.onboardingDismissed()).toBe(true);
    vi.resetModules();
    expect((await import('../src/game/onboarding')).onboardingDismissed()).toBe(true);
    vi.stubGlobal('localStorage', { getItem: () => { throw Error('blocked'); }, setItem: () => { throw Error('blocked'); } });
    vi.resetModules();
    const blocked = await import('../src/game/onboarding');
    expect(blocked.onboardingDismissed()).toBe(false);
    expect(() => blocked.dismissOnboarding()).not.toThrow();
    expect(blocked.onboardingDismissed()).toBe(true);
  });
  it('defaults to manual without replacing saved automated choices', () => {
    vi.stubGlobal('localStorage', storage());
    expect(loadPlayModeChoice()).toBe('table');
    savePlayModeChoice('scripted');
    expect(loadPlayModeChoice()).toBe('scripted');
    savePlayModeChoice('table');
    expect(loadPlayModeChoice()).toBe('table');
  });
});

describe('disposable training table', () => {
  it('prepares two human seats and a repeatable scene without any bot or network', async () => {
    const host = new Host();
    await host.create(trainingConfig());
    await prepareTraining(host);
    const state = host.getState()!;
    const view = project(state, 0);
    expect(view.play).toBe('table');
    expect(view.players).toHaveLength(2);
    expect(view.players.every(player => player.manualAllowed)).toBe(true);
    expect(view.turn.active).toBe(0);
    expect(view.turn.number).toBe(1);
    expect(view.pending).toBeNull();
    expect(view.battlefield.filter(card => card.types.includes('Creature'))).toHaveLength(2);
    expect(view.zones[0]!.hand).toHaveLength(6);
    expect(view.zones[1]!.hand.every(card => 'hidden' in card)).toBe(true);
    const again = new Host();
    await again.create(trainingConfig());
    await prepareTraining(again);
    expect(project(again.getState()!, 0).zones).toEqual(view.zones);
  });
  it('requires accepted actions and matching state; stale or unrelated events do not complete exercises', async () => {
    const host = new Host();
    await host.create(trainingConfig());
    await prepareTraining(host);
    const events: GameEvent[] = [];
    host.connect(0, message => { if (message.type === 'steps') events.push(...message.steps.map(step => step.event)); });
    const view = () => project(host.getState()!, 0);
    expect(exerciseComplete('tap', [], view())).toBe(false);
    const card = view().battlefield.find(card => card.controller === 0)!;
    await host.submit({ type: 'manual.tap', seat: 0, objectId: card.objectId, tapped: true });
    expect(exerciseComplete('tap', events, view())).toBe(true);
    expect(exerciseComplete('token', events, view())).toBe(false);
    events.length = 0;
    await host.submit({ type: 'manual.tap', seat: 0, objectId: -999, tapped: true });
    expect(exerciseComplete('tap', events, view())).toBe(false);
    await host.submit({ type: 'manual.passTurn', seat: 0 });
    expect(exerciseComplete('turn', events, view())).toBe(true);
  });
  it('recognizes the private library session and shuffle through the actual engine', async () => {
    const host = new Host();
    await host.create(trainingConfig());
    await prepareTraining(host);
    const events: GameEvent[] = [];
    host.connect(0, message => { if (message.type === 'steps') events.push(...message.steps.map(step => step.event)); });
    await host.submit({ type: 'manual.lookLibrary', seat: 0 });
    expect(exerciseComplete('library', events, project(host.getState()!, 0))).toBe(true);
  });
  it('completes movement, life, counters, tokens, draw and shuffle only after accepted actions', async () => {
    const host = new Host();
    await host.create(trainingConfig());
    await prepareTraining(host);
    const events: GameEvent[] = [];
    host.connect(0, message => { if (message.type === 'steps') events.push(...message.steps.map(step => step.event)); });
    const view = () => project(host.getState()!, 0);
    const perform = async (exercise: Parameters<typeof exerciseComplete>[0], action: Action) => {
      events.length = 0;
      expect(exerciseComplete(exercise, events, view())).toBe(false);
      await host.submit(action);
      expect(exerciseComplete(exercise, events, view())).toBe(true);
    };
    const hand = view().zones[0]!.hand.find(card => !('hidden' in card))!;
    await perform('move', { type: 'manual.moveCard', seat: 0, objectId: hand.objectId, to: 'battlefield' });
    const moved = view().battlefield.at(-1)!;
    await perform('graveyard', { type: 'manual.moveCard', seat: 0, objectId: moved.objectId, to: 'graveyard' });
    await perform('life', { type: 'manual.adjustLife', seat: 0, player: 0, delta: -1 });
    const creature = view().battlefield.find(card => card.controller === 0 && card.types.includes('Creature'))!;
    await perform('counter', { type: 'manual.adjustCounters', seat: 0, objectId: creature.objectId, counter: '+1/+1', delta: 1 });
    await perform('token', { type: 'manual.createToken', seat: 0, token: BEAR_TOKEN });
    await perform('draw', { type: 'manual.draw', seat: 0, player: 0, count: 1 });
    await perform('shuffle', { type: 'manual.shuffle', seat: 0, player: 0 });
  });
});
