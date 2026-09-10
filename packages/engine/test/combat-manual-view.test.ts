import { describe, expect, it } from 'vitest';
import { fixtures, objectView, project, type DecisionRequest, type GameState } from '@mtg-runner/engine';
import { act, decide, passUntil, start, twoPlayerConfig } from './helpers';

const { deck, MOUNTAIN, FOREST, SWAMP, PLAINS, TEST_BEAR, TEST_ASSASSIN, TEST_VAMPIRE, TEST_ANGEL, TEST_RAIDER } = fixtures;

/** Manually sets up a board: each seat gets the given creatures directly on the battlefield (via manual moves from hand). */
function board(state: GameState, seat: number, names: string[]): GameState {
  let s = state;
  for (const name of names) {
    const id = s.zones[seat]!.hand.find((o) => objectView(s, o).name === name);
    if (!id) throw new Error(`${name} not in hand of seat ${seat}`);
    s = act(s, { type: 'manual.moveCard', seat, objectId: id, to: 'battlefield' }).state;
  }
  return s;
}

function toAttackers(state: GameState, seat: number): GameState {
  return passUntil(state, (x) => x.turn.active === seat && x.pending?.kind === 'attackers');
}

describe('combat', () => {
  it('deathtouch kills a blocker with one damage; lifelink gains life', () => {
    const r = start(twoPlayerConfig(deck([[TEST_ASSASSIN, 20], [TEST_VAMPIRE, 20]]), deck([[TEST_BEAR, 40]]), { seed: 4 }));
    let s = board(r.state, 0, ['Test Assassin', 'Test Vampire']);
    s = board(s, 1, ['Test Bear']);
    // summoning sickness clears at the next untap of seat 0
    s = passUntil(s, (x) => x.turn.active === 1);
    s = toAttackers(s, 0);
    const p = s.pending as Extract<DecisionRequest, { kind: 'attackers' }>;
    const assassin = p.candidates.find((c) => c.name === 'Test Assassin')!.objectId;
    const vampire = p.candidates.find((c) => c.name === 'Test Vampire')!.objectId;
    s = decide(s, { kind: 'attackers', attackers: [{ objectId: assassin, defender: 1 }, { objectId: vampire, defender: 1 }] }).state;
    s = passUntil(s, (x) => x.pending?.kind === 'blockers');
    const b = s.pending as Extract<DecisionRequest, { kind: 'blockers' }>;
    const bear = b.candidates[0]!.objectId;
    s = decide(s, { kind: 'blockers', blockers: [{ blocker: bear, attacker: assassin }] }).state;
    s = passUntil(s, (x) => x.turn.step === 'endCombat');
    expect(s.objects[bear]).toBeUndefined(); // 1 deathtouch damage killed the 2/2
    expect(s.zones[1]!.graveyard).toHaveLength(1);
    expect(s.objects[assassin]).toBeUndefined(); // the bear's 2 damage killed the 1/1 too
    expect(s.players[1]!.life).toBe(18); // unblocked vampire
    expect(s.players[0]!.life).toBe(22); // lifelink
  });

  it('a flyer can only be blocked by flying or reach', () => {
    const r = start(twoPlayerConfig(deck([[TEST_ANGEL, 40]]), deck([[TEST_BEAR, 40]]), { seed: 4 }));
    let s = board(r.state, 0, ['Test Angel']);
    s = board(s, 1, ['Test Bear']);
    s = passUntil(s, (x) => x.turn.active === 1);
    s = toAttackers(s, 0);
    const angel = (s.pending as Extract<DecisionRequest, { kind: 'attackers' }>).candidates[0]!.objectId;
    s = decide(s, { kind: 'attackers', attackers: [{ objectId: angel, defender: 1 }] }).state;
    expect(s.objects[angel]!.tapped).toBe(false); // vigilance
    s = passUntil(s, (x) => x.turn.step === 'endCombat');
    expect(s.players[1]!.life).toBe(16); // bear could not block, no blockers decision was asked
  });

  it('haste attacks the turn it enters; lethal damage ends the game', () => {
    const r = start(twoPlayerConfig(deck([[TEST_RAIDER, 40]]), deck([[FOREST, 40]]), { seed: 4, startingLife: 2 }));
    let s = board(r.state, 0, ['Test Raider']);
    s = toAttackers(s, 0);
    const raider = (s.pending as Extract<DecisionRequest, { kind: 'attackers' }>).candidates[0]!.objectId;
    s = decide(s, { kind: 'attackers', attackers: [{ objectId: raider, defender: 1 }] }).state;
    s = passUntil(s, (x) => !!x.over);
    expect(s.over).toEqual({ winner: 0 });
    expect(s.pending).toBeNull();
  });
});

describe('manual actions', () => {
  it('manual moves, life, counters, tapping and modifiers all go through the engine as events', () => {
    const r = start(twoPlayerConfig(deck([[TEST_BEAR, 40]]), deck([[MOUNTAIN, 40]])));
    const bearInHand = r.state.zones[0]!.hand[0]!;
    const moved = act(r.state, { type: 'manual.moveCard', seat: 0, objectId: bearInHand, to: 'battlefield' });
    const ev = moved.steps[0]!.event;
    expect(ev.type === 'cardMoved' && ev.reason === 'manual' && ev.manual).toBe(true);
    const bear = moved.state.battlefield[0]!;
    expect(moved.pending!.id).not.toBe(r.pending!.id); // reissued under a new id

    let s = act(moved.state, { type: 'manual.adjustLife', seat: 0, player: 1, delta: -5 }).state;
    expect(s.players[1]!.life).toBe(15);
    s = act(s, { type: 'manual.setCounters', seat: 0, objectId: bear, counter: '+1/+1', count: 2 }).state;
    expect(objectView(s, bear).power).toBe(4);
    s = act(s, { type: 'manual.tap', seat: 0, objectId: bear, tapped: true }).state;
    expect(s.objects[bear]!.tapped).toBe(true);
    const mod = act(s, { type: 'manual.addModifier', seat: 0, objectId: bear, modifier: { keywords: ['flying'], flags: ['cantAttack'], until: null, note: 'unscripted aura' } });
    s = mod.state;
    expect(objectView(s, bear).keywords).toContain('flying');
    const modifierId = s.objects[bear]!.modifiers[0]!.id;
    s = act(s, { type: 'manual.removeModifier', seat: 0, objectId: bear, modifierId }).state;
    expect(objectView(s, bear).keywords).not.toContain('flying');
  });

  it('a manual token is a real object with a CardId and a definition', () => {
    const r = start(twoPlayerConfig(deck([[PLAINS, 40]]), deck([[SWAMP, 40]])));
    const s = act(r.state, {
      type: 'manual.createToken',
      seat: 0,
      token: { name: 'Soldier', colors: ['W'], types: ['Creature'], subtypes: ['Soldier'], power: 1, toughness: 1, keywords: [] },
    }).state;
    const token = s.battlefield[0]!;
    const v = objectView(s, token);
    expect(v.isToken).toBe(true);
    expect(v.power).toBe(1);
    expect(s.defs[v.oracleId]).toBeDefined();
    // tokens cease to exist when they leave the battlefield
    const gone = act(s, { type: 'manual.moveCard', seat: 0, objectId: token, to: 'graveyard' });
    const ev = gone.steps[0]!.event;
    expect(ev.type === 'cardMoved' && ev.ceased).toBe(true);
    expect(gone.state.zones[0]!.graveyard).toHaveLength(0);
  });
});

describe('view projection', () => {
  it('hides other hands and library contents, but not counts; god sees everything', () => {
    const r = start(twoPlayerConfig(deck([[PLAINS, 40]]), deck([[SWAMP, 40]])));
    const v0 = project(r.state, 0);
    expect(v0.zones[0]!.hand.every((c) => !('hidden' in c))).toBe(true);
    expect(v0.zones[1]!.hand.every((c) => 'hidden' in c)).toBe(true);
    expect(v0.zones[1]!.hand).toHaveLength(7);
    expect(v0.zones[1]!.librarySize).toBe(33);
    expect(v0.zones[1]!.libraryRevealed).toHaveLength(0);
    expect(Object.keys(v0.defs)).toEqual(['plains']); // no leak of the opponent's card pool
    const god = project(r.state, 'god');
    expect(god.zones[1]!.hand.every((c) => !('hidden' in c))).toBe(true);
    expect(god.zones[1]!.libraryRevealed).toHaveLength(33);
  });

  it('pending options are only visible to the deciding seat', () => {
    const r = start(twoPlayerConfig(deck([[PLAINS, 40]]), deck([[SWAMP, 40]])));
    const mine = project(r.state, 0).pending!;
    const theirs = project(r.state, 1).pending!;
    expect('options' in mine).toBe(true);
    expect('options' in theirs).toBe(false);
    expect(theirs).toEqual({ id: r.pending!.id, seat: 0, kind: 'priority' });
  });

  it('a reveal is a dynamic grant that expires at end of turn', () => {
    const r = start(twoPlayerConfig(deck([[PLAINS, 40]]), deck([[SWAMP, 40]])));
    const secret = r.state.zones[1]!.hand[0]!;
    let s = act(r.state, { type: 'manual.reveal', seat: 1, objectIds: [secret], to: [0], until: 'endOfTurn' }).state;
    const shown = project(s, 0).zones[1]!.hand.find((c) => c.objectId === secret)!;
    expect('hidden' in shown).toBe(false);
    s = passUntil(s, (x) => x.turn.active === 1);
    const hidden = project(s, 0).zones[1]!.hand.find((c) => c.objectId === secret)!;
    expect('hidden' in hidden).toBe(true);
  });
});
