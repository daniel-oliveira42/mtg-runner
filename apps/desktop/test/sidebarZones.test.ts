import { describe, expect, it } from 'vitest';
import type { ObjectView, PlayerView } from '@mtg-runner/engine';
import { commanderDamageTaken, commanderSlots, revealedCards } from '../src/ui/commandZone';
import { activeEffects } from '../src/ui/inForce';

function obj(objectId: number, cardId: number, name: string, zone: string, extra: Partial<ObjectView> = {}): ObjectView {
  return { objectId, cardId, oracleId: name, name, owner: 0, controller: 0, zone, modifiers: [], faceIndex: 0, ...extra } as unknown as ObjectView;
}

function view(extra: Partial<PlayerView> = {}): PlayerView {
  const zone = () => ({ hand: [], librarySize: 30, libraryRevealed: [], graveyard: [], exile: [], command: [] });
  const player = (seat: number, name: string) => ({ seat, name, commanders: [], commanderCasts: {}, commanderDamage: {}, counters: {}, lost: false });
  return {
    viewer: 0,
    players: [player(0, 'Ana Souza'), player(1, 'Bia'), player(2, 'Caio')],
    zones: [zone(), zone(), zone()],
    battlefield: [],
    stack: [],
    defs: {},
    pending: null,
    designations: { monarch: null, initiative: null },
    emblems: [],
    ...extra,
  } as unknown as PlayerView;
}

describe('commanderSlots', () => {
  it('finds the commander wherever it is, with its tax and the damage it dealt, highest first', () => {
    const v = view();
    v.players[0]!.commanders = [7];
    v.players[0]!.commanderCasts = { 7: 2 };
    v.players[1]!.commanderDamage = { 7: 6 };
    v.players[2]!.commanderDamage = { 7: 21, 99: 3 };
    v.battlefield.push(obj(40, 7, 'Fulano', 'battlefield'));
    const [slot] = commanderSlots(v, 0);
    expect(slot).toMatchObject({ cardId: 7, where: 'battlefield', name: 'Fulano', casts: 2, tax: 4 });
    expect(slot!.dealt).toEqual([
      { seat: 2, name: 'Caio', damage: 21, lethal: true },
      { seat: 1, name: 'Bia', damage: 6, lethal: false },
    ]);
  });

  it('a commander in the command zone, never cast, has no tax', () => {
    const v = view();
    v.players[1]!.commanders = [8, 9];
    v.zones[1]!.command.push(obj(41, 8, 'Parceiro A', 'command'), obj(42, 9, 'Parceiro B', 'command'));
    expect(commanderSlots(v, 1).map((s) => [s.name, s.where, s.tax])).toEqual([
      ['Parceiro A', 'command', 0],
      ['Parceiro B', 'command', 0],
    ]);
  });

  it('a commander out of sight (an opponent\'s hidden hand) keeps its slot', () => {
    const v = view();
    v.players[1]!.commanders = [8];
    v.zones[1]!.hand.push({ hidden: true, objectId: 50 });
    expect(commanderSlots(v, 1)[0]).toMatchObject({ object: null, where: null, name: '#8' });
  });
});

describe('commanderDamageTaken', () => {
  it('one entry per commander, highest first, with its owner and lethal at 21', () => {
    const v = view();
    v.players[1]!.commanders = [8, 9];
    v.players[2]!.commanders = [7];
    v.players[0]!.commanderDamage = { 8: 5, 9: 21, 7: 12, 99: 0 };
    v.zones[1]!.command.push(obj(41, 8, 'Parceiro A', 'command', { owner: 1 }));
    v.battlefield.push(obj(42, 9, 'Parceiro B', 'battlefield', { owner: 1 }));
    v.battlefield.push(obj(43, 7, 'Fulano', 'battlefield', { owner: 2 }));
    expect(commanderDamageTaken(v, 0).map((h) => [h.name, h.damage, h.lethal, h.owner])).toEqual([
      ['Parceiro B', 21, true, 1],
      ['Fulano', 12, false, 2],
      ['Parceiro A', 5, false, 1],
    ]);
  });

  it('a commander out of sight still counts, with no object', () => {
    const v = view();
    v.players[2]!.commanders = [7];
    v.players[0]!.commanderDamage = { 7: 4 };
    expect(commanderDamageTaken(v, 0)).toEqual([{ cardId: 7, name: '#7', damage: 4, lethal: false, owner: 2, object: null }]);
  });
});

describe('revealedCards', () => {
  it('lists the hand cards and library cards of a seat you were shown', () => {
    const v = view();
    v.zones[1]!.hand.push(obj(42, 3, 'Segredo', 'hand', { owner: 1 }), { hidden: true, objectId: 43 });
    v.zones[1]!.libraryRevealed.push({ index: 0, card: obj(61, 11, 'Topo', 'library', { owner: 1 }) }, { index: 2, card: obj(62, 12, 'Funda', 'library', { owner: 1 }) });
    expect(revealedCards(v, 1).map((r) => [r.card.name, r.where])).toEqual([
      ['Segredo', 'mão'],
      ['Topo', 'topo da biblioteca'],
      ['Funda', 'biblioteca, 3ª do topo'],
    ]);
  });

  it('your own hand is not a reveal, nor your own library search', () => {
    const v = view({ pending: { id: 1, seat: 0, kind: 'librarySearch' } as PlayerView['pending'] });
    v.zones[0]!.hand.push(obj(40, 1, 'Minha', 'hand'));
    v.zones[0]!.libraryRevealed.push({ index: 0, card: obj(60, 10, 'Buscada', 'library') });
    expect(revealedCards(v, 0)).toEqual([]);
  });
});

describe('activeEffects', () => {
  it('lists what is in force, until-end-of-turn first and lasting last', () => {
    const v = view({ designations: { monarch: 1, initiative: null } });
    v.battlefield.push(
      obj(40, 1, 'Urso', 'battlefield', {
        modifiers: [
          { id: 1, source: 'manual', power: 2, toughness: 2, until: 'endOfTurn' },
          { id: 2, source: 'manual', flags: ['doesntUntap'], until: null },
        ],
      }),
    );
    v.zones[2]!.exile.push(obj(41, 2, 'Saque', 'exile', { owner: 2, controller: 2, mayPlay: { seat: 0, until: 'endOfTurn', grantedTurn: 3 } }));
    v.zones[1]!.hand.push(obj(42, 3, 'Segredo', 'hand', { owner: 1, controller: 1 }), { hidden: true, objectId: 43 });
    const effects = activeEffects(v);
    expect(effects.map((e) => [e.kind, e.label])).toEqual([
      ['turn', 'Urso'],
      ['play', 'Saque'],
      ['designation', 'Bia é o monarca'],
      ['lasting', 'Urso'],
    ]);
    expect(effects[0]!.detail).toBe('+2/+2');
    expect(effects[1]!.detail).toBe('Ana Souza pode jogar do exílio · até o fim do turno');
  });

  it('nothing in force is an empty list', () => {
    expect(activeEffects(view())).toEqual([]);
  });
});
