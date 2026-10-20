/**
 * Cardboard verbs (ADR-027): counter on the stack, resolveUnscripted, doesntUntap,
 * attach, mill, play/cast from exile, Treasure as a mana source.
 */
import { describe, expect, it } from 'vitest';
import {
  apply,
  findInHand,
  findOnBattlefield,
  fixtures,
  manaSources,
  objectView,
  planPayment,
  parseManaCost,
  TREASURE_TOKEN,
} from '@mtg-runner/engine';
import { act, atStep, decide, passUntil, place, start, twoPlayerConfig } from './helpers';

const { deck, ISLAND, MOUNTAIN, FOREST, PLAINS, TEST_BEAR, TEST_BOLT, UNSCRIPTED_GOLEM, UNSCRIPTED_COUNTER, UNSCRIPTED_WRATH } = fixtures;

function lands(state: ReturnType<typeof start>['state'], seat: 0 | 1, name: string, n: number) {
  let s = state;
  for (let i = 0; i < n; i++) s = place(s, seat, name);
  return s;
}

describe('manual.counter', () => {
  it('a creature on the stack never enters the battlefield', () => {
    const r = start(twoPlayerConfig(deck([[FOREST, 20], [TEST_BEAR, 20]]), deck([[MOUNTAIN, 40]]), { seed: 2 }));
    let s = passUntil(lands(r.state, 0, 'Forest', 2), atStep(0, 'main1'));
    s = decide(s, { kind: 'cast', objectId: findInHand(s, 0, 'Test Bear')! }).state;
    expect(s.stack).toHaveLength(1);
    const stackId = s.stack[0]!.stackId;
    const out = act(s, { type: 'manual.counter', seat: 0, stackId });
    expect(out.state.stack).toHaveLength(0);
    expect(findOnBattlefield(out.state, 'Test Bear')).toBeUndefined();
    expect(out.state.zones[0]!.graveyard).toHaveLength(1);
    expect(out.steps.some((st) => st.event.type === 'spellCountered')).toBe(true);
    expect(out.steps.some((st) => st.event.type === 'spellResolved')).toBe(false);
  });

  it('refuses a seat without manualAllowed', () => {
    const r = start(
      twoPlayerConfig(deck([[FOREST, 20], [TEST_BEAR, 20]]), deck([[MOUNTAIN, 40]]), {
        seed: 2,
        players: [
          { name: 'A', deck: deck([[FOREST, 20], [TEST_BEAR, 20]]), manualAllowed: false },
          { name: 'B', deck: deck([[MOUNTAIN, 40]]) },
        ],
      }),
    );
    let s = act(fixtures.showTo(r.state, 1, findInHand(r.state, 0, 'Forest')!), { type: 'manual.moveCard', seat: 1, objectId: findInHand(r.state, 0, 'Forest')!, to: 'battlefield' }).state;
    s = act(fixtures.showTo(s, 1, findInHand(s, 0, 'Forest')!), { type: 'manual.moveCard', seat: 1, objectId: findInHand(s, 0, 'Forest')!, to: 'battlefield' }).state;
    for (const id of s.battlefield.filter((oid) => s.objects[oid]!.controller === 1)) {
      s = act(s, { type: 'manual.setController', seat: 1, objectId: id, controller: 0 }).state;
    }
    s = passUntil(s, atStep(0, 'main1'));
    s = decide(s, { kind: 'cast', objectId: findInHand(s, 0, 'Test Bear')! }).state;
    expect(apply(s, { type: 'manual.counter', seat: 0, stackId: s.stack[0]!.stackId }).error).toMatch(/not allowed/);
  });

  it('moveCard off the stack stays illegal — counter is the path', () => {
    const r = start(twoPlayerConfig(deck([[FOREST, 20], [TEST_BEAR, 20]]), deck([[MOUNTAIN, 40]]), { seed: 2 }));
    let s = passUntil(lands(r.state, 0, 'Forest', 2), atStep(0, 'main1'));
    s = decide(s, { kind: 'cast', objectId: findInHand(s, 0, 'Test Bear')! }).state;
    const spell = s.stack[0]!.objectId!;
    expect(apply(s, { type: 'manual.moveCard', seat: 0, objectId: spell, to: 'graveyard' }).error).toMatch(/stack/);
  });

  it('cardboard instant pauses; countering the creature under it keeps the creature off the field', () => {
    const r = start(
      twoPlayerConfig(deck([[FOREST, 15], [ISLAND, 15], [TEST_BEAR, 5], [UNSCRIPTED_COUNTER, 5]]), deck([[MOUNTAIN, 40]]), { seed: 3 }),
    );
    let s = passUntil(lands(r.state, 0, 'Forest', 2), atStep(0, 'main1'));
    s = place(s, 0, 'Island');
    const bear = findInHand(s, 0, 'Test Bear') ?? s.zones[0]!.library.find((id) => objectView(s, id).name === 'Test Bear');
    if (bear && !findInHand(s, 0, 'Test Bear')) s = act(fixtures.showTo(s, 0, bear), { type: 'manual.moveCard', seat: 0, objectId: bear, to: 'hand' }).state;
    s = decide(s, { kind: 'cast', objectId: findInHand(s, 0, 'Test Bear')! }).state;
    const bearStack = s.stack[0]!.stackId;
    const counter =
      findInHand(s, 0, 'Unscripted Counter') ?? s.zones[0]!.library.find((id) => objectView(s, id).name === 'Unscripted Counter');
    if (counter && !findInHand(s, 0, 'Unscripted Counter')) s = act(fixtures.showTo(s, 0, counter), { type: 'manual.moveCard', seat: 0, objectId: counter, to: 'hand' }).state;
    s = decide(s, { kind: 'cast', objectId: findInHand(s, 0, 'Unscripted Counter')! }).state;
    expect(s.stack).toHaveLength(2);
    s = passUntil(s, (x) => x.pending?.kind === 'resolveUnscripted');
    expect(s.pending).toMatchObject({ kind: 'resolveUnscripted', name: 'Unscripted Counter' });
    expect(s.stack).toHaveLength(1);
    expect(s.stack[0]!.stackId).toBe(bearStack);
    s = act(s, { type: 'manual.counter', seat: 0, stackId: bearStack }).state;
    expect(s.stack).toHaveLength(0);
    expect(findOnBattlefield(s, 'Test Bear')).toBeUndefined();
    s = decide(s, { kind: 'done' }).state;
    expect(s.pending?.kind).toBe('priority');
    expect(findOnBattlefield(s, 'Test Bear')).toBeUndefined();
  });

  it('without a counter, an unscripted creature still enters and pauses for ETB cardboard', () => {
    const r = start(twoPlayerConfig(deck([[PLAINS, 20], [UNSCRIPTED_GOLEM, 20]]), deck([[FOREST, 40]]), { seed: 2 }));
    let s = passUntil(lands(r.state, 0, 'Plains', 3), atStep(0, 'main1'));
    s = decide(s, { kind: 'cast', objectId: findInHand(s, 0, 'Unscripted Golem')! }).state;
    s = passUntil(s, (x) => x.pending?.kind === 'resolveUnscripted');
    expect(findOnBattlefield(s, 'Unscripted Golem', 0)).toBeDefined();
    expect(s.pending).toMatchObject({ kind: 'resolveUnscripted', permanent: true, name: 'Unscripted Golem' });
    s = decide(s, { kind: 'done' }).state;
    expect(s.pending?.kind).toBe('priority');
  });
});

describe('doesntUntap', () => {
  it('a marked permanent stays tapped through its controller untap', () => {
    const r = start(twoPlayerConfig(deck([[FOREST, 40]]), deck([[MOUNTAIN, 40]])));
    let s = place(r.state, 0, 'Forest');
    const forest = s.battlefield[0]!;
    s = act(s, { type: 'manual.tap', seat: 0, objectId: forest, tapped: true }).state;
    s = place(s, 0, 'Forest');
    const second = s.battlefield.find((id) => id !== forest)!;
    s = act(s, { type: 'manual.tap', seat: 0, objectId: second, tapped: true }).state;
    s = act(s, {
      type: 'manual.addModifier',
      seat: 0,
      objectId: forest,
      modifier: { flags: ['doesntUntap'], until: null, note: 'does not untap' },
    }).state;
    s = passUntil(s, (x) => x.turn.active === 0 && x.turn.number >= 3 && x.pending?.kind === 'priority' && x.turn.step === 'main1');
    expect(s.objects[forest]!.tapped).toBe(true);
    expect(s.objects[second]!.tapped).toBe(false);
  });
});

describe('manual.attach', () => {
  it('rejects direct and indirect cycles atomically and still allows detaching', () => {
    let s = start(twoPlayerConfig(deck([[FOREST, 40]]), deck([[MOUNTAIN, 40]]))).state;
    for (let i = 0; i < 3; i++) s = place(s, 0, 'Forest');
    const [a, b, c] = s.battlefield as [number, number, number];
    s = act(s, { type: 'manual.attach', seat: 0, objectId: a, to: b }).state;
    const direct = apply(s, { type: 'manual.attach', seat: 0, objectId: b, to: a });
    expect(direct.error).toBe('attachment would create a cycle');
    expect(direct.state).toEqual(s);
    s = act(s, { type: 'manual.attach', seat: 0, objectId: b, to: c }).state;
    const indirect = apply(s, { type: 'manual.attach', seat: 0, objectId: c, to: a });
    expect(indirect.error).toBe('attachment would create a cycle');
    expect(indirect.state).toEqual(s);
    s = act(s, { type: 'manual.attach', seat: 0, objectId: a, to: null }).state;
    expect(s.objects[a]!.attachedTo).toBeNull();
    expect(s.battlefield).toHaveLength(3);
  });

  it('records the host on the view and clears on detach', () => {
    const r = start(twoPlayerConfig(deck([[FOREST, 20], [TEST_BEAR, 20]]), deck([[MOUNTAIN, 40]])));
    let s = place(r.state, 0, 'Test Bear');
    s = place(s, 0, 'Forest');
    const bear = findOnBattlefield(s, 'Test Bear', 0)!;
    const forest = findOnBattlefield(s, 'Forest', 0)!;
    s = act(s, { type: 'manual.attach', seat: 0, objectId: forest, to: bear }).state;
    expect(s.objects[forest]!.attachedTo).toBe(bear);
    expect(objectView(s, forest).attachedTo).toBe(bear);
    s = act(s, { type: 'manual.attach', seat: 0, objectId: forest, to: null }).state;
    expect(s.objects[forest]!.attachedTo).toBeNull();
  });
});

describe('fromZone exile', () => {
  it('casts a spell from exile without passing through the hand', () => {
    const r = start(twoPlayerConfig(deck([[MOUNTAIN, 20], [TEST_BOLT, 20]]), deck([[FOREST, 40]]), { seed: 2 }));
    let s = place(r.state, 0, 'Mountain');
    const bolt = findInHand(s, 0, 'Test Bolt')!;
    s = act(s, { type: 'manual.moveCard', seat: 0, objectId: bolt, to: 'exile' }).state;
    const exiled = s.zones[0]!.exile[0]!;
    expect(s.zones[0]!.hand.includes(exiled)).toBe(false);
    const opt = s.pending!.kind === 'priority' ? s.pending!.options.find((o) => o.kind === 'cast' && o.objectId === exiled) : undefined;
    expect(opt).toMatchObject({ kind: 'cast', fromZone: 'exile', name: 'Test Bolt' });
    s = decide(s, { kind: 'cast', objectId: exiled }).state;
    expect(s.pending?.kind).toBe('targets');
    s = decide(s, { kind: 'targets', targets: [{ kind: 'player', seat: 1 }] }).state;
    expect(s.zones[0]!.hand.includes(exiled)).toBe(false);
    expect(s.zones[0]!.exile).toHaveLength(0);
    expect(s.stack).toHaveLength(1);
  });
});

describe('mill and Treasure', () => {
  it('mills N from the top into the graveyard in order', () => {
    const r = start(twoPlayerConfig(deck([[FOREST, 40]]), deck([[MOUNTAIN, 40]])));
    const top = [...r.state.zones[0]!.library.slice(0, 3)];
    const out = act(r.state, { type: 'manual.mill', seat: 0, player: 0, count: 3 });
    expect(out.state.zones[0]!.graveyard).toHaveLength(3);
    const names = top.map((id) => objectView(r.state, id).name);
    const gyNames = out.state.zones[0]!.graveyard.map((id) => objectView(out.state, id).name);
    expect(gyNames).toEqual(names);
    expect(out.steps.some((st) => st.event.type === 'milled')).toBe(true);
  });

  it('a Treasure token is a mana source the planner can tap', () => {
    const r = start(twoPlayerConfig(deck([[FOREST, 40]]), deck([[MOUNTAIN, 40]])));
    const out = act(r.state, { type: 'manual.createToken', seat: 0, token: TREASURE_TOKEN });
    const treasure = out.state.battlefield.find((id) => objectView(out.state, id).name === 'Treasure')!;
    expect(manaSources(out.state, 0).some((src) => src.objectId === treasure)).toBe(true);
    expect(planPayment(out.state, 0, parseManaCost('{1}'))).toEqual([treasure]);
  });
});

describe('resolveUnscripted', () => {
  it('refuses cancel — the spell already resolved', () => {
    const r = start(twoPlayerConfig(deck([[PLAINS, 20], [UNSCRIPTED_WRATH, 20]]), deck([[FOREST, 40]]), { seed: 2 }));
    let s = passUntil(lands(r.state, 0, 'Plains', 4), atStep(0, 'main1'));
    s = decide(s, { kind: 'cast', objectId: findInHand(s, 0, 'Unscripted Wrath')! }).state;
    s = passUntil(s, (x) => x.pending?.kind === 'resolveUnscripted');
    const p = s.pending!;
    expect(apply(s, { type: 'decide', seat: p.seat, decisionId: p.id, choice: { kind: 'cancel' } }).error).toMatch(/already resolved/);
  });
});
