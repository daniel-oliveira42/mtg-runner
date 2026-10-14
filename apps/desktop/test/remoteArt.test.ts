import { describe, expect, it } from 'vitest';
import { apply, createGame, fixtures, project } from '@mtg-runner/engine';
import { registerArt } from '../src/game/artRegistry';
import { artUrlFor, missingArt } from '../src/game/remoteArt';

const room = (over: Partial<{ url: string; seat: 0 | 1 | 2 | 3 }> = {}) =>
  ({
    mode: 'network' as const,
    url: 'wss://edge.example/rooms/abc123?seat=2&token=seat-token',
    seat: 2 as const,
    address: 'edge.example',
    ...over,
  }) as never;

describe('artUrlFor (ADR-055)', () => {
  it('turns a room join URL into the room art endpoint', () => {
    expect(artUrlFor(room())).toBe('/api/edge/rooms/abc123/art?seat=2&token=seat-token');
  });

  it('re-escapes a token that arrived escaped', () => {
    expect(artUrlFor(room({ url: 'wss://edge.example/rooms/abc123?seat=0&token=a%2Fb' }))).toContain('token=a%2Fb');
  });

  it('has nothing to fetch for a solo table', () => {
    expect(artUrlFor({ mode: 'solo', yourDeckIndex: 0 } as never)).toBeNull();
    expect(artUrlFor(null)).toBeNull();
  });

  it('has nothing to fetch for a LAN host, which has no rooms or tokens', () => {
    expect(artUrlFor(room({ url: 'ws://192.168.0.10:8080/?seat=1' }))).toBeNull();
  });

  it('survives a join URL it cannot parse', () => {
    expect(artUrlFor(room({ url: 'not a url' }))).toBeNull();
  });
});

describe('missingArt: what to ask the room for again', () => {
  const view = () => {
    let r = createGame({
      seed: 5,
      format: 'freeform',
      play: 'table',
      defs: fixtures.ALL_FIXTURES,
      players: [
        { name: 'A', deck: fixtures.deck([[fixtures.TEST_ORACLE, 40]]) },
        { name: 'B', deck: fixtures.deck([[fixtures.TEST_DORK, 40]]) },
      ],
    });
    while (r.pending) r = apply(r.state, { type: 'decide', seat: r.pending.seat, decisionId: r.pending.id, choice: { kind: 'mulligan', keep: true } });
    return { state: r.state, view: project(r.state, 0) };
  };

  it('names the cards in view with no picture, and none of a hidden hand', () => {
    const { state, view: v } = view();
    expect(missingArt(v)).toEqual([fixtures.TEST_ORACLE.oracleId]);
    const played = apply(state, { type: 'manual.moveCard', seat: 1, objectId: state.zones[1]!.hand[0]!, to: 'battlefield' }).state;
    expect(missingArt(project(played, 0))).toEqual([fixtures.TEST_DORK.oracleId, fixtures.TEST_ORACLE.oracleId].sort());
  });

  it('drops a card once its art arrived', () => {
    registerArt({ art: { [fixtures.TEST_ORACLE.oracleId]: 'https://cards.scryfall.io/normal/front/x.jpg' } });
    expect(missingArt(view().view)).toEqual([]);
    expect(missingArt(null)).toEqual([]);
  });
});
