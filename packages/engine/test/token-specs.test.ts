/**
 * `collectTokenSpecs` (ADR-053): the deck bundler needs every `TokenSpec` a
 * card can create so it can look up curated art for each one, without a
 * separate per-card registry duplicating what the script already says.
 */
import { describe, expect, it } from 'vitest';
import { collectTokenSpecs, copiedOracleId, tokenOracleId, type CardDefinition, type FaceScript, type TokenSpec } from '@mtg-runner/engine';

const HUMAN: TokenSpec = { name: 'Human', colors: ['W'], types: ['Creature'], subtypes: ['Human'], power: 1, toughness: 1, keywords: [] };
const TREASURE: TokenSpec = { name: 'Treasure', colors: [], types: ['Artifact'], subtypes: ['Treasure'], keywords: [] };

describe('copy art source ids', () => {
  it('round-trips complete token ids, including a token script hash', () => {
    for (const token of [TREASURE, { ...HUMAN, keywords: ['flying'] }]) {
      const original = tokenOracleId(token);
      const copy = tokenOracleId({ ...token, copyOf: original });
      expect(copiedOracleId(copy)).toBe(original);
      expect(copiedOracleId(tokenOracleId({ ...token, copyOf: copiedOracleId(copy)! }))).toBe(original);
      const legacy = copy.replace(encodeURIComponent(original), original);
      expect(copiedOracleId(legacy)).toBe(original);
    }
    expect(copiedOracleId(tokenOracleId({ ...HUMAN, copyOf: 'real-card' }))).toBe('real-card');
  });
});

function defWithScript(script: FaceScript): CardDefinition {
  return {
    oracleId: 'test-token-source',
    name: 'Test Token Source',
    layout: 'normal',
    colorIdentity: [],
    faces: [{ name: 'Test Token Source', typeLine: 'Creature', supertypes: [], types: ['Creature'], subtypes: [], colors: [], keywords: [], oracleText: '', script }],
  };
}

describe('collectTokenSpecs', () => {
  it('finds a token created by a spell effect', () => {
    const def = defWithScript({ abilities: [{ kind: 'spell', effect: { op: 'createToken', player: 'controller', count: 1, token: HUMAN } }] });
    expect(collectTokenSpecs(def).map((s) => s.name)).toEqual(['Human']);
  });

  it('finds a token created by an assist step', () => {
    const def = defWithScript({ abilities: [], manualOnly: true, assists: [{ label: 'Tesouro', steps: [{ do: 'createToken', token: TREASURE }] }] });
    expect(collectTokenSpecs(def).map((s) => s.name)).toEqual(['Treasure']);
  });

  it('dedupes by tokenOracleId across abilities and assists', () => {
    const def = defWithScript({
      abilities: [
        { kind: 'spell', effect: { op: 'createToken', player: 'controller', count: 1, token: HUMAN } },
        { kind: 'triggered', trigger: { on: 'attacks', which: 'self' }, effect: { op: 'createToken', player: 'controller', count: 2, token: HUMAN } },
      ],
      assists: [{ label: 'outro Humano', steps: [{ do: 'createToken', token: HUMAN }] }],
    });
    expect(collectTokenSpecs(def)).toHaveLength(1);
    expect(tokenOracleId(collectTokenSpecs(def)[0]!)).toBe(tokenOracleId(HUMAN));
  });

  it('excludes copy tokens (ADR-029): they wear the copied card\'s own art', () => {
    const def = defWithScript({ abilities: [{ kind: 'spell', effect: { op: 'createToken', player: 'controller', count: 1, token: { ...HUMAN, copyOf: 'some-real-card' } } }] });
    expect(collectTokenSpecs(def)).toEqual([]);
  });

  it('returns nothing for a card that never creates a token', () => {
    const def = defWithScript({ abilities: [{ kind: 'spell', effect: { op: 'draw', player: 'controller', count: 1 } }] });
    expect(collectTokenSpecs(def)).toEqual([]);
  });
});
