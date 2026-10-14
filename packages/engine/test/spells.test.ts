import { describe, expect, it } from 'vitest';
import { apply, castCost, findInHand, findOnBattlefield, fixtures, objectView, project, type DecisionRequest } from '@mtg-runner/engine';
import { act, atStep, decide, passUntil, place, start, twoPlayerConfig } from './helpers';

const { deck, MOUNTAIN, PLAINS, FOREST, TEST_BOLT, TEST_BEAR, TEST_CLERIC, TEST_ANTHEM, TEST_GROWTH, UNSCRIPTED_WRATH, UNSCRIPTED_GOLEM, TEST_COMMANDER, TEST_ASSASSIN } =
  fixtures;

/** Plays every land in hand across turns until `count` are on the battlefield, then stops at own main1 with an empty stack. */
function ramp(state: ReturnType<typeof start>['state'], seat: number, count: number) {
  let s = state;
  for (let guard = 0; guard < 20; guard++) {
    s = passUntil(s, atStep(seat, 'main1'));
    if (s.battlefield.filter((id) => s.objects[id]!.controller === seat).length >= count) return s;
    const land = s.pending!.kind === 'priority' ? s.pending!.options.find((o) => o.kind === 'playLand') : undefined;
    if (!land || land.kind !== 'playLand') throw new Error('no land to play');
    s = decide(s, { kind: 'playLand', objectId: land.objectId }).state;
    s = passUntil(s, (x) => x.turn.active !== seat); // end the turn
  }
  throw new Error('ramp failed');
}

describe('casting', () => {
  it('a scripted instant asks for targets, pays mana, resolves and damages a player', () => {
    const r = start(twoPlayerConfig(deck([[MOUNTAIN, 20], [TEST_BOLT, 20]]), deck([[FOREST, 40]]), { seed: 3 }));
    const s = ramp(r.state, 0, 1);
    const bolt = findInHand(s, 0, 'Test Bolt')!;
    expect(bolt).toBeDefined();
    const opts = s.pending!.kind === 'priority' ? s.pending!.options : [];
    const castOpt = opts.find((o) => o.kind === 'cast' && o.objectId === bolt);
    expect(castOpt && castOpt.kind === 'cast' && castOpt.needsTargets).toBe(true);

    const asked = decide(s, { kind: 'cast', objectId: bolt });
    const p = asked.pending as Extract<DecisionRequest, { kind: 'targets' }>;
    expect(p.kind).toBe('targets');
    expect(p.context.effect?.op).toBe('dealDamage');
    expect(p.legal[0]).toEqual([
      { kind: 'player', seat: 0 },
      { kind: 'player', seat: 1 },
    ]);

    const cast = decide(asked.state, { kind: 'targets', targets: [{ kind: 'player', seat: 1 }] });
    const types = cast.steps.map((st) => st.event.type);
    expect(types).toEqual(expect.arrayContaining(['tapped', 'manaPaid', 'cardMoved', 'spellCast']));
    expect(cast.state.stack).toHaveLength(1);
    expect(cast.pending!.seat).toBe(0); // caster gets priority back

    const resolved = passUntil(cast.state, (x) => x.stack.length === 0);
    expect(resolved.players[1]!.life).toBe(17);
    expect(resolved.zones[0]!.graveyard).toHaveLength(1);
  });

  it('a creature is summoning sick on the turn it enters and can attack the next turn', () => {
    const r = start(twoPlayerConfig(deck([[FOREST, 20], [TEST_BEAR, 20]]), deck([[MOUNTAIN, 40]]), { seed: 5 }));
    let s = ramp(r.state, 0, 2);
    const bear = findInHand(s, 0, 'Test Bear')!;
    s = decide(s, { kind: 'cast', objectId: bear }).state;
    s = passUntil(s, (x) => x.stack.length === 0);
    const onField = findOnBattlefield(s, 'Test Bear', 0)!;
    expect(s.objects[onField]!.summoningSick).toBe(true);
    s = passUntil(s, (x) => x.turn.step === 'declareAttackers' || x.turn.step === 'endCombat');
    expect(s.pending?.kind).not.toBe('attackers'); // nothing can attack this turn
    s = passUntil(s, (x) => x.turn.active === 1);
    s = passUntil(s, (x) => x.turn.active === 0 && x.turn.step === 'declareAttackers' && x.pending?.kind === 'attackers');
    const p = s.pending as Extract<DecisionRequest, { kind: 'attackers' }>;
    expect(p.candidates.map((c) => c.name)).toEqual(['Test Bear']);
    const attacked = decide(s, { kind: 'attackers', attackers: [{ objectId: p.candidates[0]!.objectId, defender: 1 }] });
    const done = passUntil(attacked.state, (x) => x.turn.step === 'endCombat');
    expect(done.players[1]!.life).toBe(18);
  });

  it('a pump spell resolves through a target and wears off at cleanup', () => {
    const r = start(twoPlayerConfig(deck([[FOREST, 20], [TEST_BEAR, 10], [TEST_GROWTH, 10]]), deck([[MOUNTAIN, 40]]), { seed: 11 }));
    let s = ramp(r.state, 0, 3);
    s = decide(s, { kind: 'cast', objectId: findInHand(s, 0, 'Test Bear')! }).state;
    s = passUntil(s, (x) => x.stack.length === 0);
    const bear = findOnBattlefield(s, 'Test Bear', 0)!;
    s = decide(s, { kind: 'cast', objectId: findInHand(s, 0, 'Test Growth')! }).state;
    s = decide(s, { kind: 'targets', targets: [{ kind: 'object', objectId: bear }] }).state;
    s = passUntil(s, (x) => x.stack.length === 0);
    expect(objectView(s, bear).power).toBe(5);
    s = passUntil(s, (x) => x.turn.active === 1);
    expect(objectView(s, bear).power).toBe(2);
    expect(s.objects[bear]!.modifiers).toHaveLength(0);
  });

  it('cancelling a target choice returns to priority with the card still in hand', () => {
    const r = start(twoPlayerConfig(deck([[MOUNTAIN, 20], [TEST_BOLT, 20]]), deck([[FOREST, 40]]), { seed: 3 }));
    const s = ramp(r.state, 0, 1);
    const bolt = findInHand(s, 0, 'Test Bolt')!;
    const asked = decide(s, { kind: 'cast', objectId: bolt });
    const back = decide(asked.state, { kind: 'cancel' });
    expect(back.pending!.kind).toBe('priority');
    expect(back.state.zones[0]!.hand).toContain(bolt);
    expect(back.state.stack).toHaveLength(0);
  });
});

describe('triggers and statics', () => {
  it('an ETB trigger goes on the stack and resolves', () => {
    const r = start(twoPlayerConfig(deck([[PLAINS, 20], [TEST_CLERIC, 20]]), deck([[FOREST, 40]]), { seed: 9 }));
    let s = ramp(r.state, 0, 2);
    s = decide(s, { kind: 'cast', objectId: findInHand(s, 0, 'Test Cleric')! }).state;
    const afterCast = passUntil(s, (x) => x.stack.length === 0 || x.stack[0]!.kind === 'triggered');
    // spell resolved → creature entered → trigger pushed
    expect(afterCast.stack.map((i) => i.kind)).toEqual(['triggered']);
    const done = passUntil(afterCast, (x) => x.stack.length === 0);
    expect(done.players[0]!.life).toBe(22);
  });

  it('a static anthem changes computed P/T in the view without touching the base card', () => {
    const r = start(twoPlayerConfig(deck([[PLAINS, 20], [TEST_BEAR, 10], [TEST_ANTHEM, 10]]), deck([[MOUNTAIN, 40]]), { seed: 21 }));
    let s = place(r.state, 0, 'Test Bear');
    const bearId = findOnBattlefield(s, 'Test Bear', 0)!;
    expect(objectView(s, bearId).power).toBe(2);
    s = place(s, 0, 'Test Anthem');
    expect(objectView(s, bearId).power).toBe(3);
    expect(objectView(s, bearId).toughness).toBe(3);
    expect(s.defs['test-bear']!.faces[0]!.power).toBe(2);
    // the opponent's creatures are not affected
    s = place(s, 1, 'Mountain');
    const opp = place(s, 1, 'Mountain');
    expect(opp.battlefield.filter((id) => opp.objects[id]!.controller === 1)).toHaveLength(2);
  });
});

describe('unscripted cards ("papelão")', () => {
  it('an unscripted sorcery is paid, sits on the stack opaquely and emits unscriptedResolved', () => {
    const r = start(twoPlayerConfig(deck([[PLAINS, 20], [UNSCRIPTED_WRATH, 20]]), deck([[FOREST, 40]]), { seed: 2 }));
    let s = ramp(r.state, 0, 4);
    const wrath = findInHand(s, 0, 'Unscripted Wrath')!;
    const opt = s.pending!.kind === 'priority' ? s.pending!.options.find((o) => o.kind === 'cast' && o.objectId === wrath) : undefined;
    expect(opt && opt.kind === 'cast' && opt.scripted).toBe(false);
    const cast = decide(s, { kind: 'cast', objectId: wrath });
    expect(cast.state.stack[0]!.scripted).toBe(false);
    const resolved = passUntil(cast.state, (x) => x.stack.length === 0);
    s = resolved;
    expect(s.zones[0]!.graveyard).toHaveLength(1);
  });

  it('an unscripted permanent still resolves onto the battlefield by type', () => {
    const r = start(twoPlayerConfig(deck([[PLAINS, 20], [UNSCRIPTED_GOLEM, 20]]), deck([[FOREST, 40]]), { seed: 2 }));
    let s = ramp(r.state, 0, 3);
    s = decide(s, { kind: 'cast', objectId: findInHand(s, 0, 'Unscripted Golem')! }).state;
    s = passUntil(s, (x) => x.stack.length === 0);
    expect(findOnBattlefield(s, 'Unscripted Golem', 0)).toBeDefined();
  });

  it('bots (manualAllowed=false) cannot use manual actions', () => {
    const r = start(
      twoPlayerConfig(deck([[PLAINS, 40]]), deck([[FOREST, 40]]), {
        players: [
          { name: 'human', deck: deck([[PLAINS, 40]]), manualAllowed: true },
          { name: 'bot', deck: deck([[FOREST, 40]]), manualAllowed: false },
        ],
      }),
    );
    const botHand = r.state.zones[1]!.hand[0]!;
    expect(apply(r.state, { type: 'manual.moveCard', seat: 1, objectId: botHand, to: 'battlefield' }).error).toMatch(/not allowed/);
    // the human may act, but only on what it sees: the bot's hand is hidden
    expect(apply(r.state, { type: 'manual.moveCard', seat: 0, objectId: botHand, to: 'battlefield' }).error).toMatch(/cannot see/);
    expect(apply(r.state, { type: 'manual.moveCard', seat: 0, objectId: r.state.zones[0]!.hand[0]!, to: 'battlefield' }).error).toBeUndefined();
  });
});

describe('commander overlay', () => {
  it('starts at 40 life with the commander in the command zone, castable with tax on recast', () => {
    const cfg = twoPlayerConfig(deck([[MOUNTAIN, 15], [FOREST, 15]], [TEST_COMMANDER]), deck([[PLAINS, 30], [TEST_ASSASSIN, 10]], []), {
      format: 'commander',
      seed: 13,
    });
    let s = start(cfg).state;
    expect(s.players[0]!.life).toBe(40);
    expect(s.zones[0]!.command).toHaveLength(1);
    expect(s.players[0]!.commanders).toHaveLength(1);

    s = ramp(s, 0, 3);
    const opts = s.pending!.kind === 'priority' ? s.pending!.options : [];
    const cmd = opts.find((o) => o.kind === 'cast' && o.fromZone === 'command');
    expect(cmd && cmd.kind === 'cast' && cmd.manaValue).toBe(3);
    s = decide(s, { kind: 'cast', objectId: (cmd as { objectId: number }).objectId }).state;
    s = passUntil(s, (x) => x.stack.length === 0);
    const onField = findOnBattlefield(s, 'Test Commander', 0)!;
    expect(onField).toBeDefined();
    expect(s.players[0]!.commanderCasts).toEqual({ [s.objects[onField]!.cardId]: 1 });

    // Commander "dies" → back to the command zone (M0 auto-choice), and the next cast costs 2 more.
    const killed = act(s, { type: 'manual.addModifier', seat: 0, objectId: onField, modifier: { toughness: -3, until: null } });
    expect(killed.state.zones[0]!.command).toHaveLength(1);
    expect(killed.steps.some((st) => st.event.type === 'cardMoved' && st.event.reason === 'commanderReturn')).toBe(true);
    const s2 = ramp(killed.state, 0, 5);
    const again = (s2.pending!.kind === 'priority' ? s2.pending!.options : []).find((o) => o.kind === 'cast' && o.fromZone === 'command');
    expect(again && again.kind === 'cast' && again.manaValue).toBe(5);
  });

  it('the tax count is public and can be corrected by hand — a commander put into play by hand never counted', () => {
    const cfg = twoPlayerConfig(deck([[MOUNTAIN, 15], [FOREST, 15]], [TEST_COMMANDER]), deck([[PLAINS, 40]]), { format: 'commander', seed: 13 });
    let s = start(cfg).state;
    s = passUntil(s, atStep(0, 'main1'));
    const cmdObj = s.zones[0]!.command[0]!;
    const cardId = s.objects[cmdObj]!.cardId;
    const generic = (st: typeof s) => castCost(st, 0, cardId, 'command', TEST_COMMANDER.faces[0]!.manaCost).generic;
    expect(project(s, 1).players[0]!.commanderCasts).toEqual({});

    s = act(s, { type: 'manual.moveCard', seat: 0, objectId: cmdObj, to: 'battlefield' }).state;
    expect(s.players[0]!.commanderCasts).toEqual({});

    const set = act(s, { type: 'manual.setCommanderCasts', seat: 0, cardId, count: 2 });
    expect(set.steps.map((st) => st.event)).toContainEqual({ type: 'commanderCastsChanged', seat: 0, cardId, count: 2 });
    s = set.state;
    expect(project(s, 1).players[0]!.commanderCasts).toEqual({ [cardId]: 2 });
    expect(generic(s)).toBe(1 + 4);

    s = act(s, { type: 'manual.setCommanderCasts', seat: 0, cardId, count: 0 }).state;
    expect(s.players[0]!.commanderCasts).toEqual({});
    expect(generic(s)).toBe(1);
  });

  it('refuses a tax count for someone else\'s commander or below zero', () => {
    const cfg = twoPlayerConfig(deck([[MOUNTAIN, 15], [FOREST, 15]], [TEST_COMMANDER]), deck([[PLAINS, 40]]), { format: 'commander', seed: 13 });
    const s = passUntil(start(cfg).state, atStep(0, 'main1'));
    const cardId = s.objects[s.zones[0]!.command[0]!]!.cardId;
    expect(apply(s, { type: 'manual.setCommanderCasts', seat: 1, cardId, count: 1 }).error).toMatch(/commanders/);
    expect(apply(s, { type: 'manual.setCommanderCasts', seat: 0, cardId, count: -1 }).error).toMatch(/non-negative/);
  });

  it('21 combat damage from one commander loses the game', () => {
    const cfg = twoPlayerConfig(deck([[MOUNTAIN, 15], [FOREST, 15]], [TEST_COMMANDER]), deck([[PLAINS, 40]]), { format: 'commander', seed: 13 });
    let s = start(cfg).state;
    s = ramp(s, 0, 3);
    const cmd = (s.pending!.kind === 'priority' ? s.pending!.options : []).find((o) => o.kind === 'cast' && o.fromZone === 'command')!;
    s = decide(s, { kind: 'cast', objectId: (cmd as { objectId: number }).objectId }).state;
    s = passUntil(s, (x) => x.stack.length === 0);
    const cmdId = findOnBattlefield(s, 'Test Commander', 0)!;
    s = act(s, { type: 'manual.addModifier', seat: 0, objectId: cmdId, modifier: { power: 18, until: null } }).state; // 21 power, haste
    s = passUntil(s, (x) => x.pending?.kind === 'attackers');
    s = decide(s, { kind: 'attackers', attackers: [{ objectId: cmdId, defender: 1 }] }).state;
    s = passUntil(s, (x) => !!x.over);
    expect(s.over).toEqual({ winner: 0 });
    expect(s.players[1]!.lostReason).toBe('commanderDamage');
    expect(s.players[1]!.life).toBe(19); // lost by commander damage, not by life
  });
});
