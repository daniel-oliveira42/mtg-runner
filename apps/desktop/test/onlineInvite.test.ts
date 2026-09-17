import { describe, expect, it } from 'vitest';
import { buildClientInvite, parseOnlineInvite } from '../src/game/onlineInvite';

describe('parseOnlineInvite', () => {
  it('reads a client lobby link with optional seat', () => {
    expect(parseOnlineInvite('https://mesa.example/?room=abc&lobby=tok')).toEqual({
      kind: 'lobby',
      roomId: 'abc',
      lobby: 'tok',
    });
    expect(parseOnlineInvite('https://mesa.example/?room=abc&lobby=tok&seat=2')).toEqual({
      kind: 'lobby',
      roomId: 'abc',
      lobby: 'tok',
      seat: 2,
    });
  });

  it('reads an edge lobby URL', () => {
    expect(parseOnlineInvite('https://edge.example/rooms/rr?lobby=secret')).toEqual({
      kind: 'lobby',
      roomId: 'rr',
      lobby: 'secret',
    });
  });

  it('reads a post-start seat WebSocket URL', () => {
    const parsed = parseOnlineInvite('wss://edge.example/rooms/rr?seat=1&token=seat-tok');
    expect(parsed).toEqual({
      kind: 'seat',
      url: 'wss://edge.example/rooms/rr?seat=1&token=seat-tok',
      seat: 1,
    });
  });

  it('builds a shareable client invite', () => {
    expect(buildClientInvite('https://mesa.example', '/', 'abc', 'tok')).toBe(
      'https://mesa.example/?room=abc&lobby=tok',
    );
    expect(buildClientInvite('https://mesa.example', '/', 'abc', 'tok', 3)).toBe(
      'https://mesa.example/?room=abc&lobby=tok&seat=3',
    );
  });
});
