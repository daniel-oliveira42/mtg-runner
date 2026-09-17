import { describe, expect, it } from 'vitest';
import { edgeHttpError } from '../src/game/edgeHttp';

function res(status: number, url: string): Response {
  const r = new Response(null, { status });
  Object.defineProperty(r, 'url', { value: url });
  return r;
}

describe('edgeHttpError', () => {
  it('maps Access login and JWT failures', () => {
    expect(edgeHttpError(res(401, 'https://edge.example/rooms'))).toMatch(/Access/);
    expect(edgeHttpError(res(200, 'https://friends.cloudflareaccess.com/cdn-cgi/access/login'))).toMatch(/Access/);
  });

  it('maps POST /rooms rate limit', () => {
    expect(edgeHttpError(res(429, 'https://edge.example/rooms'))).toMatch(/Muitas salas/);
  });

  it('leaves other statuses to the caller', () => {
    expect(edgeHttpError(res(500, 'https://edge.example/rooms'))).toBeNull();
  });
});
