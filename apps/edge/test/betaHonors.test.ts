import { createHash } from 'node:crypto';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { BetaHonors, betaDay, betaDisplayName } from '../src/betaHonors';
import { BETA_TRIBUTES, type BetaHonorsData } from '../../../shared/betaHonors';
import * as access from '../src/access';
import worker from '../src/index';
import type { Env } from '../src/room';

// Exercise the account-linking contract with fictional participants.
vi.mock('../../../shared/betaHonors', async importOriginal => ({
  ...await importOriginal<typeof import('../../../shared/betaHonors')>(),
  BETA_TRIBUTES: ['A', 'B', 'C', 'D'].map(letter => ({
    id: 'fixture-' + letter.toLowerCase(),
    name: 'Tester ' + letter,
  })),
}));

const testAccounts = JSON.stringify(Object.fromEntries(BETA_TRIBUTES.map(({ id }) => [
  createHash('sha256').update(`${id}@example.com`).digest('hex'), id,
])));

/** Transactions commit atomically and survive constructing a second object. */
function memoryRegister(open = 'true') {
  const data = new Map<string, unknown>();
  let queue = Promise.resolve();
  const env = { BETA_TESTING_OPEN: open, BETA_FOUNDER_ACCOUNTS: testAccounts };
  const state = { storage: { transaction: (fn: (storage: unknown) => Promise<unknown>) => {
    const operation = queue.then(async () => {
      const draft = structuredClone(data);
      const result = await fn({
        list: async () => structuredClone(draft),
        put: async (key: string, value: unknown) => { draft.set(key, structuredClone(value)); },
      });
      data.clear();
      for (const [key, value] of draft) data.set(key, value);
      return result;
    });
    queue = operation.then(() => undefined, () => undefined);
    return operation;
  } } };
  let register = new BetaHonors(state as never, env);
  return {
    env,
    wake: () => { register = new BetaHonors(state as never, env); },
    visit: async (email = 'ana@example.com', name = 'Ana', visit = true): Promise<BetaHonorsData> =>
      (await register.fetch(new Request('https://internal', {
        method: 'POST', body: JSON.stringify({ email, name, visit }),
      }))).json() as Promise<BetaHonorsData>,
  };
}

beforeEach(() => {
  vi.useFakeTimers();
  vi.setSystemTime(new Date('2026-11-09T15:00:00Z'));
});
afterEach(() => { vi.restoreAllMocks(); vi.useRealTimers(); });

describe('durable beta presence', () => {
  it.each([undefined, 'invalid', '{}', '[]', '{"bad":"fixture-a"}'])(
    'does not write a duplicate member when account links are unavailable (%s)', async config => {
      const transaction = vi.fn();
      const register = new BetaHonors({ storage: { transaction } } as never, {
        BETA_TESTING_OPEN: 'true', BETA_FOUNDER_ACCOUNTS: config,
      });
      const response = await register.fetch(new Request('https://internal', {
        method: 'POST', body: JSON.stringify({ email: 'founder-di@example.com', visit: true }),
      }));
      expect(response.status).toBe(503);
      expect(transaction).not.toHaveBeenCalled();
    },
  );

  it('includes the named tributes without inventing past activity or enrolling a reader', async () => {
    const data = await memoryRegister().visit(undefined, undefined, false);
    expect(data.selfId).toBeNull();
    expect(data.members.map(m => [m.name, m.days])).toEqual(BETA_TRIBUTES.map(m => [m.name, 0]));
  });

  it('deduplicates concurrent tabs and devices, and keeps progress after hibernation', async () => {
    const register = memoryRegister();
    const visits = await Promise.all(Array.from({ length: 5 }, () => register.visit()));
    expect(new Set(visits.map(v => v.selfId)).size).toBe(1);
    expect(visits.map(v => v.members.find(m => m.id === v.selfId)!.days)).toEqual([1, 1, 1, 1, 1]);
    register.wake();
    vi.setSystemTime(new Date('2026-11-15T15:00:00Z'));
    const later = await register.visit();
    expect(later.members.find(m => m.id === later.selfId)!.days).toBe(2);
  });

  it('rolls over at Bahia midnight, not UTC midnight, and ignores clock rollback', async () => {
    const register = memoryRegister();
    vi.setSystemTime(new Date('2026-11-10T02:59:59Z'));
    const first = await register.visit();
    vi.setSystemTime(new Date('2026-11-10T03:00:00Z'));
    const next = await register.visit();
    expect(next.members.find(m => m.id === first.selfId)!.days).toBe(2);
    vi.setSystemTime(new Date('2026-11-09T22:00:00Z'));
    const rollback = await register.visit();
    expect(rollback.members.find(m => m.id === first.selfId)!.days).toBe(2);
    expect(betaDay(Date.parse('2026-11-10T02:59:59Z'))).toBe('2026-11-09');
  });

  it('links all four supplied accounts to their tributes, keeping the approved names', async () => {
    const register = memoryRegister();
    for (const { id } of BETA_TRIBUTES) {
      const email = `${id}@example.com`;
      const result = await register.visit(` ${email.toUpperCase()} `, 'Outro apelido');
      expect(result.selfId).toBe(id);
      expect(result.members).toHaveLength(4);
      expect(result.members.find(m => m.id === id)!.name).not.toBe('Outro apelido');
    }
  });

  it('cannot claim a tribute by copying a nickname, and exposes neither emails nor storage keys', async () => {
    const tribute = BETA_TRIBUTES[0]!;
    const result = await memoryRegister().visit('reader@example.com', tribute.name);
    expect(result.selfId).not.toBe(tribute.id);
    expect(result.members.find(m => m.id === tribute.id)!.days).toBe(0);
    expect(JSON.stringify(result)).not.toMatch(/@|lastDay|member:/);
  });

  it('freezes all counts at the end of beta, without losing tributes or admitting new accounts', async () => {
    const register = memoryRegister();
    const first = await register.visit();
    register.env.BETA_TESTING_OPEN = 'false';
    vi.setSystemTime(new Date('2026-12-01T15:00:00Z'));
    const closed = await register.visit();
    expect(closed.open).toBe(false);
    expect(closed.members).toEqual(first.members);
    const stranger = await register.visit('other@example.com', 'Outra pessoa');
    expect(stranger.selfId).toBeNull();
    expect(stranger.members).toEqual(first.members);
    expect((await memoryRegister(undefined).visit()).open).toBe(true);
    expect((await memoryRegister('').visit()).selfId).toBeNull();
  });

  it('cleans public nicknames without publishing email addresses as names', () => {
    expect(betaDisplayName('  Ana\u0000   Amiga  ')).toBe('Ana Amiga');
    expect(betaDisplayName('ana@example.com')).toBe('Beta tester');
    expect(betaDisplayName(null)).toBe('Beta tester');
    expect(betaDisplayName('A'.repeat(50))).toHaveLength(32);
  });
});

describe('beta HTTP identity boundary', () => {
  const request = (path: string, body?: unknown) => new Request(`https://edge.example${path}`, body ? {
    method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body),
  } : {});

  it('refuses unverified identity, including a client-supplied email or spoofed upgrade', async () => {
    const env = {} as Env;
    expect((await worker.fetch(request('/beta-honors'), env)).status).toBe(401);
    expect((await worker.fetch(request('/beta-honors/visit', { email: 'ana@example.com' }), env)).status).toBe(401);
    const upgrade = new Request('https://edge.example/beta-honors', { headers: { Upgrade: 'websocket' } });
    expect((await worker.fetch(upgrade, env)).status).toBe(401);
  });

  it('uses only the verified email and server clock, and never caches a personalized response', async () => {
    vi.spyOn(access, 'gateAccess').mockResolvedValue({ ok: true, email: 'ana@example.com' });
    const register = memoryRegister();
    let internalBody: Record<string, unknown> = {};
    const env = { BETA_HONORS: {
      idFromName: () => 'founders',
      get: () => ({ fetch: async (req: Request) => {
        internalBody = await req.json() as Record<string, unknown>;
        return Response.json(await register.visit(internalBody.email as string, internalBody.name as string, internalBody.visit as boolean));
      } }),
    } } as unknown as Env;
    const response = await worker.fetch(request('/beta-honors/visit', { email: 'someone-else@example.com', name: 'Ana', days: 30, now: 0 }), env);
    expect(response.status).toBe(200);
    expect(response.headers.get('Cache-Control')).toBe('private, no-store');
    expect(internalBody).toEqual({ email: 'ana@example.com', name: 'Ana', visit: true });
    const data = await response.json() as BetaHonorsData;
    expect(data.members.find(m => m.id === data.selfId)!.days).toBe(1);
    expect((await worker.fetch(request('/beta-honors'), env)).status).toBe(200);
    expect(internalBody.visit).toBe(false);
  });

  it('reports an unavailable register without breaking unrelated routes', async () => {
    vi.spyOn(access, 'gateAccess').mockResolvedValue({ ok: true, email: 'ana@example.com' });
    expect((await worker.fetch(request('/beta-honors'), {} as Env)).status).toBe(503);
    expect((await worker.fetch(request('/health'), {} as Env)).status).toBe(200);
  });
});
