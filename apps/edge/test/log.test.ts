import { describe, expect, it } from 'vitest';
import { edgeLog, redact } from '../src/log';

describe('edge log redact', () => {
  it('scrubs hand, pending, tokens and join URLs — never the caster\'s cards', () => {
    const leaked = redact({
      seat: 0,
      token: 'secret-seat-token',
      lobbyToken: 'secret-lobby',
      pending: { kind: 'priority', options: [{ kind: 'cast', objectId: 1, name: 'Ancestral Recall' }] },
      view: { zones: { 0: { hand: [{ name: 'Black Lotus' }] } } },
      steps: [{ event: { type: 'cardMoved' }, state: { rng: 1 } }],
      url: 'wss://edge.example/rooms/r?seat=0&token=secret-seat-token',
      lobby: 'https://mesa.example/?room=r&lobby=secret-lobby',
      actionType: 'decide',
    });
    const text = JSON.stringify(leaked);
    expect(text).not.toMatch(/Ancestral Recall|Black Lotus|secret-seat-token|secret-lobby/);
    expect(leaked).toMatchObject({
      seat: 0,
      token: '[redacted]',
      lobbyToken: '[redacted]',
      pending: '[redacted]',
      view: '[redacted]',
      steps: '[redacted]',
      url: '[redacted-url]',
      lobby: '[redacted-url]',
      actionType: 'decide',
    });
  });

  it('edgeLog stringifies only the typed bag (no throw)', () => {
    expect(() => edgeLog('rooms.created', { roomId: 'abc', phase: 'lobby' })).not.toThrow();
  });

  it('scrubs a seed that slips in: it replays every shuffle', () => {
    expect(redact({ roomId: 'abc', seed: 1234 })).toEqual({ roomId: 'abc', seed: '[redacted]' });
  });
});
