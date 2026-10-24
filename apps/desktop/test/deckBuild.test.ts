/**
 * The workshop's model (`deckBuild.ts`): editing, decklist text, curves and
 * Commander warnings. Card names are invented — only the type lines and mana
 * costs matter here.
 */
import { describe, expect, it } from 'vitest';
import {
  addCard,
  buildCurve,
  buildDeckCard,
  buildSections,
  colorPips,
  costPips,
  deckSize,
  deckWarnings,
  emptyDeck,
  fromBundle,
  fromDecklistText,
  mergeMeta,
  needsMeta,
  samePrint,
  setPrint,
  removeCard,
  setCommander,
  setCount,
  toDecklistText,
  unsetCommander,
  type BuildDeck,
  type CardMeta,
} from '../src/game/deckBuild';
import { loadCustomDecks, saveCustomDecks, CUSTOM_DECKS_KEY } from '../src/game/customDecks';
import type { DeckBundle } from '../src/game/deck';

const T = 1000;

const meta = (name: string, typeLine: string, manaCost: string | undefined, cmc: number, colorIdentity: CardMeta['colorIdentity'] = [], oracleText?: string): CardMeta => ({
  name,
  typeLine,
  ...(manaCost ? { manaCost } : {}),
  cmc,
  colorIdentity,
  ...(oracleText ? { oracleText } : {}),
});

const LEADER = meta('Vessa, Tidebinder', 'Legendary Creature — Merfolk Wizard', '{1}{W}{U}', 3, ['W', 'U']);
const BEAR = meta('Gloam Cub', 'Creature — Bear', '{1}{G}', 2, ['G']);
const ORB = meta('Quiet Orb', 'Artifact', '{2}', 2);
const BOLT = meta('Sky Lance', 'Instant', '{W/U}{W/U}', 2, ['W', 'U']);
const TOME = meta('Archive Tome', 'Sorcery', '{X}{U}{U}', 2, ['U']);
const ISLAND = meta('Island', 'Basic Land — Island', undefined, 0, []);
const GOLEM = meta('Brass Golem', 'Artifact Creature — Golem', '{8}', 8);
const RATS = meta('Swarm of Tunnelers', 'Creature — Rat', '{2}{B}', 3, ['B'], 'A deck can have any number of cards named Swarm of Tunnelers.');

const fresh = (): BuildDeck => emptyDeck('d1', 0);

describe('editing', () => {
  it('adds a card, then counts a second add as another copy', () => {
    let d = addCard(fresh(), ORB, T);
    d = addCard(d, ORB, T);
    expect(d.cards).toEqual([{ name: 'Quiet Orb', count: 2 }]);
    expect(d.meta['quiet orb']).toEqual(ORB);
    expect(d.updatedAt).toBe(T);
  });

  it('setCount to zero and removeCard take the card out', () => {
    let d = addCard(addCard(fresh(), ORB, T), BEAR, T);
    expect(setCount(d, 'quiet orb', 0, T).cards.map((c) => c.name)).toEqual(['Gloam Cub']);
    d = removeCard(d, 'Gloam Cub', T);
    expect(d.cards.map((c) => c.name)).toEqual(['Quiet Orb']);
  });

  it('moves a card from the 99 into the command zone and back', () => {
    let d = addCard(fresh(), LEADER, T);
    d = setCommander(d, LEADER, T);
    expect(d.commanders.map((c) => c.name)).toEqual(['Vessa, Tidebinder']);
    expect(d.cards).toEqual([]);
    expect(d.name).toBe('Vessa, Tidebinder');
    d = unsetCommander(d, LEADER.name, T);
    expect(d.commanders).toEqual([]);
    expect(d.cards).toEqual([{ name: 'Vessa, Tidebinder', count: 1 }]);
  });

  it('rejects a third commander without replacing either existing commander', () => {
    const a = meta('A', 'Legendary Creature', '{W}', 1, ['W']);
    const b = meta('B', 'Legendary Creature', '{U}', 1, ['U']);
    const c = meta('C', 'Legendary Creature', '{B}', 1, ['B']);
    const d = setCommander(setCommander(fresh(), a, T), b, T);
    expect(setCommander(d, c, T + 1)).toBe(d);
    expect(d.commanders.map((x) => x.name)).toEqual(['A', 'B']);
    expect(d.meta['c']).toBeUndefined();
  });

  it('keeps a rejected commander in the deck and allows it after a slot is freed', () => {
    const d = addCard(setCommander(setCommander(fresh(), LEADER, T), BEAR, T), ORB, T);
    expect(setCommander(d, ORB, T + 1)).toBe(d);
    expect(setCommander(d, { name: 'quiet orb' }, T + 1)).toBe(d);
    expect(setCommander(d, { name: LEADER.name.toLowerCase() }, T + 1)).toBe(d);
    expect(d.cards).toEqual([{ name: ORB.name, count: 1 }]);
    const next = setCommander(unsetCommander(d, BEAR.name, T + 1), ORB, T + 2);
    expect(next.commanders.map((x) => x.name)).toEqual([LEADER.name, ORB.name]);
    expect(next.cards).toEqual([{ name: BEAR.name, count: 1 }]);
  });

  it('removeCard also clears a commander', () => {
    const d = removeCard(setCommander(fresh(), LEADER, T), LEADER.name, T);
    expect(d.commanders).toEqual([]);
  });
});

describe('decklist text', () => {
  it('round-trips through the // commander / // deck format', () => {
    let d = setCommander(fresh(), LEADER, T);
    d = addCard(addCard(d, ORB, T), ISLAND, T);
    d = setCount(d, 'Island', 30, T);
    const text = toDecklistText(d);
    expect(text).toBe('// commander\n1 Vessa, Tidebinder\n// deck\n1 Quiet Orb\n30 Island\n');
    expect(fromDecklistText(text)).toEqual({ commanders: d.commanders, cards: d.cards });
  });

  it('puts the card on top of a blank line in the command zone', () => {
    expect(fromDecklistText('1 Vessa, Tidebinder\n\n1 Quiet Orb\n30 Island')).toEqual({
      commanders: [{ name: 'Vessa, Tidebinder', count: 1 }],
      cards: [
        { name: 'Quiet Orb', count: 1 },
        { name: 'Island', count: 30 },
      ],
    });
  });

  it('merges repeated lines and keeps a printing hint', () => {
    const parsed = fromDecklistText('1x Quiet Orb (ABC) 12 [Ramp]\n2 Island\n3 Island');
    expect(parsed.cards).toEqual([
      { name: 'Quiet Orb', count: 1, print: { set: 'ABC', number: '12' } },
      { name: 'Island', count: 5 },
    ]);
    expect(toDecklistText(parsed)).toContain('1 Quiet Orb (ABC) 12');
  });
});

describe('curves', () => {
  it('counts nonland cards of the 99 by mana value, 7+ together, with the average', () => {
    let d = setCommander(fresh(), LEADER, T);
    for (const m of [BEAR, ORB, GOLEM, ISLAND]) d = addCard(d, m, T);
    const c = buildCurve(d);
    expect(c.curve).toEqual([0, 0, 2, 0, 0, 0, 0, 1]);
    expect(c.average).toBeCloseTo(4);
    expect(c.unknown).toBe(0);
  });

  it('leaves cards without metadata out of the curve and says how many', () => {
    const d = { ...fresh(), cards: [{ name: 'Mystery', count: 2 }] };
    expect(buildCurve(d).unknown).toBe(2);
  });

  it('reads pips: hybrid split, Phyrexian and two-brid count as the color, X and generic apart', () => {
    expect(costPips('{W/U}{W/U}').pips).toMatchObject({ W: 1, U: 1 });
    expect(costPips('{G/P}{2/R}{C}').pips).toMatchObject({ G: 1, R: 1, C: 1 });
    const x = costPips('{X}{3}{U}{U}');
    expect(x.pips.U).toBe(2);
    expect(x.generic).toBe(3);
  });

  it('adds up every spell, commanders included, lands left out', () => {
    let d = setCommander(fresh(), LEADER, T); // {1}{W}{U}
    for (const m of [BOLT, TOME, ISLAND, ORB]) d = addCard(d, m, T); // W/U W/U · X U U · — · {2}
    d = setCount(d, 'Archive Tome', 2, T);
    const p = colorPips(d);
    expect(p.pips).toEqual({ W: 2, U: 6, B: 0, R: 0, G: 0, C: 0 });
    expect(p.generic).toBe(1 + 2);
    expect(p.share.U).toBeCloseTo(0.75);
    expect(p.total).toBe(8);
  });
});

describe('sections', () => {
  it('groups by type with the commander first, flagging cards outside the identity', () => {
    let d = setCommander(fresh(), LEADER, T);
    for (const m of [BEAR, GOLEM, ISLAND, BOLT]) d = addCard(d, m, T);
    const sections = buildSections(d);
    expect(sections.map((s) => s.key)).toEqual(['commander', 'creature', 'instant', 'land']);
    const creatures = sections.find((s) => s.key === 'creature')!;
    expect(creatures.rows.map((r) => [r.name, r.offIdentity])).toEqual([
      ['Gloam Cub', true],
      ['Brass Golem', false],
    ]);
  });
});

describe('warnings', () => {
  const kinds = (d: BuildDeck) => deckWarnings(d).map((w) => w.kind);

  it('an empty deck is short and has no commander', () => {
    expect(kinds(fresh())).toEqual(['size', 'no-commander']);
    expect(deckWarnings(fresh())[0]!.text).toBe('Faltam 100 cartas para 100.');
  });

  it('a legal 100-card deck has nothing to say', () => {
    let d = setCommander(fresh(), LEADER, T);
    d = addCard(d, ISLAND, T);
    d = setCount(d, 'Island', 99, T);
    expect(deckSize(d)).toBe(100);
    expect(deckWarnings(d)).toEqual([]);
  });

  it('flags copies of a nonbasic, not of basics or of cards that allow any number', () => {
    let d = setCommander(fresh(), LEADER, T);
    for (const m of [ORB, ORB, ISLAND, ISLAND, RATS, RATS]) d = addCard(d, m, T);
    const w = deckWarnings(d).find((x) => x.kind === 'singleton');
    expect(w?.cards).toEqual(['Quiet Orb']);
  });

  it('knows basics by name before Scryfall answers', () => {
    const d = { ...fresh(), cards: [{ name: 'Island', count: 30 }, { name: 'Snow-Covered Forest', count: 4 }, { name: 'Mystery', count: 2 }] };
    expect(deckWarnings(d).find((x) => x.kind === 'singleton')?.cards).toEqual(['Mystery']);
  });

  it('puts a card without metadata in the command zone by name', () => {
    let d = { ...fresh(), cards: [{ name: 'Mystery', count: 1 }] };
    d = setCommander(d, { name: 'mystery' }, T);
    expect(d.commanders).toEqual([{ name: 'Mystery', count: 1 }]);
    expect(d.cards).toEqual([]);
  });

  it('flags cards outside the commander identity and a commander that cannot lead', () => {
    let d = setCommander(fresh(), BEAR, T);
    d = addCard(d, BOLT, T);
    expect(kinds(d)).toEqual(expect.arrayContaining(['not-commander', 'identity']));
    expect(deckWarnings(d).find((x) => x.kind === 'identity')?.cards).toEqual(['Sky Lance']);
  });

  it('counts cards still waiting for Scryfall', () => {
    const d = { ...fresh(), cards: [{ name: 'Mystery', count: 1 }] };
    expect(kinds(d)).toContain('unknown');
  });
});

describe('fromBundle', () => {
  it('copies a catalog deck with its metadata', () => {
    const bundle = {
      name: 'Caixa',
      list: { commanders: ['lead'], cards: [{ oracleId: 'orb', count: 1 }, { oracleId: 'isl', count: 3 }] },
      defs: [
        { oracleId: 'lead', name: 'Vessa, Tidebinder', layout: 'normal', colorIdentity: ['W', 'U'], faces: [{ name: 'Vessa, Tidebinder', manaCost: '{1}{W}{U}', typeLine: 'Legendary Creature — Merfolk', supertypes: ['Legendary'], types: ['Creature'], subtypes: [], colors: [], keywords: [], oracleText: '' }] },
        { oracleId: 'orb', name: 'Quiet Orb', layout: 'normal', colorIdentity: [], faces: [{ name: 'Quiet Orb', manaCost: '{2}', typeLine: 'Artifact', supertypes: [], types: ['Artifact'], subtypes: [], colors: [], keywords: [], oracleText: '' }] },
        { oracleId: 'isl', name: 'Island', layout: 'normal', colorIdentity: [], faces: [{ name: 'Island', typeLine: 'Basic Land — Island', supertypes: ['Basic'], types: ['Land'], subtypes: [], colors: [], keywords: [], oracleText: '' }] },
      ],
      art: { lead: 'https://cards.scryfall.io/normal/front/x.jpg' },
      stats: { total: 5, distinct: 3, scripted: 0, unscripted: 2 },
    } as unknown as DeckBundle;
    const d = fromBundle(bundle, 'copy', T);
    expect(d.name).toBe('Caixa (cópia)');
    expect(d.commanders).toEqual([{ name: 'Vessa, Tidebinder', count: 1 }]);
    expect(d.cards).toEqual([
      { name: 'Quiet Orb', count: 1 },
      { name: 'Island', count: 3 },
    ]);
    expect(d.meta['vessa, tidebinder']?.image).toBe('https://cards.scryfall.io/normal/front/x.jpg');
    expect(buildCurve(d).curve[2]).toBe(1);
  });
});

describe('customDecks storage', () => {
  const memory = () => {
    const m = new Map<string, string>();
    return { getItem: (k: string) => m.get(k) ?? null, setItem: (k: string, v: string) => void m.set(k, v), m };
  };

  it('saves and loads, newest first, dropping entries that do not parse', () => {
    const store = memory();
    const a = { ...emptyDeck('a', 0), updatedAt: 1 };
    const b = { ...emptyDeck('b', 0), updatedAt: 2 };
    expect(saveCustomDecks([a, b], store)).toBe(true);
    store.m.set(CUSTOM_DECKS_KEY, JSON.stringify([a, { junk: true }, b]));
    expect(loadCustomDecks(store).map((d) => d.id)).toEqual(['b', 'a']);
  });

  it('reads a corrupt or missing store as no decks', () => {
    const store = memory();
    expect(loadCustomDecks(store)).toEqual([]);
    store.m.set(CUSTOM_DECKS_KEY, '{nope');
    expect(loadCustomDecks(store)).toEqual([]);
    expect(loadCustomDecks(undefined)).toEqual([]);
  });
});

describe('gallery tile', () => {
  it('crops the first commander image to its illustration and counts the deck', () => {
    let deck = setCommander(fresh(), { ...LEADER, image: 'https://cards.scryfall.io/normal/front/a/b/ab.jpg' }, T);
    deck = addCard(addCard(deck, BEAR, T), BEAR, T);
    const card = buildDeckCard(deck);
    expect(card.heroArt).toBe('https://cards.scryfall.io/art_crop/front/a/b/ab.jpg');
    expect(card.commanderNames).toEqual([LEADER.name]);
    expect(card.colorIdentity).toEqual(['W', 'U']);
    expect(card.stats.total).toBe(deckSize(deck));
  });

  it('has no art without a commander image', () => {
    const deck = setCommander(fresh(), LEADER, T);
    expect(buildDeckCard(deck).heroArt).toBeUndefined();
    expect(buildDeckCard(fresh()).colorIdentity).toEqual([]);
  });
});

describe('printings', () => {
  it('samePrint: a line naming only the set takes any number in it', () => {
    expect(samePrint({ set: 'ABC', number: '12' }, { set: 'abc', number: '12' })).toBe(true);
    expect(samePrint({ set: 'ABC', number: '12' }, { set: 'abc' })).toBe(true);
    expect(samePrint({ set: 'ABC', number: '12' }, { set: 'abc', number: '13' })).toBe(false);
    expect(samePrint(undefined, { set: 'abc' })).toBe(false);
  });

  it('needsMeta asks again when the art shows another printing than the line names', () => {
    const base = { ...emptyDeck('d', T), ...fromDecklistText('1 Quiet Orb (ABC) 12\n1 Gloam Cub\n') };
    const deck = mergeMeta(base, [{ ...meta('Quiet Orb', 'Artifact', '{2}', 2), print: { set: 'ZZZ', number: '1' } }, meta('Gloam Cub', 'Creature', '{G}', 1)], T);
    expect(deck.cards.filter((c) => needsMeta(deck, c)).map((c) => c.name)).toEqual(['Quiet Orb']);
  });

  it('setPrint dresses the card, its line and the commander in the chosen printing', () => {
    const orb = { ...meta('Quiet Orb', 'Artifact', '{2}', 2), image: 'https://img/old.jpg' };
    let deck = addCard(emptyDeck('d', T), orb, T);
    deck = setPrint(deck, 'quiet orb', { set: 'ABC', number: '12', image: 'https://img/abc.jpg' }, T + 1);
    expect(deck.meta['quiet orb']).toMatchObject({ image: 'https://img/abc.jpg', print: { set: 'ABC', number: '12' } });
    expect(toDecklistText(deck)).toContain('1 Quiet Orb (ABC) 12');
    expect(buildSections(deck)[0]!.rows[0]!.print).toEqual({ set: 'ABC', number: '12' });
    expect(needsMeta(deck, deck.cards[0]!)).toBe(false);
    expect(fromDecklistText(toDecklistText(deck)).cards[0]!.print).toEqual({ set: 'ABC', number: '12' });
  });
});
