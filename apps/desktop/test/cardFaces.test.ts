import { describe, expect, it } from 'vitest';
import { fixtures, type ObjectView } from '@mtg-runner/engine';
import { otherFaceIndexes } from '../src/ui/cardFaces';

function view(over: Partial<ObjectView> = {}): ObjectView {
  return {
    objectId: 1,
    cardId: 1,
    oracleId: 'test-soldier-dfc',
    name: 'Test Fabled Soldier',
    owner: 1,
    controller: 1,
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
    scripted: true,
    attacking: null,
    blocking: [],
    attachedTo: null,
    faceIndex: 0,
    ...over,
  };
}

describe('otherFaceIndexes', () => {
  it('has nothing to show for a single-faced card', () => {
    expect(otherFaceIndexes(view({ oracleId: 'bear' }), fixtures.TEST_BEAR)).toEqual([]);
  });

  it('offers the back while the front is up, and the front once transformed', () => {
    expect(otherFaceIndexes(view(), fixtures.TEST_SOLDIER_DFC)).toEqual([1]);
    expect(otherFaceIndexes(view({ faceIndex: 1 }), fixtures.TEST_SOLDIER_DFC)).toEqual([0]);
  });

  it('never shows the faces of a face-down card', () => {
    expect(otherFaceIndexes(view({ faceDown: true }), fixtures.TEST_SOLDIER_DFC)).toEqual([]);
  });

  it('has nothing to show without a definition', () => {
    expect(otherFaceIndexes(view(), undefined)).toEqual([]);
  });
});
