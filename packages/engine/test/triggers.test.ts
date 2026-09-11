/**
 * Targeted triggered abilities (M1): `pending: 'targets'` reused for triggers,
 * a `triggerQueue` on GameState so simultaneous ones are asked one at a time
 * (ADR-003 — only one `pending` can exist), and CR 603.3c (no legal target,
 * never reaches the stack). Fixtures: `TEST_AVENGER` ("any target", always
 * has a legal player to hit) and `TEST_TRAPPER` ("target creature", which can
 * legally run out).
 */
import { describe, expect, it } from 'vitest';
import { apply, fixtures, objectView, unsupportedScriptFeatures, type DecisionRequest } from '@mtg-runner/engine';
import { act, decide, passUntil, place, start, twoPlayerConfig } from './helpers';

const { deck, FOREST, TEST_AVENGER, TEST_TRAPPER, TEST_BEAR, TEST_ORACLE } = fixtures;

describe('unsupportedScriptFeatures — targeted triggers', () => {
  it('no longer rejects a triggered ability with targets', () => {
    expect(
      unsupportedScriptFeatures({
        abilities: [
          { kind: 'triggered', trigger: { on: 'dies', which: 'self' }, targets: [{ kind: 'any' }], effect: { op: 'dealDamage', amount: 1, to: { target: 0 } } },
        ],
      }),
    ).toEqual([]);
  });
});

describe('a targeted dies trigger (Test Avenger)', () => {
  it('asks for a target when it dies, then resolves as damage', () => {
    const r = start(twoPlayerConfig(deck([[TEST_AVENGER, 40]]), deck([[FOREST, 40]])));
    let s = place(r.state, 0, 'Test Avenger');
    const avenger = s.battlefield.find((id) => objectView(s, id).name === 'Test Avenger')!;

    s = act(s, { type: 'manual.moveCard', seat: 0, objectId: avenger, to: 'graveyard' }).state;

    expect(s.pending!.kind).toBe('targets');
    const t = s.pending as Extract<DecisionRequest, { kind: 'targets' }>;
    expect(t.context).toMatchObject({ kind: 'trigger', name: 'Test Avenger' });
    expect(t.legal[0]).toContainEqual({ kind: 'player', seat: 1 });

    const before = s.players[1]!.life;
    s = decide(s, { kind: 'targets', targets: [{ kind: 'player', seat: 1 }] }).state;
    expect(s.stack).toHaveLength(1);
    expect(s.stack[0]).toMatchObject({ kind: 'triggered', name: 'Test Avenger' });

    s = passUntil(s, (x) => x.stack.length === 0);
    expect(s.players[1]!.life).toBe(before - 2);
  });

  it('cannot be declined — cancel is refused while a legal target exists', () => {
    const r = start(twoPlayerConfig(deck([[TEST_AVENGER, 40]]), deck([[FOREST, 40]])));
    let s = place(r.state, 0, 'Test Avenger');
    const avenger = s.battlefield.find((id) => objectView(s, id).name === 'Test Avenger')!;
    s = act(s, { type: 'manual.moveCard', seat: 0, objectId: avenger, to: 'graveyard' }).state;

    const p = s.pending!;
    const bad = apply(s, { type: 'decide', seat: 0, decisionId: p.id, choice: { kind: 'cancel' } });
    expect(bad.error).toMatch(/must be put on the stack/);
    expect(bad.state).toBe(s); // atomic
  });
});

describe('two queued triggers (Test Avenger x2)', () => {
  it('asks for each target in turn — the second waits behind the first', () => {
    const r = start(twoPlayerConfig(deck([[TEST_AVENGER, 40]]), deck([[FOREST, 40]])));
    let s = place(r.state, 0, 'Test Avenger');
    s = place(s, 0, 'Test Avenger');
    const [a1, a2] = s.battlefield.filter((id) => objectView(s, id).name === 'Test Avenger');

    s = act(s, { type: 'manual.moveCard', seat: 0, objectId: a1!, to: 'graveyard' }).state;
    expect(s.pending!.kind).toBe('targets'); // a1's trigger asks first

    s = act(s, { type: 'manual.moveCard', seat: 0, objectId: a2!, to: 'graveyard' }).state;
    expect(s.pending!.kind).toBe('targets'); // still a1's — a2 is queued behind it
    expect(s.stack).toHaveLength(0);

    s = decide(s, { kind: 'targets', targets: [{ kind: 'player', seat: 1 }] }).state; // answers a1
    expect(s.stack).toHaveLength(1);
    expect(s.pending!.kind).toBe('targets'); // now a2 is asked

    s = decide(s, { kind: 'targets', targets: [{ kind: 'player', seat: 1 }] }).state; // answers a2
    expect(s.stack).toHaveLength(2);
  });
});

describe('a dies trigger with no legal target (Test Trapper)', () => {
  it('never reaches the stack — CR 603.3c', () => {
    const r = start(twoPlayerConfig(deck([[TEST_TRAPPER, 40]]), deck([[FOREST, 40]])));
    let s = place(r.state, 0, 'Test Trapper'); // the only creature on the board
    const trapper = s.battlefield.find((id) => objectView(s, id).name === 'Test Trapper')!;

    s = act(s, { type: 'manual.moveCard', seat: 0, objectId: trapper, to: 'graveyard' }).state;
    expect(s.stack).toHaveLength(0);
    expect(s.pending!.kind).toBe('priority'); // never asked — no legal creature target
  });

  it('is dropped if its only legal target vanishes while the choice is still pending', () => {
    const r = start(twoPlayerConfig(deck([[TEST_TRAPPER, 20], [TEST_BEAR, 20]]), deck([[FOREST, 40]])));
    let s = place(r.state, 0, 'Test Trapper');
    s = place(s, 0, 'Test Bear');
    const trapper = s.battlefield.find((id) => objectView(s, id).name === 'Test Trapper')!;
    const bear = s.battlefield.find((id) => objectView(s, id).name === 'Test Bear')!;

    s = act(s, { type: 'manual.moveCard', seat: 0, objectId: trapper, to: 'graveyard' }).state;
    expect(s.pending!.kind).toBe('targets');
    const t = s.pending as Extract<DecisionRequest, { kind: 'targets' }>;
    expect(t.legal[0]).toEqual([{ kind: 'object', objectId: bear }]);

    s = act(s, { type: 'manual.moveCard', seat: 0, objectId: bear, to: 'graveyard' }).state; // the only legal target vanishes
    expect(s.stack).toHaveLength(0);
    expect(s.pending!.kind).toBe('priority');
  });
});

describe('two simultaneous triggers, same controller (Test Oracle) — kind: "order" (ADR-018)', () => {
  it('opens an order decision instead of stacking straight away', () => {
    const r = start(twoPlayerConfig(deck([[TEST_ORACLE, 40]]), deck([[FOREST, 40]])));
    let s = place(r.state, 0, 'Test Oracle');
    s = passUntil(s, (x) => x.pending?.kind === 'order');
    const p = s.pending as Extract<DecisionRequest, { kind: 'order' }>;
    expect(p.seat).toBe(0);
    expect(p.items).toHaveLength(2);
    expect(s.stack).toHaveLength(0);
  });

  it('ordering the no-target ability first pushes it straight to the stack, then asks for the targeted one', () => {
    const r = start(twoPlayerConfig(deck([[TEST_ORACLE, 40]]), deck([[FOREST, 40]])));
    let s = place(r.state, 0, 'Test Oracle');
    s = passUntil(s, (x) => x.pending?.kind === 'order');
    const p = s.pending as Extract<DecisionRequest, { kind: 'order' }>;
    const gainLife = p.items.find((i) => i.label.includes('gain'))!.id;
    const dealDamage = p.items.find((i) => i.label.includes('damage'))!.id;

    s = decide(s, { kind: 'order', order: [gainLife, dealDamage] }).state;
    expect(s.stack).toHaveLength(1); // the no-target ability went straight to the stack
    expect(s.pending!.kind).toBe('targets'); // the targeted one is asked next
  });

  it('ordering the targeted ability first asks for its target before anything stacks, then the no-target one follows', () => {
    const r = start(twoPlayerConfig(deck([[TEST_ORACLE, 40]]), deck([[FOREST, 40]])));
    let s = place(r.state, 0, 'Test Oracle');
    s = passUntil(s, (x) => x.pending?.kind === 'order');
    const p = s.pending as Extract<DecisionRequest, { kind: 'order' }>;
    const gainLife = p.items.find((i) => i.label.includes('gain'))!.id;
    const dealDamage = p.items.find((i) => i.label.includes('damage'))!.id;

    s = decide(s, { kind: 'order', order: [dealDamage, gainLife] }).state;
    expect(s.stack).toHaveLength(0); // nothing stacks until the target is chosen
    expect(s.pending!.kind).toBe('targets');

    s = decide(s, { kind: 'targets', targets: [{ kind: 'player', seat: 1 }] }).state;
    expect(s.stack).toHaveLength(2); // the targeted one stacked, then the no-target one followed — same order chosen
  });

  it('cannot be declined — cancel is refused for an order decision', () => {
    const r = start(twoPlayerConfig(deck([[TEST_ORACLE, 40]]), deck([[FOREST, 40]])));
    let s = place(r.state, 0, 'Test Oracle');
    s = passUntil(s, (x) => x.pending?.kind === 'order');

    const bad = apply(s, { type: 'decide', seat: 0, decisionId: s.pending!.id, choice: { kind: 'cancel' } });
    expect(bad.error).toMatch(/order/);
    expect(bad.state).toBe(s); // atomic
  });

  it('rejects a permutation of the wrong length, with a repeat, or out of range', () => {
    const r = start(twoPlayerConfig(deck([[TEST_ORACLE, 40]]), deck([[FOREST, 40]])));
    let s = place(r.state, 0, 'Test Oracle');
    s = passUntil(s, (x) => x.pending?.kind === 'order');
    const id = s.pending!.id;

    for (const order of [[0], [0, 0], [0, 2]]) {
      const bad = apply(s, { type: 'decide', seat: 0, decisionId: id, choice: { kind: 'order', order } });
      expect(bad.error).toMatch(/invalid order/);
      expect(bad.state).toBe(s);
    }
  });
});
