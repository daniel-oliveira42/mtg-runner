import { describe, expect, it } from 'vitest';
import type { GameEvent, MarkSpec, ObjectView, PlayerView, TableMark } from '@mtg-runner/engine';
import {
  bandOf,
  batchOutcome,
  dragSources,
  dropMovesAny,
  fieldSlotSelectors,
  isRepeatClick,
  markDropAlive,
  markDropsOnObject,
  markSpecs,
  markToggle,
  openSectionOf,
  sectionAfter,
  selectionMenu,
  transferSummary,
  zoneDrop,
  zoneDropForChip,
} from '../src/ui/tableGestures';

function card(objectId: number, extra: Partial<ObjectView> = {}): ObjectView {
  return {
    objectId,
    cardId: objectId,
    oracleId: `o${objectId}`,
    name: `Card ${objectId}`,
    owner: 0,
    controller: 0,
    zone: 'battlefield',
    tapped: false,
    summoningSick: false,
    damage: 0,
    counters: {},
    modifiers: [],
    types: ['Creature'],
    subtypes: [],
    keywords: [],
    power: 2,
    toughness: 2,
    manaValue: 2,
    isToken: false,
    scripted: false,
    attacking: null,
    blocking: [],
    attachedTo: null,
    faceIndex: 0,
    ...extra,
  };
}

function view(battlefield: ObjectView[], extra: Partial<PlayerView> = {}): PlayerView {
  const player = (seat: number) => ({
    seat,
    name: ['Ana', 'Bia', 'Caio', 'Duda'][seat]!,
    life: 40,
    lost: false,
    manualAllowed: true,
    landsPlayedThisTurn: 0,
    commanders: [],
    commanderDamage: {},
    commanderCasts: {},
    handSize: 0,
    librarySize: 10,
    manaSources: [],
    counters: {},
    mana: {},
  });
  const zone = () => ({ hand: [], librarySize: 10, libraryRevealed: [], graveyard: [], exile: [], command: [] });
  return {
    viewer: 0,
    format: 'commander',
    play: 'table',
    turn: { number: 3, round: 1, active: 0, step: 'main1', priority: null, combatDamageSubstep: null },
    players: [0, 1, 2, 3].map(player),
    zones: [0, 1, 2, 3].map(zone),
    battlefield,
    stack: [],
    defs: {},
    pending: null,
    waiting: [],
    libraryLooks: [],
    firstPlayer: null,
    over: null,
    designations: { monarch: null, initiative: null },
    emblems: [],
    marks: [],
    runawayLoad: 0,
    canDeclareLoop: false,
    ...extra,
  };
}

const attackMark = (source: number, seat: number, by = 0): TableMark => ({ kind: 'attack', source, target: { kind: 'player', seat }, by });

describe('clicks and menus', () => {
  it('a click within 300 ms of the last one is the tail of a double click', () => {
    expect(isRepeatClick(null, 1000)).toBe(false);
    expect(isRepeatClick(1000, 1150)).toBe(true);
    expect(isRepeatClick(1000, 1299)).toBe(true);
    expect(isRepeatClick(1000, 1300)).toBe(false);
  });

  it('"Ações" opens the card menu for a lone card and the batch menu for two or more', () => {
    const v = view([card(1), card(2)]);
    expect(selectionMenu(v, 0, new Set([1]))).toEqual({ kind: 'card', objectId: 1 });
    expect(selectionMenu(v, 0, new Set([1, 2]))).toEqual({ kind: 'batch' });
    // a selected card that already left counts for nothing
    expect(selectionMenu(v, 0, new Set([2, 99]))).toEqual({ kind: 'card', objectId: 2 });
    expect(selectionMenu(v, 0, new Set([99]))).toBeNull();
    const watching = view([card(1)]);
    watching.players[0]!.manualAllowed = false;
    expect(selectionMenu(watching, 0, new Set([1]))).toBeNull();
  });
});

describe('moving cards', () => {
  it('a drag carries the selection only when the grabbed card is in a 2+ selection, in visual order', () => {
    const v = view([card(1), card(2), card(3)]);
    expect(dragSources(v, 0, 2, new Set([2]), [1, 2, 3])).toEqual([2]);
    expect(dragSources(v, 0, 1, new Set([2, 3]), [1, 2, 3])).toEqual([1]);
    expect(dragSources(v, 0, 3, new Set([3, 1, 2]), [2, 3, 1])).toEqual([2, 3, 1]);
    // a selected card no longer on the table is left out
    expect(dragSources(v, 0, 3, new Set([3, 99]), [3])).toEqual([3]);
  });

  it('a card already in the destination moves nothing; a drop is live while one card would move', () => {
    const cards = [card(1), card(2, { zone: 'hand' })];
    expect(dropMovesAny(cards, zoneDrop('battlefield')!)).toBe(true);
    expect(dropMovesAny([cards[0]!], zoneDrop('battlefield')!)).toBe(false);
  });

  it('the field band comes from the type; library chip means its top', () => {
    expect(bandOf(card(1))).toBe('front');
    expect(bandOf(card(1, { types: ['Land'] }))).toBe('back');
    expect(bandOf(card(1, { types: ['Artifact'] }))).toBe('middle');
    expect(zoneDropForChip('library')?.key).toBe('library-top');
    expect(zoneDropForChip('graveyard')?.key).toBe('graveyard');
  });

  it('the silhouette follows the card into its own section, then its band', () => {
    expect(fieldSlotSelectors(card(1))).toEqual(['.board-group--creature', '.row--front', '.zone--field']);
    expect(fieldSlotSelectors(card(1, { types: ['Enchantment'] }))).toEqual(['.board-group--enchantment', '.row--middle', '.zone--field']);
    expect(fieldSlotSelectors(card(1, { types: ['Artifact', 'Land'] }))).toEqual(['.board-group--land', '.row--back', '.zone--back']);
  });

  it('a section not drawn yet lands before the next one in field order', () => {
    expect(openSectionOf(card(1, { types: ['Artifact', 'Creature'] }))).toBe('combat');
    // the first creature opens a line above the lands
    expect(sectionAfter('combat', ['land'], false)).toBe('land');
    expect(sectionAfter('artifact', ['combat', 'land'], false)).toBe('land');
    expect(sectionAfter('land', ['combat'], false)).toBeNull();
    // lands on top: they come first, so the creatures go after them
    expect(sectionAfter('land', ['combat'], true)).toBe('combat');
    expect(sectionAfter('combat', ['land'], true)).toBeNull();
  });

  it('the summary names whose pile each card lands in, and those already there', () => {
    const v = view([]);
    const cards = [card(1, { owner: 0 }), card(2, { owner: 1 }), card(3, { owner: 1, zone: 'graveyard' })];
    expect(transferSummary(v, 0, cards, zoneDrop('graveyard')!)).toBe('2 cartas → Cemitério: sua (1), de Bia (1) · 1 já está aí');
    expect(transferSummary(v, 0, [card(4, { zone: 'hand', types: ['Land'], name: 'Mata' })], zoneDrop('battlefield')!)).toBe('Mata → Campo · Terrenos');
  });

  it('a batch that came back whole says nothing; a partial one tells how many and why', () => {
    const e: Extract<GameEvent, { type: 'cardsMovedBatch' }> = {
      type: 'cardsMovedBatch',
      seat: 0,
      to: 'graveyard',
      moved: [{ from: 1, to: 10 }],
      failed: [
        { objectId: 2, reason: 'alreadyThere' },
        { objectId: 3, reason: 'gone' },
      ],
    };
    expect(batchOutcome({ ...e, failed: [] })).toBeNull();
    expect(batchOutcome(e)).toBe('1 de 3 cartas movidas. 1 já estava lá, 1 saiu antes');
  });
});

describe('arrows', () => {
  it('a planeswalker is an attack target; a marked attacker a block target; one that is both offers both; any other permanent a plain arrow', () => {
    const pw = card(5, { types: ['Planeswalker'], power: null, toughness: null, controller: 1 });
    const bear = card(6, { controller: 1 });
    let v = view([card(1), pw, bear]);
    expect(markDropsOnObject(v, 5, [1]).map((d) => d.kind)).toEqual(['attack']);
    expect(markDropsOnObject(v, 6, [1])).toEqual([{ kind: 'point', target: { kind: 'object', objectId: 6 } }]);
    v = view([card(1), pw, bear], { marks: [attackMark(6, 0, 1), attackMark(5, 2, 1)] });
    expect(markDropsOnObject(v, 6, [1]).map((d) => d.kind)).toEqual(['block']);
    expect(markDropsOnObject(v, 5, [1]).map((d) => d.kind)).toEqual(['attack', 'block']);
    // the arrow's own source offers nothing
    expect(markDropsOnObject(v, 1, [1])).toEqual([]);
  });

  it('redrawing an existing arrow rubs it out; for a batch, all present → remove all, else add the missing', () => {
    const marks: MarkSpec[] = [attackMark(1, 2), attackMark(2, 2)];
    const drop = { kind: 'attack' as const, target: { kind: 'player' as const, seat: 2 } };
    expect(markToggle(markSpecs([1], drop), marks)).toEqual({ op: 'remove', marks: [{ kind: 'attack', source: 1, target: { kind: 'player', seat: 2 } }] });
    expect(markToggle(markSpecs([1, 2, 3], drop), marks)).toEqual({ op: 'add', marks: [{ kind: 'attack', source: 3, target: { kind: 'player', seat: 2 } }] });
    expect(markToggle(markSpecs([1, 2], drop), marks)?.op).toBe('remove');
    // no self link
    expect(markSpecs([4], { kind: 'block', attacker: 4 })).toEqual([]);
  });

  it('a drop whose endpoint left meanwhile is dead', () => {
    const v = view([card(1)], { marks: [attackMark(1, 1)] });
    expect(markDropAlive(v, { kind: 'block', attacker: 1 })).toBe(true);
    expect(markDropAlive(view([card(1)]), { kind: 'block', attacker: 1 })).toBe(false);
    expect(markDropAlive(v, { kind: 'attack', target: { kind: 'object', objectId: 9 } })).toBe(false);
    const gone = view([card(1)]);
    gone.players[2]!.lost = true;
    expect(markDropAlive(gone, { kind: 'attack', target: { kind: 'player', seat: 2 } })).toBe(false);
  });
});
