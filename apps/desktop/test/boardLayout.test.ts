import { describe, expect, it } from 'vitest';
import type { ObjectView, PlayerView } from '@mtg-runner/engine';
import { apartTwins, attachmentsOf, groupOf, landPips, layoutRow, peekFor, pileOf, revealedHand, splitAttachments, stripChips, stripFrontCount, type BoardRow } from '../src/ui/boardLayout';

let next = 1;
function obj(name: string, types: string[], over: Partial<ObjectView> = {}): ObjectView {
  const objectId = next++;
  return {
    objectId,
    cardId: objectId,
    oracleId: name,
    name,
    owner: 0,
    controller: 0,
    zone: 'battlefield',
    tapped: false,
    summoningSick: false,
    damage: 0,
    counters: {},
    modifiers: [],
    types,
    subtypes: [],
    keywords: [],
    power: types.includes('Creature') ? 2 : null,
    toughness: types.includes('Creature') ? 2 : null,
    manaValue: 0,
    isToken: false,
    scripted: true,
    attacking: null,
    blocking: [],
    attachedTo: null,
    faceIndex: 0,
    ...over,
  } as ObjectView;
}

const view = (battlefield: ObjectView[]) => ({ battlefield }) as unknown as PlayerView;

/** section id → host names, pile by pile */
function shape(v: PlayerView, row: BoardRow, seat = 0, apart?: ReadonlySet<number>) {
  return layoutRow(v, seat, row, undefined, apart).groups.map((g) => [g.id, g.piles.map((p) => p.slots.map((s) => s.host.name))]);
}

describe('groupOf: one permanent, one section', () => {
  it('puts lands first, then creatures, then artifacts before enchantments', () => {
    expect(groupOf({ types: ['Artifact', 'Creature'] })).toBe('creature');
    expect(groupOf({ types: ['Enchantment', 'Creature'] })).toBe('creature');
    expect(groupOf({ types: ['Land', 'Creature'] })).toBe('land');
    expect(groupOf({ types: ['Artifact', 'Land'] })).toBe('land');
    expect(groupOf({ types: ['Enchantment', 'Artifact'] })).toBe('artifact');
    expect(groupOf({ types: ['Legendary' as never, 'Planeswalker'] })).toBe('planeswalker');
    expect(groupOf({ types: ['Battle'] })).toBe('battle');
    expect(groupOf({ types: ['Kindred'] })).toBe('other');
  });
});

describe('layoutRow', () => {
  it('splits the board into front (fights), middle (support) and back (lands)', () => {
    const v = view([
      obj('Forest', ['Land']),
      obj('Bear', ['Creature']),
      obj('Sol Ring', ['Artifact']),
      obj('Walker', ['Planeswalker']),
      obj('Golem', ['Artifact', 'Creature']),
      obj('Anthem', ['Enchantment']),
      obj('Seat', ['Artifact', 'Land']),
    ]);
    expect(shape(v, 'front')).toEqual([
      ['creature', [['Bear'], ['Golem']]],
      ['planeswalker', [['Walker']]],
    ]);
    expect(shape(v, 'middle')).toEqual([
      ['artifact', [['Sol Ring']]],
      ['enchantment', [['Anthem']]],
    ]);
    expect(shape(v, 'back')).toEqual([['land', [['Forest'], ['Seat']]]]);
  });

  it('only shows the seat it is asked for', () => {
    const v = view([obj('Mine', ['Creature']), obj('Theirs', ['Creature'], { controller: 1 })]);
    expect(shape(v, 'front', 0)).toEqual([['creature', [['Mine']]]]);
    expect(shape(v, 'front', 1)).toEqual([['creature', [['Theirs']]]]);
  });

  it('keeps entry order when a card taps — nothing moves', () => {
    const a = obj('A', ['Creature']);
    const b = obj('B', ['Creature']);
    const c = obj('C', ['Creature']);
    const before = shape(view([a, b, c]), 'front');
    const after = shape(view([a, { ...b, tapped: true }, c]), 'front');
    expect(after).toEqual(before);
    const g = layoutRow(view([a, { ...b, tapped: true }, c]), 0, 'front').groups[0]!;
    expect([g.count, g.tapped]).toEqual([3, 1]);
  });

  it('draws an equipment only with its host, and an aura on it under the same host', () => {
    const bear = obj('Bear', ['Creature']);
    const sword = obj('Sword', ['Artifact'], { attachedTo: bear.objectId });
    const aura = obj('Aura', ['Enchantment'], { attachedTo: sword.objectId });
    const loose = obj('Loose', ['Artifact']);
    const v = view([bear, sword, loose, aura]);
    const slot = layoutRow(v, 0, 'front').groups[0]!.piles[0]!.slots[0]!;
    expect(slot.attached.map((a) => a.name)).toEqual(['Sword', 'Aura']);
    expect(slot.peek).toBe(peekFor(2));
    expect(shape(v, 'middle')).toEqual([['artifact', [['Loose']]]]);
  });

  it("puts another seat's aura on the creature it enchants, on that creature's board", () => {
    const bear = obj('Bear', ['Creature']);
    const curse = obj('Curse', ['Enchantment'], { controller: 1, owner: 1, attachedTo: bear.objectId });
    const v = view([bear, curse]);
    expect(layoutRow(v, 0, 'front').groups[0]!.piles[0]!.slots[0]!.attached.map((a) => a.name)).toEqual(['Curse']);
    expect(layoutRow(v, 1, 'middle').groups).toEqual([]);
  });

  it('shows at most three strips and tucks the oldest behind them', () => {
    const bear = obj('Bear', ['Creature']);
    const gear = ['A', 'B', 'C', 'D', 'E'].map((n) => obj(n, ['Artifact'], { attachedTo: bear.objectId }));
    const slot = layoutRow(view([bear, ...gear]), 0, 'front').groups[0]!.piles[0]!.slots[0]!;
    expect(slot.attached.map((a) => a.name)).toEqual(['A', 'B', 'C', 'D', 'E']);
    expect(slot.shown.map((a) => a.name)).toEqual(['C', 'D', 'E']);
    expect(slot.tucked.map((a) => a.name)).toEqual(['A', 'B']);
    expect(slot.peek).toBe(peekFor(3));
    expect(slot.openPeek).toBe(peekFor(5));
  });

  it("keeps another seat's aura in sight even when it is the oldest", () => {
    const bear = obj('Bear', ['Creature']);
    const curse = obj('Curse', ['Enchantment'], { controller: 1, owner: 1, attachedTo: bear.objectId });
    const gear = ['A', 'B', 'C', 'D'].map((n) => obj(n, ['Artifact'], { attachedTo: bear.objectId }));
    const slot = layoutRow(view([bear, curse, ...gear]), 0, 'front').groups[0]!.piles[0]!.slots[0]!;
    expect(slot.shown.map((a) => a.name)).toEqual(['Curse', 'C', 'D']);
    expect(slot.tucked.map((a) => a.name)).toEqual(['A', 'B']);
  });

  it('shows what a decision offers before anything else', () => {
    const bear = obj('Bear', ['Creature']);
    const curse = obj('Curse', ['Enchantment'], { controller: 1, owner: 1, attachedTo: bear.objectId });
    const gear = ['A', 'B', 'C', 'D'].map((n) => obj(n, ['Artifact'], { attachedTo: bear.objectId }));
    const { shown, tucked } = splitAttachments(bear, [curse, ...gear], (o) => o.name === 'A');
    expect(shown.map((a) => a.name)).toEqual(['Curse', 'A', 'D']);
    expect(tucked.map((a) => a.name)).toEqual(['B', 'C']);
  });

  it('tucks nothing with three attachments or fewer', () => {
    const bear = obj('Bear', ['Creature']);
    const gear = ['A', 'B', 'C'].map((n) => obj(n, ['Artifact'], { attachedTo: bear.objectId }));
    const slot = layoutRow(view([bear, ...gear]), 0, 'front').groups[0]!.piles[0]!.slots[0]!;
    expect(slot.shown).toEqual(slot.attached);
    expect(slot.tucked).toEqual([]);
    expect(slot.openPeek).toBe(slot.peek);
  });

  it('a stack is no taller with eight attachments than with three, closed or open', () => {
    const stack = (n: number) => {
      const bear = obj('Bear', ['Creature']);
      const gear = Array.from({ length: n }, (_, i) => obj(`G${i}`, ['Artifact'], { attachedTo: bear.objectId }));
      const v = view([bear, ...gear]);
      const slot = layoutRow(v, 0, 'front').groups[0]!.piles[0]!.slots[0]!;
      return { stackh: layoutRow(v, 0, 'front').metrics.stackh, open: 1 + slot.attached.length * slot.openPeek };
    };
    expect(stack(8).stackh).toBeCloseTo(stack(3).stackh);
    expect(stack(8).open).toBeCloseTo(stack(8).stackh);
  });

  it('attachmentsOf flattens attachments of attachments depth-first', () => {
    const bear = obj('Bear', ['Creature']);
    const sword = obj('Sword', ['Artifact'], { attachedTo: bear.objectId });
    const boots = obj('Boots', ['Artifact'], { attachedTo: bear.objectId });
    const aura = obj('Aura', ['Enchantment'], { attachedTo: sword.objectId });
    expect(attachmentsOf([bear, sword, boots, aura], bear.objectId).map((a) => a.name)).toEqual(['Sword', 'Aura', 'Boots']);
  });

  it('shows an attachment whose host is gone in its own section instead of losing it', () => {
    const v = view([obj('Sword', ['Artifact'], { attachedTo: 999 })]);
    expect(shape(v, 'middle')).toEqual([['artifact', [['Sword']]]]);
  });

  it('piles identical lands and tokens at the first copy, token creatures included, never other creatures or marked cards', () => {
    const v = view([
      obj('Forest', ['Land']),
      obj('Island', ['Land']),
      obj('Forest', ['Land'], { tapped: true }),
      obj('Forest', ['Land'], { counters: { charge: 1 } }),
      obj('Treasure', ['Artifact'], { isToken: true }),
      obj('Treasure', ['Artifact'], { isToken: true }),
      obj('Soldier', ['Creature'], { isToken: true }),
      obj('Soldier', ['Creature'], { isToken: true }),
      obj('Bear', ['Creature']),
      obj('Bear', ['Creature']),
    ]);
    expect(shape(v, 'back')).toEqual([['land', [['Forest'], ['Island'], ['Forest'], ['Forest']]]]);
    expect(shape(v, 'middle')).toEqual([['artifact', [['Treasure', 'Treasure']]]]);
    expect(shape(v, 'front')).toEqual([['creature', [['Soldier', 'Soldier'], ['Bear'], ['Bear']]]]);
  });

  it('forty tokens of three kinds are three piles', () => {
    const kinds = [
      ['Soldier', ['Creature']],
      ['Spirit', ['Creature']],
      ['Treasure', ['Artifact']],
    ] as const;
    const v = view(Array.from({ length: 40 }, (_, i) => obj(kinds[i % 3]![0], [...kinds[i % 3]![1]], { isToken: true })));
    const front = layoutRow(v, 0, 'front');
    expect(shape(v, 'front').map(([, piles]) => (piles as string[][]).map((p) => p.length))).toEqual([[14, 13]]);
    expect(shape(v, 'middle')).toEqual([['artifact', [Array(13).fill('Treasure')]]]);
    expect(front.groups[0]!.count).toBe(27);
    expect(front.metrics.n).toBe(2);
  });

  it('piles tokens only when spec, state, counters, damage and modifiers all match', () => {
    const mod = (id: number) => ({ id, source: 'manual' as const, power: 2, toughness: 2, until: 'endOfTurn' as const });
    const token = (over: Partial<ObjectView> = {}) => obj('Soldier', ['Creature'], { isToken: true, ...over });
    const v = view([
      token({ counters: { '+1/+1': 1 } }),
      token({ counters: { '+1/+1': 1, charge: 0 } }),
      token({ counters: { '+1/+1': 2 } }),
      token({ modifiers: [mod(1)] }),
      token({ modifiers: [mod(7)] }),
      token({ damage: 1 }),
      token({ power: 1, toughness: 1 }),
      token({ name: 'Soldado' }),
      token({ attacking: 1 }),
      token({ blocking: [99] }),
      token({ blocking: [98] }),
      token({ faceDown: true }),
    ]);
    expect(shape(v, 'front')).toEqual([
      ['creature', [['Soldier', 'Soldier'], ['Soldier'], ['Soldier', 'Soldier'], ['Soldier'], ['Soldier'], ['Soldado'], ['Soldier'], ['Soldier'], ['Soldier'], ['Soldier']]],
    ]);
  });

  it('a nontoken pile also matches on equal counters', () => {
    const v = view([obj('Rock', ['Artifact'], { counters: { charge: 2 } }), obj('Rock', ['Artifact'], { counters: { charge: 2 } })]);
    expect(shape(v, 'middle')).toEqual([['artifact', [['Rock', 'Rock']]]]);
  });

  it('draws the copies split apart on their own, and pileOf / apartTwins find the pile', () => {
    const soldiers = [0, 1, 2].map(() => obj('Soldier', ['Creature'], { isToken: true }));
    const v = view(soldiers);
    const ids = soldiers.map((o) => o.objectId);
    expect(pileOf(v, ids[1]!).map((o) => o.objectId)).toEqual(ids);
    expect(apartTwins(v, ids[1]!, new Set())).toEqual([]);

    const apart = new Set(ids);
    expect(shape(v, 'front', 0, apart)).toEqual([['creature', [['Soldier'], ['Soldier'], ['Soldier']]]]);
    expect(pileOf(v, ids[1]!, apart).map((o) => o.objectId)).toEqual([ids[1]]);
    expect(apartTwins(v, ids[1]!, apart).map((o) => o.objectId)).toEqual(ids);
    // one split out: the other two still pile, and it can join them again
    const one = new Set([ids[0]!]);
    expect(shape(v, 'front', 0, one)).toEqual([['creature', [['Soldier'], ['Soldier', 'Soldier']]]]);
    expect(apartTwins(v, ids[0]!, one).map((o) => o.objectId)).toEqual(ids);
    expect(pileOf(view([]), 999)).toEqual([]);
  });

  it('a new copy joins its pile without moving anything else', () => {
    const lands = [obj('Forest', ['Land']), obj('Island', ['Land'])];
    expect(shape(view([...lands, obj('Forest', ['Land'])]), 'back')).toEqual([['land', [['Forest', 'Forest'], ['Island']]]]);
  });

  it('separates tapped copies and keeps the quantities and closed widths accurate', () => {
    const lands = [
      obj('Forest', ['Land']),
      obj('Forest', ['Land'], { tapped: true }),
      obj('Forest', ['Land']),
      obj('Forest', ['Land'], { tapped: true }),
      obj('Forest', ['Land']),
    ];
    const row = layoutRow(view(lands), 0, 'back');
    const group = row.groups[0]!;
    expect(group.piles.map((p) => p.slots.map((s) => s.host.tapped))).toEqual([
      [false, false, false], [true, true],
    ]);
    expect([group.count, group.tapped]).toEqual([5, 2]);
    expect(row.metrics).toEqual({ n: 2, gutter: 7, stackh: 1 });

    const afterTap = layoutRow(view(lands.map((o, i) => i === 0 ? { ...o, tapped: true } : o)), 0, 'back');
    expect(afterTap.groups[0]!.piles.map((p) => p.slots.map((s) => s.host.tapped))).toEqual([
      [true, true, true], [false, false],
    ]);
    expect(afterTap.groups[0]!.count).toBe(5);
    expect(afterTap.groups[0]!.tapped).toBe(3);
  });

  it('measures the row for the focused vista', () => {
    const bear = obj('Bear', ['Creature']);
    const v = view([
      bear,
      obj('Sword', ['Artifact'], { attachedTo: bear.objectId }),
      obj('Walker', ['Planeswalker']),
      obj('Forest', ['Land']),
      obj('Forest', ['Land']),
      obj('Forest', ['Land']),
    ]);
    const front = layoutRow(v, 0, 'front').metrics;
    expect(front.n).toBe(2);
    expect(front.gutter).toBe(14); // two sections, one card each
    expect(front.stackh).toBeCloseTo(1.28);
    const back = layoutRow(v, 0, 'back').metrics;
    expect(back.n).toBe(1);
    expect(back.gutter).toBe(0);
    expect(back.stackh).toBe(1);
  });
});

describe('opponent strip (OpponentStrip.tsx)', () => {
  const stripView = (battlefield: ObjectView[], hand: unknown[] = [], viewer = 0) =>
    ({ battlefield, viewer, zones: [{ hand: [] }, { hand }] }) as unknown as PlayerView;
  const theirs = (name: string, types: string[], over: Partial<ObjectView> = {}) => obj(name, types, { owner: 1, controller: 1, ...over });

  it('folds artifacts, enchantments with everything else, and lands into three chips', () => {
    const bear = theirs('Bear', ['Creature']);
    const v = stripView([
      bear,
      theirs('Aura', ['Enchantment'], { attachedTo: bear.objectId }),
      theirs('Rock', ['Artifact'], { tapped: true }),
      theirs('Rock', ['Artifact']),
      theirs('Glyph', ['Enchantment']),
      theirs('Tribal', ['Kindred']),
      theirs('Swamp', ['Land'], { tapped: true }),
      theirs('Swamp', ['Land']),
      theirs('Gate', ['Artifact', 'Land']),
      obj('Mine', ['Artifact']),
    ]);
    const chips = Object.fromEntries(stripChips(v, 1).map((c) => [c.id, c]));
    expect(chips.artifact).toMatchObject({ count: 2, tapped: 1 });
    // the aura rides on its creature, not in the enchantment chip
    expect(chips.enchantment!.objects.map((o) => o.name)).toEqual(['Glyph', 'Tribal']);
    expect(chips.land).toMatchObject({ count: 3, tapped: 1 });
  });

  it('keeps an attachment in its host chip, so a choice on it still lights the chip', () => {
    const rock = theirs('Rock', ['Artifact']);
    const glyph = theirs('Glyph', ['Enchantment'], { attachedTo: rock.objectId });
    const chips = stripChips(stripView([rock, glyph]), 1);
    expect(chips.find((c) => c.id === 'artifact')!.objects.map((o) => o.objectId)).toEqual([rock.objectId, glyph.objectId]);
    expect(chips.find((c) => c.id === 'enchantment')!.count).toBe(0);
  });

  it('counts one front card per creature, planeswalker and battle, plus the hand cards shown to you', () => {
    const revealed = theirs('Shown', ['Instant'], { zone: 'hand' });
    const v = stripView(
      [theirs('Bear', ['Creature']), theirs('Bear', ['Creature']), theirs('Walker', ['Planeswalker']), theirs('Siege', ['Battle']), theirs('Swamp', ['Land'])],
      [{ objectId: 900, hidden: true }, revealed],
    );
    expect(revealedHand(v, 1)).toEqual([revealed]);
    // identical creatures never pile: each one fights
    expect(stripFrontCount(v, 1)).toBe(5);
    // identical token creatures do, and count as one
    const tokens = stripView([0, 1, 2].map(() => theirs('Spirit', ['Creature'], { isToken: true })));
    expect(stripFrontCount(tokens, 1)).toBe(1);
    expect(stripFrontCount(tokens, 1, new Set(tokens.battlefield.map((o) => o.objectId)))).toBe(3);
    expect(stripFrontCount(stripView([]), 1)).toBe(0);
  });

  it('never shows your own hand as revealed', () => {
    const v = stripView([], [theirs('Mine', ['Instant'], { zone: 'hand' })], 1);
    expect(revealedHand(v, 1)).toEqual([]);
  });
});

describe('landPips: the colours an untapped land can still make', () => {
  it('reads mana abilities, falls back to colour identity for a land without one, and skips tapped lands', () => {
    const theirs = (name: string, over: Partial<ObjectView> = {}) => obj(name, ['Land'], { owner: 1, controller: 1, ...over });
    const forest = theirs('Forest');
    const dual = theirs('Dual');
    const shock = theirs('Shock');
    const tapped = theirs('Tapped', { tapped: true });
    const fetch = theirs('Fetch');
    const v = {
      battlefield: [forest, dual, shock, tapped, fetch],
      defs: { Shock: { colorIdentity: ['R', 'W'] }, Tapped: { colorIdentity: ['B'] }, Fetch: { colorIdentity: [] } },
      players: [
        { manaSources: [] },
        {
          manaSources: [
            { objectId: forest.objectId, mana: [['G']], land: true, creature: false },
            { objectId: dual.objectId, mana: [['U', 'B']], land: true, creature: false },
          ],
        },
      ],
    } as unknown as PlayerView;
    expect(Object.fromEntries(landPips(v, 1))).toEqual({ G: 1, '*': 1, R: 1, W: 1 });
  });
});
