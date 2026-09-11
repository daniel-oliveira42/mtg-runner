import { describe, expect, it } from 'vitest';
import { apply, createGame, fixtures, type GameEvent } from '@mtg-runner/engine';
import { act, atStep, decide, mono, passUntil, start, twoPlayerConfig } from './helpers';

describe('determinism', () => {
  it('same seed + same actions ⇒ identical state and events', () => {
    const run = () => {
      const events: GameEvent[] = [];
      let r = start(twoPlayerConfig(fixtures.RED_AGGRO, fixtures.GREEN_STOMPY, { seed: 7 }));
      events.push(...r.steps.map((s) => s.event));
      for (let i = 0; i < 60; i++) {
        const p = r.state.pending!;
        const choice =
          p.kind === 'priority'
            ? (p.options.find((o) => o.kind !== 'pass') ?? { kind: 'pass' as const })
            : p.kind === 'attackers'
              ? { kind: 'attackers' as const, attackers: p.candidates.map((c) => ({ objectId: c.objectId, defender: c.defenders[0]! })) }
              : p.kind === 'blockers'
                ? { kind: 'blockers' as const, blockers: [] }
                : p.kind === 'targets'
                  ? { kind: 'targets' as const, targets: [p.legal[0]![0]!] }
                  : (() => {
                      throw new Error(`start() should have resolved every ${p.kind} pending already`);
                    })();
        r = act(r.state, { type: 'decide', seat: p.seat, decisionId: p.id, choice: choice as never });
        events.push(...r.steps.map((s) => s.event));
        if (r.state.over) break;
      }
      return { state: JSON.stringify(r.state), events: JSON.stringify(events) };
    };
    const a = run();
    const b = run();
    expect(a.state).toBe(b.state);
    expect(a.events).toBe(b.events);
  });

  it('different seeds shuffle differently', () => {
    const a = createGame(twoPlayerConfig(fixtures.RED_AGGRO, fixtures.GREEN_STOMPY, { seed: 1 }));
    const b = createGame(twoPlayerConfig(fixtures.RED_AGGRO, fixtures.GREEN_STOMPY, { seed: 2 }));
    expect(JSON.stringify(a.state.zones[0]!.library)).not.toBe(JSON.stringify(b.state.zones[0]!.library));
  });
});

describe('identity', () => {
  it('a zone change creates a new ObjectId and keeps the CardId', () => {
    const r = start(twoPlayerConfig(mono(fixtures.MOUNTAIN), mono(fixtures.FOREST)));
    const s = passUntil(r.state, atStep(0, 'main1'));
    const landId = s.zones[0]!.hand[0]!;
    const cardId = s.objects[landId]!.cardId;
    const after = decide(s, { kind: 'playLand', objectId: landId });
    const moved = after.steps.find((st) => st.event.type === 'cardMoved')!.event;
    if (moved.type !== 'cardMoved') throw new Error();
    expect(moved.oldObjectId).toBe(landId);
    expect(moved.newObjectId).not.toBe(landId);
    expect(moved.cardId).toBe(cardId);
    expect(after.state.objects[landId]).toBeUndefined();
    expect(after.state.objects[moved.newObjectId]!.cardId).toBe(cardId);
    expect(after.state.battlefield).toContain(moved.newObjectId);
  });

  it('the initial state is frozen and every step carries its own state', () => {
    const r = start(twoPlayerConfig(mono(fixtures.MOUNTAIN), mono(fixtures.FOREST)));
    expect(Object.isFrozen(r.state)).toBe(true);
    const s = passUntil(r.state, atStep(0, 'main1'));
    const after = decide(s, { kind: 'playLand', objectId: s.zones[0]!.hand[0]! });
    expect(after.steps.length).toBeGreaterThan(1);
    expect(after.steps[0]!.state.battlefield.length).toBe(1);
    expect(s.battlefield.length).toBe(0); // the previous state is untouched
  });
});

describe('decision contract', () => {
  it('there is always exactly one pending decision while the game runs', () => {
    const r = start(twoPlayerConfig(fixtures.RED_AGGRO, fixtures.GREEN_STOMPY));
    expect(r.pending).not.toBeNull();
    expect(r.pending!.kind).toBe('priority');
    expect(r.pending!.seat).toBe(0);
    expect(r.state.turn.step).toBe('upkeep');
  });

  it('a stale or foreign decision is rejected and the state is untouched', () => {
    const r = start(twoPlayerConfig(fixtures.RED_AGGRO, fixtures.GREEN_STOMPY));
    const p = r.pending!;
    const stale = apply(r.state, { type: 'decide', seat: p.seat, decisionId: p.id + 99, choice: { kind: 'pass' } });
    expect(stale.error).toMatch(/stale/);
    expect(stale.state).toBe(r.state);
    const foreign = apply(r.state, { type: 'decide', seat: 1, decisionId: p.id, choice: { kind: 'pass' } });
    expect(foreign.error).toMatch(/not your/);
  });

  it('options are enumerated: a land can only be played once per turn, at sorcery speed', () => {
    const r = start(twoPlayerConfig(mono(fixtures.MOUNTAIN), mono(fixtures.FOREST)));
    expect(r.pending!.kind === 'priority' && r.pending!.options.some((o) => o.kind === 'playLand')).toBe(false); // upkeep
    const s = passUntil(r.state, atStep(0, 'main1'));
    const p = s.pending!;
    expect(p.kind === 'priority' && p.options.filter((o) => o.kind === 'playLand').length).toBe(7);
    const after = decide(s, { kind: 'playLand', objectId: s.zones[0]!.hand[0]! });
    const p2 = after.pending!;
    expect(p2.kind === 'priority' && p2.options.some((o) => o.kind === 'playLand')).toBe(false);
  });

  it('a lost seat cannot act, and a finished game rejects everything', () => {
    const r = start(twoPlayerConfig(fixtures.RED_AGGRO, fixtures.GREEN_STOMPY));
    const after = act(r.state, { type: 'concede', seat: 1 });
    expect(after.state.over).toEqual({ winner: 0 });
    expect(after.steps.map((s) => s.event.type)).toContain('gameEnded');
    expect(apply(after.state, { type: 'concede', seat: 0 }).error).toMatch(/over/);
  });
});
