/**
 * Card assists (ADR-034): a `manualOnly` script keeps a card papelão for the
 * engine and bots, and its assists expand into legal `manual.*` actions.
 */
import { describe, expect, it } from 'vitest';
import { act, decide, passUntil, place, start, twoPlayerConfig } from './helpers';
import {
  expandAssist,
  fixtures,
  objectView,
  project,
  unsupportedScriptFeatures,
  type CardDefinition,
  type FaceScript,
  type GameState,
} from '@mtg-runner/engine';

const { deck, SWAMP, MOUNTAIN } = fixtures;

const script: FaceScript = {
  abilities: [],
  manualOnly: true,
  manualText: ['whatever the card does'],
  assists: [
    { label: 'drenar 2', steps: [{ do: 'drain', amount: 2 }] },
    { label: 'marcador +1', steps: [{ do: 'counters', counter: 'charge', delta: 1 }] },
    { label: 'monarca e comprar', steps: [{ do: 'monarch' }, { do: 'draw', count: 1 }] },
    { label: 'veneno nos oponentes', steps: [{ do: 'playerCounter', who: 'opponents', counter: 'poison', delta: 1 }] },
  ],
};

const COURT: CardDefinition = {
  oracleId: 'test-court-of-assists',
  name: 'Test Court of Assists',
  layout: 'normal',
  colorIdentity: ['B'],
  faces: [{ name: 'Test Court of Assists', manaCost: '{B}', typeLine: 'Enchantment', supertypes: [], types: ['Enchantment'], subtypes: [], colors: ['B'], keywords: [], oracleText: '', script }],
};

function game(): GameState {
  const r = start(twoPlayerConfig(deck([[COURT, 1], [SWAMP, 39]]), deck([[MOUNTAIN, 40]]), { defs: [...fixtures.ALL_FIXTURES, COURT] }));
  return passUntil(r.state, (x) => x.turn.active === 0 && x.turn.step === 'main1' && x.pending?.kind === 'priority');
}

describe('manualOnly + assists', () => {
  it('is still papelão: resolving it asks the table to execute the text', () => {
    let s = game();
    s = place(s, 0, 'Swamp');
    const id = [...s.zones[0]!.hand, ...s.zones[0]!.library].find((o) => objectView(s, o).name === 'Test Court of Assists')!;
    s = act(fixtures.showTo(s, 0, id), { type: 'manual.moveCard', seat: 0, objectId: id, to: 'hand' }).state;
    const inHand = s.zones[0]!.hand.find((o) => objectView(s, o).name === 'Test Court of Assists')!;
    expect(objectView(s, inHand).scripted).toBe(false);
    s = decide(s, { kind: 'cast', objectId: inHand }).state;
    s = decide(s, { kind: 'pass' }).state;
    s = s.pending?.kind === 'priority' ? decide(s, { kind: 'pass' }).state : s;
    expect(s.pending?.kind).toBe('resolveUnscripted');
  });

  it('each assist expands into actions the engine accepts', () => {
    let s = place(game(), 0, 'Test Court of Assists');
    const court = s.battlefield.find((o) => objectView(s, o).name === 'Test Court of Assists')!;
    const lives = [s.players[0]!.life, s.players[1]!.life];
    const hand = s.zones[0]!.hand.length;
    for (const assist of script.assists!) {
      for (const action of expandAssist(project(s, 0), 0, court, assist)) s = act(s, action).state;
    }
    expect(s.players[1]!.life).toBe(lives[1]! - 2);
    expect(s.players[0]!.life).toBe(lives[0]! + 2);
    expect(s.objects[court]!.counters.charge).toBe(1);
    expect(s.designations.monarch).toBe(0);
    expect(s.zones[0]!.hand.length).toBe(hand + 1);
    expect(s.players[1]!.counters.poison).toBe(1);
  });

  it('refuses a manualOnly script that still automates abilities', () => {
    expect(unsupportedScriptFeatures({ ...script, abilities: [{ kind: 'noMaxHandSize' }] })).not.toEqual([]);
    expect(unsupportedScriptFeatures(script)).toEqual([]);
  });
});
