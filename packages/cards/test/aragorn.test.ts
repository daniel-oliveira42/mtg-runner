/**
 * The Aragorn deck's cards through the engine, built from the bundle in git
 * (F6): the king taking the crown and locking blockers, and the monarch and
 * Human pieces around him (ADR-039).
 */
import { describe, expect, it } from 'vitest';
import { decide, passUntil, toAttackers } from '../../engine/test/helpers';
import { apply, objectView, type DecisionRequest, type GameState } from '@mtg-runner/engine';
import { cast, deckCards, deckGame, nextTurn, onField, put } from './deckGame';

const real = deckCards('aragorn');
const game = (cards: string[], opponent: string[] = ['Plains']): GameState => deckGame(real, cards, opponent);
const settle = (s: GameState) => passUntil(s, (x) => x.stack.length === 0 && x.triggerBatches.length === 0 && x.pending?.kind === 'priority', 200);
const priority = (s: GameState) => s.pending as Extract<DecisionRequest, { kind: 'priority' }>;

describe('Aragorn, King of Gondor', () => {
  it('becomes the monarch on entering, and as monarch no creature can block his attack', () => {
    let s = game(['Aragorn, King of Gondor', 'Island'], ['Coppercoat Vanguard', 'Plains']);
    s = settle(put(s, 0, 'Aragorn, King of Gondor', 'battlefield'));
    expect(s.designations.monarch).toBe(0);
    s = put(s, 1, 'Coppercoat Vanguard', 'battlefield');
    s = nextTurn(s);
    const life = s.players[1]!.life;
    s = toAttackers(s, 0);
    s = decide(s, { kind: 'attackers', attackers: [{ objectId: onField(s, 'Aragorn, King of Gondor')[0]!, defender: 1 }] }).state;
    s = passUntil(s, (x) => x.pending?.kind === 'blockers' || x.turn.step === 'main2', 50);
    if (s.pending?.kind === 'blockers') {
      const p = s.pending as Extract<DecisionRequest, { kind: 'blockers' }>;
      const vanguard = onField(s, 'Coppercoat Vanguard')[0]!;
      // the engine refuses the block
      const r = apply(s, { type: 'decide', seat: p.seat, decisionId: p.id, choice: { kind: 'blockers', blockers: [{ blocker: vanguard, attacker: onField(s, 'Aragorn, King of Gondor')[0]! }] } });
      expect(r.error).toBeDefined();
      s = decide(s, { kind: 'blockers', blockers: [] }).state;
    }
    s = passUntil(s, (x) => x.turn.step === 'main2', 50);
    expect(s.players[1]!.life).toBe(life - 4);
    expect(s.players[0]!.life).toBeGreaterThan(0);
  });
});

describe('the pieces, on real cards', () => {
  it('Court of Grace makes an Angel while you are the monarch', () => {
    let s = game(['Court of Grace', 'Plains']);
    s = settle(put(s, 0, 'Court of Grace', 'battlefield'));
    expect(s.designations.monarch).toBe(0);
    s = passUntil(s, (x) => x.turn.active === 0 && x.turn.number > 1 && x.turn.step === 'draw', 200);
    expect(onField(s, 'Angel')).toHaveLength(1);
    expect(onField(s, 'Spirit')).toHaveLength(0);
  });

  it('Counterspell counters a spell on the stack', () => {
    let s = game(['Counterspell', 'Increasing Devotion', 'Island', 'Plains']);
    for (let i = 0; i < 5; i++) s = put(s, 0, 'Plains', 'battlefield');
    s = put(put(s, 0, 'Island', 'battlefield'), 0, 'Island', 'battlefield');
    s = put(put(s, 0, 'Increasing Devotion', 'hand'), 0, 'Counterspell', 'hand');
    s = cast(s, 'Increasing Devotion');
    const devotion = s.stack[0]!.objectId!;
    s = cast(s, 'Counterspell');
    s = settle(decide(s, { kind: 'targets', targets: [{ kind: 'object', objectId: devotion }] }).state);
    expect(onField(s, 'Human')).toHaveLength(0);
    expect(s.zones[0]!.graveyard.map((id) => objectView(s, id).name)).toEqual(expect.arrayContaining(['Counterspell', 'Increasing Devotion']));
  });

  it("Boromir, Gondor's Hope looks at six and can take a Human", () => {
    let s = game(["Boromir, Gondor's Hope", 'Coppercoat Vanguard', 'Island']);
    s = put(s, 0, "Boromir, Gondor's Hope", 'battlefield');
    s = passUntil(s, (x) => x.pending?.kind === 'librarySearch' || (x.stack.length === 0 && x.pending?.kind === 'priority'), 10);
    const p = s.pending as Extract<DecisionRequest, { kind: 'librarySearch' }>;
    expect(p.kind).toBe('librarySearch');
    expect(p.cards).toHaveLength(6);
    expect(p.candidates.every((id) => ['Coppercoat Vanguard', "Boromir, Gondor's Hope"].includes(objectView(s, id).name))).toBe(true);
  });

  it('Adeline makes a Human attacking each opponent and has power equal to your creatures', () => {
    let s = game(['Adeline, Resplendent Cathar', 'Plains']);
    s = put(s, 0, 'Adeline, Resplendent Cathar', 'battlefield');
    const adeline = onField(s, 'Adeline, Resplendent Cathar')[0]!;
    expect([objectView(s, adeline).power, objectView(s, adeline).toughness]).toEqual([1, 4]);
    s = nextTurn(s);
    s = toAttackers(s, 0);
    s = decide(s, { kind: 'attackers', attackers: [{ objectId: adeline, defender: 1 }] }).state;
    s = passUntil(s, (x) => onField(x, 'Human').length === 1 && x.stack.length === 0, 20);
    expect(s.objects[onField(s, 'Human')[0]!]!.attacking).toBe(1);
    expect(objectView(s, adeline).power).toBe(2);
  });

  it('Weathered Wayfarer is only offered while an opponent has more lands', () => {
    let s = game(['Weathered Wayfarer', 'Plains'], ['Plains']);
    s = put(put(s, 0, 'Weathered Wayfarer', 'battlefield'), 0, 'Plains', 'battlefield');
    s = nextTurn(s);
    const wayfarer = onField(s, 'Weathered Wayfarer')[0]!;
    const offered = (x: GameState) => priority(x).options.some((o) => o.kind === 'activate' && o.objectId === wayfarer);
    const lands = (x: GameState, seat: number) => x.battlefield.filter((id) => x.objects[id]!.controller === seat && objectView(x, id).types.includes('Land')).length;
    expect(lands(s, 1)).toBeLessThanOrEqual(lands(s, 0));
    expect(offered(s)).toBe(false);
    for (let i = lands(s, 1); i <= lands(s, 0); i++) s = put(s, 1, 'Plains', 'battlefield');
    expect(lands(s, 1)).toBeGreaterThan(lands(s, 0));
    expect(offered(s)).toBe(true);
  });

  it('Generous Gift gives the Elephant to the controller of what it destroyed', () => {
    let s = game(['Generous Gift', 'Plains'], ['Court of Grace', 'Plains']);
    for (let i = 0; i < 3; i++) s = put(s, 0, 'Plains', 'battlefield');
    s = put(put(s, 1, 'Court of Grace', 'battlefield'), 0, 'Generous Gift', 'hand');
    s = cast(s, 'Generous Gift');
    s = settle(decide(s, { kind: 'targets', targets: [{ kind: 'object', objectId: onField(s, 'Court of Grace')[0]! }] }).state);
    expect(onField(s, 'Court of Grace')).toHaveLength(0);
    const elephant = onField(s, 'Elephant')[0]!;
    expect(s.objects[elephant]!.controller).toBe(1);
  });
});

describe('modal spells (ADR-042)', () => {
  const modes = (s: GameState) => s.pending as Extract<DecisionRequest, { kind: 'chooseModes' }>;
  const charm = (cards: string[] = [], opponent: string[] = ['Plains']) => {
    let s = game(['Boros Charm', 'Mountain', 'Plains', ...cards], opponent);
    s = put(put(s, 0, 'Mountain', 'battlefield'), 0, 'Plains', 'battlefield');
    return put(s, 0, 'Boros Charm', 'hand');
  };

  it('Boros Charm asks which mode — double strike only with a creature to target — and deals 4 to a player', () => {
    let s = cast(charm(), 'Boros Charm');
    expect(modes(s).modes.map((m) => m.legal)).toEqual([true, true, false]);
    const life = s.players[1]!.life;
    s = decide(s, { kind: 'chooseModes', modes: [0] }).state;
    s = settle(decide(s, { kind: 'targets', targets: [{ kind: 'player', seat: 1 }] }).state);
    expect(s.players[1]!.life).toBe(life - 4);
  });

  it('Boros Charm makes your permanents indestructible, or gives a creature double strike', () => {
    let s = put(charm(['Selfless Squire']), 0, 'Selfless Squire', 'battlefield');
    const squire = onField(s, 'Selfless Squire')[0]!;
    s = settle(decide(cast(s, 'Boros Charm'), { kind: 'chooseModes', modes: [1] }).state);
    expect(objectView(s, squire).keywords).toContain('indestructible');
    expect(objectView(s, onField(s, 'Plains')[0]!).keywords).toContain('indestructible');

    s = put(charm(['Selfless Squire']), 0, 'Selfless Squire', 'battlefield');
    const target = onField(s, 'Selfless Squire')[0]!;
    s = cast(s, 'Boros Charm');
    expect(modes(s).modes[2]!.legal).toBe(true);
    s = decide(s, { kind: 'chooseModes', modes: [2] }).state;
    s = settle(decide(s, { kind: 'targets', targets: [{ kind: 'object', objectId: target }] }).state);
    expect(objectView(s, target).keywords).toContain('double strike');
  });
});
