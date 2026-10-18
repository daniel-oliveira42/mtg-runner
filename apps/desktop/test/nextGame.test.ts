import { describe, expect, it } from 'vitest';
import { seatOfGameUrl } from '../src/game/nextGame';

describe('seatOfGameUrl', () => {
  it('reads the room, seat and token of a game socket URL', () => {
    expect(seatOfGameUrl('wss://edge.example/rooms/abc123?seat=2&token=t0k')).toEqual({ roomId: 'abc123', seat: 2, token: 't0k' });
    expect(seatOfGameUrl('ws://127.0.0.1:8787/rooms/r1?seat=0&token=x')).toEqual({ roomId: 'r1', seat: 0, token: 'x' });
  });

  it('is null for anything that does not name a seat of a room', () => {
    expect(seatOfGameUrl('not a url')).toBeNull();
    expect(seatOfGameUrl('wss://edge.example/rooms/abc?seat=1')).toBeNull();
    expect(seatOfGameUrl('wss://edge.example/other?seat=1&token=x')).toBeNull();
  });
});
