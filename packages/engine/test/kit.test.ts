/**
 * The EDHPlay kit (ADR-029): what four friends do with the cards by hand —
 * shuffle, search, look at the top, reveal, count poison, hold the crown, roll
 * a die, copy a card, exile face down, let someone play a card, untap
 * everything, fight again, keep an emblem. Every gesture is a `manual.*`
 * action through the engine; the hidden ones only reach the seat allowed to see.
 */
import { describe, expect, it } from 'vitest';
import { act, decide, mono, multiplayerConfig, passUntil, place, start, twoPlayerConfig } from './helpers';
import {
  apply,
  copiedOracleId,
  fixtures,
  tokenArtIdOf,
  objectView,
  project,
  type DecisionRequest,
  type GameState,
  type HiddenCard,
  type ObjectView,
  type Seat,
} from '@mtg-runner/engine';

const { deck, FOREST, MOUNTAIN, PLAINS, TEST_ANGEL, TEST_BEAR, TEST_RAIDER } = fixtures;

const pendingOf = <K extends DecisionRequest['kind']>(s: GameState, kind: K) => {
  expect(s.pending?.kind).toBe(kind);
  return s.pending as Extract<DecisionRequest, { kind: K }>;
};
const nameOf = (s: GameState, id: number) => objectView(s, id).name;
const onField = (s: GameState, name: string) => s.battlefield.filter((id) => nameOf(s, id) === name);

/** Three distinct cards on top of seat 0's library, in a known order. */
function stacked(): GameState {
  const r = start(twoPlayerConfig(deck([[TEST_BEAR, 1], [TEST_ANGEL, 1], [TEST_RAIDER, 1], [FOREST, 37]]), mono(MOUNTAIN)));
  let s = r.state;
  for (const name of ['Test Raider', 'Test Angel', 'Test Bear']) {
    const id = [...s.zones[0]!.hand, ...s.zones[0]!.library].find((o) => nameOf(s, o) === name)!;
    s = act(fixtures.showTo(s, 0, id), { type: 'manual.moveCard', seat: 0, objectId: id, to: 'library', position: 'top' }).state;
  }
  return s; // top: Bear, Angel, Raider
}

describe('manual.shuffle', () => {
  it('reorders the library with the game RNG and forgets what was revealed in it', () => {
    let s = stacked();
    s = act(s, { type: 'manual.revealTop', seat: 0, count: 1 }).state;
    expect(project(s, 1).zones[0]!.libraryRevealed).toHaveLength(1);
    const before = [...s.zones[0]!.library];

    const r = act(s, { type: 'manual.shuffle', seat: 0, player: 0 });
    expect(r.steps.some((st) => st.event.type === 'libraryShuffled')).toBe(true);
    expect(new Set(r.state.zones[0]!.library)).toEqual(new Set(before));
    expect(r.state.zones[0]!.library).not.toEqual(before);
    expect(project(r.state, 1).zones[0]!.libraryRevealed).toEqual([]);

    // same seed, same shuffle
    expect(act(s, { type: 'manual.shuffle', seat: 0, player: 0 }).state.zones[0]!.library).toEqual(r.state.zones[0]!.library);
  });
});

describe('manual.searchLibrary', () => {
  it('shows the whole library to the searcher only, and puts the priority decision back afterwards', () => {
    const s0 = stacked();
    const priorityId = s0.pending!.id;
    const opened = act(s0, { type: 'manual.searchLibrary', seat: 0 });
    // the table renders the LAST EVENT's state, so the grant must already be in it
    expect(project(opened.steps.at(-1)!.state, 0).zones[0]!.libraryRevealed).toHaveLength(s0.zones[0]!.library.length);
    const s = opened.state;
    const p = pendingOf(s, 'librarySearch');
    expect(p.cards).toEqual(s.zones[0]!.library);
    expect(project(s, 0).zones[0]!.libraryRevealed).toHaveLength(s.zones[0]!.library.length);
    expect(project(s, 1).zones[0]!.libraryRevealed).toEqual([]);
    expect(project(s, 1).pending).toEqual({ id: p.id, seat: 0, kind: 'librarySearch' });

    const after = decide(s, { kind: 'librarySearch', picks: [], shuffle: false }).state;
    expect(after.pending?.kind).toBe('priority');
    expect(after.pending!.id).not.toBe(priorityId);
    expect(after.zones[0]!.library).toEqual(s0.zones[0]!.library);
    expect(project(after, 0).zones[0]!.libraryRevealed).toEqual([]);
  });

  it('moves picks to their zones, shuffles, then puts the "top" picks on top', () => {
    const s = act(stacked(), { type: 'manual.searchLibrary', seat: 0 }).state;
    const lib = s.zones[0]!.library;
    const raider = lib.find((id) => nameOf(s, id) === 'Test Raider')!;
    const angel = lib.find((id) => nameOf(s, id) === 'Test Angel')!;
    const forest = lib.find((id) => nameOf(s, id) === 'Forest')!;

    const r = decide(s, {
      kind: 'librarySearch',
      picks: [
        { objectId: raider, to: 'hand' },
        { objectId: forest, to: 'battlefield', tapped: true },
        { objectId: angel, to: 'top' },
      ],
      shuffle: true,
    });
    const after = r.state;
    expect(after.zones[0]!.hand.some((id) => nameOf(after, id) === 'Test Raider')).toBe(true);
    const f = onField(after, 'Forest')[0]!;
    expect(after.objects[f]!.tapped).toBe(true);
    expect(nameOf(after, after.zones[0]!.library[0]!)).toBe('Test Angel');
    const types = r.steps.map((st) => st.event.type);
    expect(types.indexOf('librarySearched')).toBeLessThan(types.indexOf('libraryShuffled'));
  });

  it('refuses a second session while one is open, and a pick that is not a candidate', () => {
    const s = act(stacked(), { type: 'manual.searchLibrary', seat: 0 }).state;
    expect(() => act(s, { type: 'manual.searchLibrary', seat: 0 })).toThrow();
    const handCard = s.zones[0]!.hand[0]!;
    expect(() => decide(s, { kind: 'librarySearch', picks: [{ objectId: handCard, to: 'hand' }], shuffle: false })).toThrow();
  });
});

describe('manual.lookTop — look, scry, surveil', () => {
  it('puts each card where it was told, keeping the given order on top', () => {
    const s = act(stacked(), { type: 'manual.lookTop', seat: 0, count: 3 }).state;
    const p = pendingOf(s, 'arrangeTop');
    expect(p.cards.map((id) => nameOf(s, id))).toEqual(['Test Bear', 'Test Angel', 'Test Raider']);
    expect(project(s, 0).zones[0]!.libraryRevealed.map((x) => x.index)).toEqual([0, 1, 2]);
    expect(project(s, 1).zones[0]!.libraryRevealed).toEqual([]);

    const [bear, angel, raider] = p.cards as [number, number, number];
    expect(() => decide(s, { kind: 'arrangeTop', placements: [{ objectId: bear, to: 'top' }] })).toThrow();
    const after = decide(s, {
      kind: 'arrangeTop',
      placements: [
        { objectId: raider, to: 'top' },
        { objectId: bear, to: 'bottom' },
        { objectId: angel, to: 'graveyard' },
      ],
    }).state;
    const lib = after.zones[0]!.library;
    expect(nameOf(after, lib[0]!)).toBe('Test Raider');
    expect(nameOf(after, lib.at(-1)!)).toBe('Test Bear');
    expect(after.zones[0]!.graveyard.map((id) => nameOf(after, id))).toEqual(['Test Angel']);
    expect(after.pending?.kind).toBe('priority');
  });
});

describe('reveals', () => {
  it('manual.revealTop shows the top to everyone', () => {
    const s = act(stacked(), { type: 'manual.revealTop', seat: 0, count: 2 }).state;
    expect(project(s, 1).zones[0]!.libraryRevealed.map((x) => x.card.name)).toEqual(['Test Bear', 'Test Angel']);
  });

  it('manual.revealHand shows only the revealing seat its own hand — nobody reveals someone else\'s', () => {
    const r = start(multiplayerConfig([mono(FOREST), mono(MOUNTAIN), mono(PLAINS)]));
    const s = act(r.state, { type: 'manual.revealHand', seat: 1, to: [2] }).state;
    const hidden = (v: (ObjectView | HiddenCard)[]) => v.every((c) => 'hidden' in c);
    expect(hidden(project(s, 2).zones[1]!.hand)).toBe(false);
    expect(hidden(project(s, 0).zones[1]!.hand)).toBe(true);
    expect(hidden(project(s, 2).zones[0]!.hand)).toBe(true);
  });

  it('every manual reveal names who revealed', () => {
    const revealedBy = (r: ReturnType<typeof act>) =>
      r.steps.flatMap((st) => (st.event.type === 'revealed' ? [st.event.by] : []));
    const r = start(multiplayerConfig([mono(FOREST), mono(MOUNTAIN), mono(PLAINS)]));
    const card = r.state.zones[2]!.hand[0]!;
    expect(revealedBy(act(r.state, { type: 'manual.revealHand', seat: 1, to: 'all' }))).toEqual([1]);
    expect(revealedBy(act(r.state, { type: 'manual.reveal', seat: 2, objectIds: [card], to: [0], until: 'endOfTurn' }))).toEqual([2]);
    expect(revealedBy(act(stacked(), { type: 'manual.revealTop', seat: 0, count: 1 }))).toEqual([0]);
  });
});

describe('player counters and designations', () => {
  it('ten poison counters lose the game (CR 704.5c)', () => {
    const r = start(multiplayerConfig([mono(FOREST), mono(MOUNTAIN), mono(PLAINS)]));
    let s = act(r.state, { type: 'manual.setPlayerCounter', seat: 0, player: 1, counter: 'poison', count: 9 }).state;
    expect(s.players[1]!.lost).toBe(false);
    expect(project(s, 2).players[1]!.counters).toEqual({ poison: 9 });
    s = act(s, { type: 'manual.setPlayerCounter', seat: 0, player: 1, counter: 'poison', count: 10 }).state;
    expect(s.players[1]!.lost).toBe(true);
  });

  it('the monarchy goes to the active player when the monarch leaves', () => {
    const r = start(multiplayerConfig([mono(FOREST), mono(MOUNTAIN), mono(PLAINS)]));
    let s = act(r.state, { type: 'manual.setDesignation', seat: 0, designation: 'monarch', player: 2 }).state;
    expect(project(s, 1).designations.monarch).toBe(2);
    s = act(s, { type: 'concede', seat: 2 }).state;
    expect(s.designations.monarch).toBe(s.turn.active);
  });
});

describe('manual.roll', () => {
  it('rolls with the game RNG: deterministic, in range, and on the log', () => {
    const r = start(twoPlayerConfig(mono(FOREST), mono(MOUNTAIN)));
    const a = act(r.state, { type: 'manual.roll', seat: 0, sides: 20 });
    const b = act(r.state, { type: 'manual.roll', seat: 0, sides: 20 });
    const ev = a.steps.find((st) => st.event.type === 'dieRolled')!.event as { result: number };
    expect(ev.result).toBeGreaterThanOrEqual(1);
    expect(ev.result).toBeLessThanOrEqual(20);
    expect(b.steps.find((st) => st.event.type === 'dieRolled')!.event).toEqual(a.steps.find((st) => st.event.type === 'dieRolled')!.event);
    expect(() => act(r.state, { type: 'manual.roll', seat: 0, sides: 1 })).toThrow();
  });
});

describe('manual.copyToken', () => {
  it('copies the printed card, keywords included, and keeps where its art comes from', () => {
    const r = start(twoPlayerConfig(deck([[TEST_ANGEL, 1], [PLAINS, 39]]), mono(MOUNTAIN)));
    let s = place(r.state, 0, 'Test Angel');
    const angel = onField(s, 'Test Angel')[0]!;
    s = act(s, { type: 'manual.copyToken', seat: 0, objectId: angel, count: 2 }).state;
    const copies = onField(s, 'Test Angel').filter((id) => id !== angel);
    expect(copies).toHaveLength(2);
    const v = objectView(s, copies[0]!);
    expect(v.isToken).toBe(true);
    expect(v.keywords).toContain('flying');
    expect(v.power).toBe(4);
    expect(copiedOracleId(v.oracleId)).toBe(TEST_ANGEL.oracleId);
  });

  it('applies "except it\'s a 1/1 black and green Insect" to a card in the graveyard', () => {
    const r = start(twoPlayerConfig(deck([[TEST_ANGEL, 1], [PLAINS, 39]]), mono(MOUNTAIN)));
    let s = place(r.state, 0, 'Test Angel');
    s = act(s, { type: 'manual.moveCard', seat: 0, objectId: onField(s, 'Test Angel')[0]!, to: 'graveyard' }).state;
    const dead = s.zones[0]!.graveyard[0]!;
    s = act(s, {
      type: 'manual.copyToken',
      seat: 0,
      objectId: dead,
      overrides: { power: 1, toughness: 1, colors: ['B', 'G'], subtypes: ['Insect'] },
    }).state;
    const v = objectView(s, onField(s, 'Test Angel')[0]!);
    expect([v.power, v.toughness, v.subtypes]).toEqual([1, 1, ['Insect']]);
    expect(v.keywords).toContain('flying');
  });
});

describe('face down and "may play"', () => {
  function withExiledBear(): GameState {
    const r = start(twoPlayerConfig(deck([[TEST_BEAR, 1], [FOREST, 39]]), deck([[FOREST, 40]])));
    const s = r.state;
    const bear = [...s.zones[0]!.hand, ...s.zones[0]!.library].find((id) => nameOf(s, id) === 'Test Bear')!;
    return act(fixtures.showTo(s, 0, bear), { type: 'manual.moveCard', seat: 0, objectId: bear, to: 'exile', faceDown: true }).state;
  }

  it('a face-down exiled card is a placeholder for everyone but its owner', () => {
    const s = withExiledBear();
    expect('hidden' in project(s, 0).zones[0]!.exile[0]!).toBe(false);
    expect('hidden' in project(s, 1).zones[0]!.exile[0]!).toBe(true);
    const hand = s.zones[0]!.hand[0]!;
    expect(() => act(s, { type: 'manual.moveCard', seat: 0, objectId: hand, to: 'graveyard', faceDown: true })).toThrow();
  });

  it('granting another seat to play it lets that seat see it and cast it, until end of turn', () => {
    let s = withExiledBear();
    const bear = s.zones[0]!.exile[0]!;
    s = act(s, { type: 'manual.grantPlay', seat: 0, objectId: bear, to: 1, until: 'endOfTurn' }).state;
    expect('hidden' in project(s, 1).zones[0]!.exile[0]!).toBe(false);

    s = passUntil(s, (x) => x.turn.active === 1 && x.turn.step === 'main1' && x.pending?.kind === 'priority');
    // the grant ended in seat 0's cleanup
    expect(s.objects[bear]?.mayPlay).toBeUndefined();

    s = act(s, { type: 'manual.grantPlay', seat: 0, objectId: bear, to: 1, until: 'yourNextTurn' }).state;
    for (let i = 0; i < 3; i++) s = place(s, 1, 'Forest');
    const p = pendingOf(s, 'priority');
    const cast = p.options.find((o) => o.kind === 'cast' && o.objectId === bear);
    expect(cast).toBeDefined();
    s = decide(s, { kind: 'cast', objectId: bear }).state;
    s = passUntil(s, (x) => x.stack.length === 0);
    const onBoard = onField(s, 'Test Bear')[0]!;
    expect(s.objects[onBoard]!.controller).toBe(1);
    expect(s.cards[s.objects[onBoard]!.cardId]!.owner).toBe(0);
  });
});

describe('untap all, extra combat, emblems', () => {
  it('a manual emblem is a card on the table: art key, text, controller and counters survive serialization', () => {
    const r = start(multiplayerConfig([mono(FOREST), mono(MOUNTAIN), mono(PLAINS)]));
    const emblem = { name: 'Keeper Emblem', text: 'Remember.', artId: 'emblem:keeper:0' };
    let s = act(r.state, { type: 'manual.createEmblem', seat: 0, controller: 1, ...emblem }).state;
    const id = onField(s, 'Keeper Emblem')[0]!;
    expect(s.emblems).toEqual([]);
    s = act(s, { type: 'manual.adjustCounters', seat: 1, objectId: id, counter: 'level', delta: 2 }).state;
    const restored = JSON.parse(JSON.stringify(s)) as GameState;
    expect(objectView(restored, id)).toMatchObject({ name: 'Keeper Emblem', controller: 1, types: [], isToken: true, counters: { level: 2 } });
    const oracleId = restored.cards[restored.objects[id]!.cardId]!.oracleId;
    expect(restored.defs[oracleId]!.faces[0]).toMatchObject({ typeLine: 'Emblem', oracleText: 'Remember.' });
    expect(tokenArtIdOf(oracleId)).toBe('emblem:keeper:0');
    const copied = act(restored, { type: 'manual.copyToken', seat: 1, objectId: id }).state;
    const copy = onField(copied, 'Keeper Emblem').find((o) => o !== id)!;
    const copyId = copied.cards[copied.objects[copy]!.cardId]!.oracleId;
    expect(copied.defs[copyId]!.faces[0]).toMatchObject({ typeLine: 'Emblem', oracleText: 'Remember.' });
    expect(tokenArtIdOf(copiedOracleId(copyId)!)).toBe('emblem:keeper:0');
    expect(apply(restored, { type: 'manual.createEmblem', seat: 0, controller: 9 as Seat, ...emblem }).error).toContain('no such player');
  });
  it('manual.untapAll untaps only that player\'s permanents', () => {
    const r = start(twoPlayerConfig(mono(FOREST), mono(MOUNTAIN)));
    let s = place(place(r.state, 0, 'Forest'), 1, 'Mountain');
    for (const id of s.battlefield) s = act(s, { type: 'manual.tap', seat: 0, objectId: id, tapped: true }).state;
    s = act(s, { type: 'manual.untapAll', seat: 0, player: 0 }).state;
    expect(s.objects[onField(s, 'Forest')[0]!]!.tapped).toBe(false);
    expect(s.objects[onField(s, 'Mountain')[0]!]!.tapped).toBe(true);
  });

  it('manual.addCombat runs one more combat after this one ends', () => {
    const r = start(twoPlayerConfig(mono(FOREST), mono(MOUNTAIN)));
    let s = act(r.state, { type: 'manual.addCombat', seat: 0 }).state;
    const combats: string[] = [];
    let seen = s.turn.step;
    s = passUntil(s, (x) => {
      if (x.turn.step !== seen) {
        seen = x.turn.step;
        if (seen === 'beginCombat') combats.push('combat');
      }
      return x.turn.active === 0 && x.turn.step === 'main2';
    });
    expect(combats).toHaveLength(2);
    expect(s.turn.extraCombats).toBe(0);
  });

  it('a manual emblem leaves like any token, and with its player', () => {
    const r = start(multiplayerConfig([mono(FOREST), mono(MOUNTAIN), mono(PLAINS)]));
    let s = act(r.state, { type: 'manual.createEmblem', seat: 1, name: 'Super Nova', text: 'Whenever a creature dies…' }).state;
    s = act(s, { type: 'manual.createEmblem', seat: 2, name: 'Other', text: '' }).state;
    s = act(s, { type: 'manual.moveCard', seat: 2, objectId: onField(s, 'Other')[0]!, to: 'exile' }).state;
    expect(onField(s, 'Other')).toEqual([]);
    expect(onField(s, 'Super Nova')).toHaveLength(1);
    s = act(s, { type: 'concede', seat: 1 }).state;
    expect(onField(s, 'Super Nova')).toEqual([]);
  });
});

describe('bots never open a library session', () => {
  it('refuses manual.* for a bot seat, search included', () => {
    const r = start(twoPlayerConfig(mono(FOREST), mono(MOUNTAIN), { players: [{ name: 'A', deck: mono(FOREST), manualAllowed: false }, { name: 'B', deck: mono(MOUNTAIN) }] }));
    expect(() => act(r.state, { type: 'manual.searchLibrary', seat: 0 as Seat })).toThrow();
  });
});

describe('manual.transform', () => {
  it('turns a double-faced permanent over and back, and refuses a single-faced one', () => {
    const { TEST_SOLDIER_DFC: DFC, SWAMP } = fixtures;
    const r = start(twoPlayerConfig(deck([[DFC, 1], [TEST_BEAR, 1], [SWAMP, 38]]), mono(MOUNTAIN)));
    let s = place(place(r.state, 0, DFC.faces[0]!.name), 0, 'Test Bear');
    const larva = s.battlefield.find((id) => s.cards[s.objects[id]!.cardId]!.oracleId === DFC.oracleId)!;
    s = act(s, { type: 'manual.transform', seat: 0, objectId: larva }).state;
    expect(s.objects[larva]!.faceIndex).toBe(1);
    expect(nameOf(s, larva)).toBe(DFC.faces[1]!.name);
    s = act(s, { type: 'manual.transform', seat: 0, objectId: larva }).state;
    expect(s.objects[larva]!.faceIndex).toBe(0);
    const bear = onField(s, 'Test Bear')[0]!;
    expect(apply(s, { type: 'manual.transform', seat: 0, objectId: bear }).error).toBeDefined();
  });
});
