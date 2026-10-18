import { afterEach, describe, expect, it, vi } from 'vitest';
import { createGame, fixtures, project, type GameEvent, type ObjectView, type PlayerView, type Viewer } from '@mtg-runner/engine';
import { AnimationQueue } from '../src/game/animationQueue';
import { NarrativeStore, narrativeDiagnostics, resolveFact } from '../src/game/narrative';
import type { ViewStep } from '../src/game/protocol';

const game = createGame({ seed: 42, format: 'freeform', defs: fixtures.ALL_FIXTURES,
  players: [{ name: 'Ana', deck: fixtures.RED_AGGRO }, { name: 'Beto', deck: fixtures.GREEN_STOMPY }] });
const viewFor = (viewer: Viewer = 0, turn = 1, active = 1): PlayerView => {
  const v = project(game.state, viewer);
  return { ...v, turn: { ...v.turn, number: turn, active } };
};
const own = project(game.state, 0).zones[0]!.hand[0] as ObjectView;
const other = project(game.state, 1).zones[1]!.hand[0] as ObjectView;
const draw = (card: ObjectView): GameEvent => ({ type: 'cardMoved', cardId: card.cardId,
  oldObjectId: null, newObjectId: card.objectId, from: 'library', to: 'hand', owner: card.owner,
  controller: card.controller, reason: 'draw' });
const step = (event: GameEvent, seq: number, view = viewFor()): ViewStep => ({ event, seq, view });
const facts = (store: NarrativeStore) => store.getSnapshot().turns.flatMap((t) => t.facts);
const life = (seat = 1): GameEvent => ({ type: 'lifeChanged', seat, delta: -2, life: 18, reason: 'manual' });
const cast: GameEvent = { type: 'spellCast', seat: 1, stackId: 1, objectId: 1, cardId: 1,
  name: 'Lightning Bolt', scripted: true, fromZone: 'hand', targets: [{ kind: 'player', seat: 0 }], x: 0 };
const damage: GameEvent = { type: 'damageDealt', source: null, target: { kind: 'player', seat: 0 },
  amount: 3, lifeAfter: 17, combat: true, deathtouch: false, lifelink: false };

afterEach(() => vi.useRealTimers());

describe('seat-visible facts', () => {
  it('names your draw but not an opponent draw from real project() views', () => {
    expect(resolveFact(draw(own), viewFor(), null)?.text).toContain(own.name);
    expect(resolveFact(draw(other), viewFor(), null)?.text).toBe('Beto compra uma carta');
    expect(resolveFact(draw(other), viewFor(1), null)?.text).toContain(other.name);
  });
  it('folds the draw of "Começar turno" into one line', () => {
    const store = new NarrativeStore();
    const steps = [step(draw(own), 1), step({ type: 'turnStarted', seat: 0, untapped: 6, drew: 1 }, 2)];
    store.prepare(steps, viewFor()); store.consume(steps);
    expect(facts(store).map((f) => f.text)).toEqual(['Ana começa o turno: desvira 6, compra 1']);
  });
  it('commander damage that took life is one line', () => {
    const store = new NarrativeStore();
    const v = viewFor();
    const cmd = v.zones[0]!.hand[0] as ObjectView;
    const views = { ...v, players: v.players.map((p) => (p.seat === 0 ? { ...p, commanders: [cmd.cardId] } : p)) };
    const steps = [
      step({ type: 'commanderDamageChanged', seat: 1, cardId: cmd.cardId, delta: 7, total: 7, life: { before: 38, after: 31 } }, 1, views),
      step({ type: 'lifeChanged', seat: 1, delta: -7, life: 31, reason: 'manual' }, 2, views),
    ];
    store.prepare(steps, views); store.consume(steps);
    expect(facts(store).map((f) => f.text)).toEqual([`${cmd.name} causa 7 de dano de comandante a Beto (38 → 31)`]);
  });
  it('rejects a previous god projection for normal-seat lookup', () => {
    const publicView = viewFor();
    const hiddenId = other.objectId;
    const text = resolveFact({ type: 'attached', objectId: hiddenId, to: null }, publicView, viewFor('god'))?.text;
    expect(text).not.toContain(other.name);
    expect(resolveFact(draw(other), publicView, viewFor('god'))?.text).toBe('Beto compra uma carta');
  });
  it('does not retroactively identify an earlier hidden draw', () => {
    const store = new NarrativeStore();
    const hidden = step(draw(other), 1);
    store.prepare([hidden], viewFor()); store.consume([hidden]);
    const v = viewFor();
    const revealed = { ...v, zones: v.zones.map((z, i) => i === 1 ? { ...z, hand: [other] } : z) };
    const reveal = step({ type: 'revealed', by: 1, objectIds: [other.objectId], to: 'all', until: 'endOfTurn' }, 2, revealed);
    store.prepare([reveal], revealed); store.consume([reveal]);
    expect(facts(store)[0]!.text).toBe('Beto compra uma carta');
    expect(facts(store)[1]!.text).toContain(other.name);
    expect(facts(store)[1]!.text).toContain('Beto revelou');
  });
  it('records what a whole-hand reveal showed, for the reveal gallery', () => {
    const v = viewFor();
    const hand = project(game.state, 1).zones[1]!.hand as ObjectView[];
    const shown = { ...v, zones: v.zones.map((z, i) => (i === 1 ? { ...z, hand } : z)) };
    const line = resolveFact({ type: 'revealed', by: 1, objectIds: hand.map((c) => c.objectId), to: 'all', until: 'endOfTurn' }, shown, null);
    expect(line?.text.startsWith('Beto revelou a mão: ')).toBe(true);
    expect(line?.reveal).toMatchObject({ by: 1, hidden: 0, to: 'all', until: 'endOfTurn', wholeHand: true });
    expect(line?.reveal?.cards.map((c) => c.name)).toEqual(hand.map((c) => c.name));
    expect(line?.reveal?.cards.every((c) => c.zone === 'hand')).toBe(true);
  });
  it('says to whom a private reveal went, and keeps unseen cards as a count', () => {
    const e: GameEvent = { type: 'revealed', by: 0, objectIds: [own.objectId], to: [1], until: 'endOfTurn' };
    const mine = resolveFact(e, viewFor(0), null);
    expect(mine?.text).toBe(`Ana revelou a Beto: ${own.name}`);
    const unseen = resolveFact(e, viewFor(1), null);
    expect(unseen?.text).toBe('Ana revelou 1 carta a você');
    expect(unseen?.reveal).toMatchObject({ cards: [], hidden: 1, to: [1] });
  });
  it('uses the previous safe view for a token that ceased to exist', () => {
    const token = { ...own, objectId: 999, zone: 'battlefield', name: 'Goblin', isToken: true };
    const before = { ...viewFor(), battlefield: [token] };
    const e: GameEvent = { type: 'cardMoved', cardId: token.cardId, oldObjectId: 999, newObjectId: 1000,
      from: 'battlefield', to: 'graveyard', owner: 0, controller: 0, reason: 'sba', ceased: true };
    expect(resolveFact(e, viewFor(), before)?.text).toContain('Goblin deixa o campo e deixa de existir');
  });
  it('keeps a known public source name when several events separate its exit from damage', () => {
    const store = new NarrativeStore();
    const source = { ...own, objectId: 777, name: 'Goblin', zone: 'battlefield', controller: 0 };
    const publicView = { ...viewFor(), battlefield: [source] };
    const steps = [step(life(), 1, publicView), step(life(), 2), step(life(), 3),
      step({ ...damage, source: 777 }, 4)];
    store.prepare(steps, viewFor()); store.consume(steps);
    expect(facts(store).at(-1)?.text).toContain('Ana: Goblin causa');
  });
  it('describes attackers, defenders, blocking pairs and the damage source', () => {
    const attacker = { ...own, objectId: 500, name: 'Goblin', controller: 0 };
    const blocker = { ...other, objectId: 501, name: 'Bear', controller: 1 };
    const v = { ...viewFor(), battlefield: [attacker, blocker] };
    expect(resolveFact({ type: 'attackersDeclared', seat: 0, attackers: [{ objectId: 500, defender: 1 }] }, v, null)?.text)
      .toBe('Ana ataca: Goblin → Beto');
    expect(resolveFact({ type: 'blockersDeclared', seat: 1, blockers: [{ blocker: 501, attacker: 500 }] }, v, null)?.text)
      .toBe('Beto bloqueia: Bear → Goblin');
    expect(resolveFact({ ...damage, source: 500, target: { kind: 'object', objectId: 501 } }, v, null)?.text)
      .toContain('Ana: Goblin causa 3 de dano de combate a Bear');
  });
  it('archives card spans with oracle ids for hoverable names', () => {
    const line = resolveFact(draw(own), viewFor(), null);
    expect(line?.text).toContain(own.name);
    expect(line?.spans.some((s) => s.kind === 'card' && s.card.oracleId === own.oracleId && s.text === own.name)).toBe(true);
    const hidden = resolveFact(draw(other), viewFor(), null);
    expect(hidden?.text).toBe('Beto compra uma carta');
    expect(hidden?.spans.some((s) => s.kind === 'card')).toBe(false);
  });
  it('includes library-session cards only for the deciding viewer', () => {
    const v = viewFor();
    const revealed = { ...v, zones: v.zones.map((z, i) => i === 0 ? { ...z, libraryRevealed: [{ index: 0, card: own }] } : z) };
    const seen = resolveFact({ type: 'revealed', by: 0, objectIds: [own.objectId], to: [0], until: null }, revealed, null);
    expect(seen?.text).toContain('Ana revelou');
    expect(seen?.text).toContain(own.name);
    expect(resolveFact({ type: 'revealed', by: 0, objectIds: [own.objectId], to: [0], until: null }, viewFor(1), null)?.text)
      .not.toContain(own.name);
  });
  it('keeps automatic tap, priority and steps quiet, but records manual tap and papelão', () => {
    expect(resolveFact({ type: 'priorityPassed', seat: 0 }, viewFor(), null)).toBeNull();
    expect(resolveFact({ type: 'stepBegan', active: 1, step: 'main1' }, viewFor(), null)).toBeNull();
    expect(resolveFact({ type: 'tapped', objectId: own.objectId, tapped: true }, viewFor(), null)).toBeNull();
    expect(resolveFact({ type: 'tapped', objectId: own.objectId, tapped: true, manual: true }, viewFor(), null)?.text).toContain('manual');
    expect(resolveFact({ type: 'unscriptedResolved', controller: 1, stackId: 1, name: 'Mystery' }, viewFor(), null)?.text)
      .toBe('Beto: Mystery resolve sem automação. Resolva os efeitos manualmente');
  });
  it('records named discard, search, token and manual moves without duplicate cast moves', () => {
    for (const reason of ['discard', 'search', 'manual'] as const) {
      expect(resolveFact({ ...draw(own) as Extract<GameEvent, { type: 'cardMoved' }>, reason, from: 'hand' }, viewFor(), null)?.text).toContain(own.name);
    }
    expect(resolveFact({ ...draw(own) as Extract<GameEvent, { type: 'cardMoved' }>, reason: 'token', from: null }, viewFor(), null)?.text).toContain('cria o token');
    expect(resolveFact({ ...draw(own) as Extract<GameEvent, { type: 'cardMoved' }>, reason: 'cast' }, viewFor(), null)).toBeNull();
  });
});

describe('narrative archive and playback', () => {
  it('publishes only consumed facts, including silent headers and flush, exactly once', () => {
    vi.useFakeTimers();
    const store = new NarrativeStore();
    const q = new AnimationQueue();
    q.onConsume((steps) => store.consume(steps));
    const steps = [step({ type: 'turnBegan', turn: 1, active: 1 }, 1),
      { event: { type: 'stepBegan', active: 1, step: 'draw' } as GameEvent, seq: 2 },
      step(draw(other), 3), step({ type: 'turnBegan', turn: 2, active: 0 }, 4, viewFor(0, 2, 0)),
      step(life(0), 5, viewFor(0, 2, 0))];
    store.prepare(steps, viewFor(0, 2, 0));
    expect(facts(store)).toHaveLength(0);
    q.push(steps, null);
    expect(facts(store)).toHaveLength(0);
    vi.advanceTimersByTime(300);
    expect(facts(store)).toHaveLength(1);
    expect(store.getSnapshot().turns).toHaveLength(1);
    q.flush(); q.flush();
    expect(facts(store)).toHaveLength(2);
    expect(facts(store).map((f) => f.turn)).toEqual([1, 2]);
    expect(store.getSnapshot().turns[0]!.complete).toBe(true);
    expect(store.getSnapshot().raw).toHaveLength(5);
  });
  it('preserves the whole game after thousands of events while bounding diagnostics', () => {
    const store = new NarrativeStore();
    const steps = [step({ type: 'gameStarted', players: 2, format: 'freeform' }, 0, viewFor(0, 0, 0))];
    for (let i = 1; i <= 1600; i++) steps.push(step(life(), i, viewFor(0, Math.ceil(i / 10), 1)));
    store.prepare(steps, steps.at(-1)!.view!); store.consume(steps);
    expect(facts(store)).toHaveLength(1601);
    expect(store.getSnapshot().turns[0]!.number).toBe(0);
    expect(store.getSnapshot().raw).toHaveLength(200);
    expect(narrativeDiagnostics(store.getSnapshot())).toHaveLength(40);
    expect(facts(store)[1]!.turn).toBe(1);
  });
  it('flushes a large burst without losing names from intermediate views', () => {
    const store = new NarrativeStore();
    const q = new AnimationQueue(); q.onConsume((s) => store.consume(s));
    const steps = [step(draw(own), 1), ...Array.from({ length: 85 }, (_, i) => step(life(), i + 2, viewFor(0, 2, 1)))];
    store.prepare(steps, viewFor(0, 2, 1));
    q.push(steps, null);
    q.flush();
    expect(facts(store)).toHaveLength(86);
    expect(facts(store)[0]!.text).toContain(own.name);
    expect(q.getSnapshot().queued).toBe(0);
  });
  it('keeps archives separate when switching seats or god view', () => {
    const store = new NarrativeStore();
    const normal = step(draw(other), 1);
    store.prepare([normal], viewFor()); store.consume([normal]);
    store.select('god');
    const god = step(draw(other), 2, viewFor('god'));
    store.prepare([god], viewFor('god')); store.consume([god]);
    expect(facts(store)[0]!.text).toContain(other.name);
    expect(store.snapshotFor(0).turns[0]!.facts[0]!.text).toBe('Beto compra uma carta');
    expect(narrativeDiagnostics(store.snapshotFor(0)).join('\n')).not.toContain(other.name);
    store.select(0); store.replace(viewFor(), true);
    expect(facts(store).some((f) => f.kind === 'gap')).toBe(true);
    expect(facts(store).map((f) => f.text).join('\n')).not.toContain(other.name);
  });
  it('marks rewound facts and cancels unplayed ones; repeated actions get new identities', () => {
    const store = new NarrativeStore();
    const steps = [step(life(), 1), step(life(), 2), step(life(), 3)];
    store.prepare(steps, viewFor()); store.consume(steps.slice(0, 2));
    const priorId = facts(store)[1]!.id;
    store.rewind(2, 0); store.consume(steps.slice(2));
    expect(facts(store).filter((f) => f.kind === 'lifeChanged')).toHaveLength(2);
    expect(facts(store)[0]!.undone).toBeUndefined();
    expect(facts(store)[1]!.undone).toBe(true);
    store.replace(viewFor());
    const replayed = step(life(), 4);
    store.prepare([replayed], viewFor()); store.consume([replayed]);
    expect(facts(store).at(-1)?.undone).toBeUndefined();
    expect(facts(store).at(-1)?.id).not.toBe(priorId);
  });
  it('retains facts on reconnect, documents gaps and resets only for a new game', () => {
    const store = new NarrativeStore(); const s = step(life(), 1);
    store.prepare([s], viewFor()); store.consume([s]);
    store.replace(viewFor(0, 4, 1), true);
    expect(facts(store)[0]!.text).toContain('vida');
    expect(facts(store).at(-1)?.kind).toBe('gap');
    store.reset(0);
    expect(store.getSnapshot().turns).toEqual([]);
  });
  it('preserves an unpainted valid prefix when the host rewinds ahead of the board', () => {
    const store = new NarrativeStore();
    const steps = [step(life(), 1), step(life(), 2), step(life(), 3)];
    store.prepare(steps, viewFor()); store.consume(steps.slice(0, 1));
    store.rewind(3, 0);
    expect(facts(store).filter((f) => f.kind === 'lifeChanged')).toHaveLength(2);
    expect(facts(store).some((f) => f.undone)).toBe(false);
    store.consume(steps.slice(2));
    expect(facts(store).filter((f) => f.kind === 'lifeChanged')).toHaveLength(2);
  });
  it('keeps public elimination metadata across fast-forward and drops undone eliminations', () => {
    const store = new NarrativeStore();
    const steps = [step(life(), 1), step({ type: 'playerLost', seat: 1, reason: 'life', removedObjectIds: [] }, 2)];
    store.prepare(steps, viewFor()); store.consume(steps);
    expect(store.getFalls()).toEqual([{ seat: 1, turn: 1, reason: 'life' }]);
    store.rewind(2, 0);
    expect(store.getFalls()).toEqual([]);
    const replay = step({ type: 'playerLost', seat: 1, reason: 'concede', removedObjectIds: [] }, 3);
    store.prepare([replay], viewFor()); store.consume([replay]);
    expect(store.getFalls()).toEqual([{ seat: 1, turn: 1, reason: 'concede' }]);
  });
  it('isolates a restored host sequence so rewind cannot undo the previous archive', () => {
    const store = new NarrativeStore();
    const before = [step(life(), 100), step(life(), 101)];
    store.prepare(before, viewFor()); store.consume(before);
    store.replace(viewFor(), true);
    const restored = [step(life(), 0), step(life(), 1)];
    store.prepare(restored, viewFor()); store.consume(restored);
    store.rewind(1, 0);
    const changes = facts(store).filter((f) => f.kind === 'lifeChanged');
    expect(changes.map((f) => !!f.undone)).toEqual([false, false, false, true]);
    expect(changes.map((f) => f.epoch)).toEqual([0, 0, 1, 1]);
  });
});
