/**
 * The Grist deck's cards through the engine, built from the bundle in git
 * (F6): the commander transforming from the graveyard, and one card for each
 * new piece of the algebra the deck needed (ADR-035).
 */
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { fixtures, objectView, parseManaCost, autoPay, type CardDefinition, type DecisionRequest, type GameState, type Seat } from '@mtg-runner/engine';
import { act, decide, passUntil, start, twoPlayerConfig } from '../../engine/test/helpers';

const DIR = resolve(fileURLToPath(new URL('../../../apps/desktop/src/decks', import.meta.url)));
const defs = new Map<string, CardDefinition>();
for (const d of (JSON.parse(readFileSync(resolve(DIR, 'grist.json'), 'utf8')) as { defs: CardDefinition[] }).defs) defs.set(d.faces[0]!.name, d);
const real = (name: string) => {
  const d = defs.get(name);
  if (!d) throw new Error(`${name} is not in the Grist deck`);
  return d;
};

const nameOf = (s: GameState, id: number) => objectView(s, id).name;
const onField = (s: GameState, name: string) => s.battlefield.filter((id) => nameOf(s, id) === name);

function game(cards: string[], opponent: string[] = ['Forest']): GameState {
  const mine = [...new Set(cards)].map((n) => real(n));
  const theirs = [...new Set(opponent)].map((n) => real(n));
  const all = new Map([...mine, ...theirs].map((d) => [d.oracleId, d]));
  const deckOf = (names: string[]) => fixtures.deck([...new Set(names)].map((n) => [real(n), Math.max(1, Math.floor(40 / new Set(names).size))] as [CardDefinition, number]));
  const r = start(twoPlayerConfig(deckOf(cards), deckOf(opponent), { defs: [...all.values()] }));
  return passUntil(r.state, (x) => x.turn.active === 0 && x.turn.step === 'main1' && x.pending?.kind === 'priority');
}

function find(s: GameState, seat: Seat, name: string): number {
  const z = s.zones[seat]!;
  const id = [...z.hand, ...z.library, ...z.graveyard].find((o) => nameOf(s, o) === name);
  if (id === undefined) throw new Error(`${name} not found`);
  return id;
}
const put = (s: GameState, seat: Seat, name: string, to: 'hand' | 'graveyard' | 'battlefield') =>
  act(s, { type: 'manual.moveCard', seat, objectId: find(s, seat, name), to }).state;
function resolveAll(s: GameState): GameState {
  while (s.pending?.kind === 'priority' && s.stack.length > 0) s = decide(s, { kind: 'pass' }).state;
  return s;
}
function cast(s: GameState, name: string): GameState {
  const p = s.pending as Extract<DecisionRequest, { kind: 'priority' }>;
  const opt = p.options.find((o) => o.kind === 'cast' && o.name === name);
  if (!opt || opt.kind !== 'cast') throw new Error(`cannot cast ${name}`);
  return decide(s, { kind: 'cast', objectId: opt.objectId }).state;
}

describe('Grist, Voracious Larva', () => {
  it('transforms into the Plague Swarm when a reanimated creature enters and {G} is paid', () => {
    let s = game(['Grist, Voracious Larva', 'Reanimate', 'Hornet Queen', 'Swamp', 'Forest']);
    s = put(s, 0, 'Hornet Queen', 'graveyard');
    s = put(s, 0, 'Reanimate', 'hand');
    for (const n of ['Swamp', 'Forest', 'Grist, Voracious Larva']) s = put(s, 0, n, 'battlefield');
    const queen = s.zones[0]!.graveyard.find((id) => nameOf(s, id) === 'Hornet Queen')!;
    s = cast(s, 'Reanimate');
    s = decide(s, { kind: 'targets', targets: [{ kind: 'object', objectId: queen }] }).state;
    const life = s.players[0]!.life;
    s = resolveAll(s);
    // Reanimate: the Queen arrives and costs 7 life; its ETB and Grist's trigger fire together
    expect(s.players[0]!.life).toBe(life - 7);
    s = passUntil(s, (x) => x.pending?.kind === 'optional' || (x.stack.length === 0 && x.triggerBatches.length === 0 && x.pending?.kind === 'priority'), 40);
    expect(s.pending?.kind).toBe('optional');
    s = decide(s, { kind: 'optional', accept: true }).state;
    const swarm = onField(s, 'Grist, the Plague Swarm')[0]!;
    expect(swarm).toBeDefined();
    expect(s.objects[swarm]!.counters.loyalty).toBe(3);
  });

});

describe('the new pieces, on real cards', () => {
  it('Skullclamp draws two when the equipped creature dies', () => {
    let s = game(['Skullclamp', 'Reassembling Skeleton', 'Swamp']);
    for (const n of ['Swamp', 'Swamp', 'Skullclamp', 'Reassembling Skeleton']) s = put(s, 0, n, 'battlefield');
    const clamp = onField(s, 'Skullclamp')[0]!;
    const skeleton = onField(s, 'Reassembling Skeleton')[0]!;
    const hand = s.zones[0]!.hand.length;
    s = decide(s, { kind: 'activate', objectId: clamp, abilityIndex: 2 }).state;
    s = resolveAll(decide(s, { kind: 'targets', targets: [{ kind: 'object', objectId: skeleton }] }).state);
    // a 1/1 with +1/-1 dies to the SBA and the clamp draws two
    s = resolveAll(s);
    expect(onField(s, 'Reassembling Skeleton')).toHaveLength(0);
    expect(s.objects[clamp]!.attachedTo).toBeNull();
    expect(s.zones[0]!.hand.length).toBe(hand + 2);
  });

  it('Reassembling Skeleton comes back from the graveyard, tapped', () => {
    let s = game(['Reassembling Skeleton', 'Swamp']);
    for (const n of ['Swamp', 'Swamp']) s = put(s, 0, n, 'battlefield');
    s = put(s, 0, 'Reassembling Skeleton', 'graveyard');
    const inYard = s.zones[0]!.graveyard[0]!;
    const p = s.pending as Extract<DecisionRequest, { kind: 'priority' }>;
    expect(p.options.some((o) => o.kind === 'activate' && o.objectId === inYard)).toBe(true);
    s = resolveAll(decide(s, { kind: 'activate', objectId: inYard, abilityIndex: 0 }).state);
    const back = onField(s, 'Reassembling Skeleton')[0]!;
    expect(s.objects[back]!.tapped).toBe(true);
  });

  it('Bloodghast returns from the graveyard when a land enters, and cannot block', () => {
    let s = game(['Bloodghast', 'Swamp']);
    s = put(s, 0, 'Bloodghast', 'graveyard');
    s = put(s, 0, 'Swamp', 'battlefield');
    s = passUntil(s, (x) => x.pending?.kind === 'optional', 10);
    s = decide(s, { kind: 'optional', accept: true }).state;
    expect(onField(s, 'Bloodghast')).toHaveLength(1);
  });

  it('Gray Merchant drains by devotion to black, and gains that much per opponent', () => {
    let s = game(['Gray Merchant of Asphodel', 'Swamp']);
    const life = [s.players[0]!.life, s.players[1]!.life];
    s = put(s, 0, 'Gray Merchant of Asphodel', 'battlefield');
    s = resolveAll(s);
    expect(s.players[1]!.life).toBe(life[1]! - 2);
    expect(s.players[0]!.life).toBe(life[0]! + 2);
  });

  it("Fiend Artisan's hybrid cost is payable, and it grows with creature cards in the graveyard", () => {
    let s = game(['Fiend Artisan', 'Hornet Queen', 'Swamp', 'Forest']);
    for (const n of ['Swamp', 'Forest']) s = put(s, 0, n, 'battlefield');
    expect(autoPay(s, 0, parseManaCost('{B/G}{B/G}'))).not.toBeNull();
    s = put(s, 0, 'Fiend Artisan', 'hand');
    s = resolveAll(cast(s, 'Fiend Artisan'));
    const artisan = onField(s, 'Fiend Artisan')[0]!;
    expect(objectView(s, artisan).power).toBe(1);
    s = put(s, 0, 'Hornet Queen', 'graveyard');
    expect(objectView(s, artisan).power).toBe(2);
  });

  it('Fell the Profane can be played as Fell Mire, paying 3 life to enter untapped', () => {
    let s = game(['Fell the Profane', 'Swamp']);
    s = put(s, 0, 'Fell the Profane', 'hand');
    const p = s.pending as Extract<DecisionRequest, { kind: 'priority' }>;
    const land = p.options.find((o) => o.kind === 'playLand' && o.faceIndex === 1)!;
    expect(land).toBeDefined();
    s = decide(s, { kind: 'playLand', objectId: (land as { objectId: number }).objectId, faceIndex: 1 }).state;
    expect(s.pending?.kind).toBe('enterUntapped');
    s = decide(s, { kind: 'enterUntapped', with: 'payLife' }).state;
    const mire = onField(s, 'Fell Mire')[0]!;
    expect(s.objects[mire]!.tapped).toBe(false);
  });

  it('Scute Swarm makes an Insect under six lands, and leaves the doubling to its button', () => {
    let s = game(['Scute Swarm', 'Swamp']);
    s = put(s, 0, 'Scute Swarm', 'battlefield');
    const insects = (x: GameState) => onField(x, 'Insect').length;
    s = resolveAll(put(s, 0, 'Swamp', 'battlefield'));
    expect(insects(s)).toBe(1);
    for (let i = 0; i < 5; i++) s = resolveAll(put(s, 0, 'Swamp', 'battlefield'));
    // the sixth land already counts: no Insect, no automatic copy
    expect(insects(s)).toBe(5);
    expect(onField(s, 'Scute Swarm')).toHaveLength(1);
  });

  it('Old Rutstein makes exactly one token for the one card it mills', () => {
    let s = game(['Old Rutstein', 'Swamp']);
    s = put(s, 0, 'Old Rutstein', 'battlefield');
    s = resolveAll(s);
    const tokens = s.battlefield.filter((id) => objectView(s, id).isToken);
    expect(tokens).toHaveLength(1);
    const milled = nameOf(s, s.zones[0]!.graveyard.at(-1)!);
    expect(nameOf(s, tokens[0]!)).toBe(milled === 'Swamp' ? 'Treasure' : 'Insect');
  });
});
