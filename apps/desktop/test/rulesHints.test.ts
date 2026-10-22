import { afterEach, describe, expect, it, vi } from 'vitest';
import { project, TABLE_STEPS, type PlayerView } from '@mtg-runner/engine';
import { Host } from '../src/game/host';
import { prepareTraining, trainingConfig } from '../src/game/onboarding';
import { rulesHint, stepExplanation } from '../src/game/rulesHints';

async function tableView(): Promise<PlayerView> {
  const host = new Host();
  await host.create(trainingConfig());
  await prepareTraining(host);
  return project(host.getState()!, 0);
}

function storage() {
  const data = new Map<string, string>();
  return { getItem: (key: string) => data.get(key) ?? null, setItem: (key: string, value: string) => { data.set(key, value); } };
}
afterEach(() => vi.unstubAllGlobals());

describe('turn tips for the learner', () => {
  it('explains each step of your own turn', async () => {
    const view = await tableView();
    const shorts = TABLE_STEPS.map(step => {
      const hint = rulesHint({ ...view, turn: { ...view.turn, step } }, 0)!;
      expect(hint.id).toBe(`step:${step}`);
      expect(hint.short).toBe(stepExplanation(step));
      expect(hint.detail.length).toBeGreaterThan(hint.short.length);
      return hint.short;
    });
    expect(new Set(shorts).size).toBe(TABLE_STEPS.length);
  });

  it('puts the stack ahead of the step, also in someone else\'s turn', async () => {
    const view = await tableView();
    const stack = [{ ...({} as PlayerView['stack'][number]), kind: 'note', name: 'gatilho' }] as PlayerView['stack'];
    expect(rulesHint({ ...view, stack }, 0)?.id).toBe('stack');
    expect(rulesHint({ ...view, stack, turn: { ...view.turn, active: 1 } }, 0)?.id).toBe('stack');
  });

  it('turns to blocks and damage once an attack is drawn, for attacker and defender', async () => {
    const view = await tableView();
    const combat = { ...view, turn: { ...view.turn, step: 'beginCombat' as const } };
    expect(rulesHint(combat, 0)?.id).toBe('step:beginCombat');
    const marks = [{ kind: 'attack', source: 1, target: { kind: 'player', seat: 1 }, by: 0 }] as unknown as PlayerView['marks'];
    expect(rulesHint({ ...combat, marks }, 0)?.id).toBe('combat:arrows');
    expect(rulesHint({ ...combat, marks }, 1)?.id).toBe('combat:arrows');
    expect(rulesHint({ ...view, turn: { ...view.turn, step: 'main1' }, marks }, 0)?.id).toBe('combat:arrows');
    expect(rulesHint({ ...view, turn: { ...view.turn, step: 'main2' }, marks }, 0)?.id).toBe('step:main2');
    const pointing = [{ kind: 'point', source: 1, target: { kind: 'player', seat: 1 }, by: 0 }] as unknown as PlayerView['marks'];
    expect(rulesHint({ ...combat, marks: pointing }, 0)?.id).toBe('step:beginCombat');
  });

  it('tells the other seats what they may do in someone else\'s turn, by name', async () => {
    const view = await tableView();
    const hint = rulesHint(view, 1)!;
    expect(hint.id).toBe('turn:other');
    expect(hint.short).toContain(view.players[0]!.name);
  });

  it('stays quiet before the game, after it and at the scripted table', async () => {
    const view = await tableView();
    expect(rulesHint({ ...view, turn: { ...view.turn, number: 0 } }, 0)).toBeNull();
    expect(rulesHint({ ...view, over: { winner: 0 } as PlayerView['over'] }, 0)).toBeNull();
    expect(rulesHint({ ...view, play: 'scripted' }, 0)).toBeNull();
  });
});

describe('tips set aside', () => {
  it('remembers "Já entendi" across visits and brings every tip back on restore', async () => {
    vi.stubGlobal('localStorage', storage());
    vi.resetModules();
    const first = await import('../src/game/rulesHints');
    first.dismissHint('step:upkeep');
    first.dismissHint('stack');
    vi.resetModules();
    const again = await import('../src/game/rulesHints');
    expect([...again.seenHints()].sort()).toEqual(['stack', 'step:upkeep']);
    again.restoreHints();
    expect(again.seenHints().size).toBe(0);
  });

  it('keeps working for the session when storage is blocked', async () => {
    vi.stubGlobal('localStorage', { getItem: () => { throw Error('blocked'); }, setItem: () => { throw Error('blocked'); } });
    vi.resetModules();
    const blocked = await import('../src/game/rulesHints');
    expect(() => blocked.dismissHint('step:end')).not.toThrow();
    expect(blocked.seenHints().has('step:end')).toBe(true);
  });
});
