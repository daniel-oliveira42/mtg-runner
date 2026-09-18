import { describe, expect, it } from 'vitest';
import { artUrlFor } from '../src/game/remoteArt';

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
