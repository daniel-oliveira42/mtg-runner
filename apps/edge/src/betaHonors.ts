import { BETA_TRIBUTES, sortedBetaMembers, type BetaHonorsData, type BetaMember } from '../../../shared/betaHonors';

interface BetaEnv {
  BETA_TESTING_OPEN?: string;
  BETA_FOUNDER_ACCOUNTS?: string;
}

interface StoredMember extends BetaMember {
  lastDay: string | null;
}

/** Calendar days in the community's timezone, independent of the visitor's device. */
export function betaDay(now: number): string {
  const parts = new Intl.DateTimeFormat('en-US', {
    timeZone: 'America/Bahia', year: 'numeric', month: '2-digit', day: '2-digit',
  }).formatToParts(now);
  const part = (type: string) => parts.find(p => p.type === type)!.value;
  return `${part('year')}-${part('month')}-${part('day')}`;
}

export function betaDisplayName(value: unknown): string {
  if (typeof value !== 'string') return 'Beta tester';
  const name = value.replace(/[\u0000-\u001f\u007f-\u009f]/g, '').trim().replace(/\s+/g, ' ').slice(0, 32);
  return !name || name.includes('@') ? 'Beta tester' : name;
}

// Keep the existing storage keys when moving the account links into a Worker secret.
function founderAccounts(config?: string): Map<string, string> | null {
  try {
    const links: unknown = JSON.parse(config ?? '');
    if (!links || typeof links !== 'object' || Array.isArray(links)) return null;
    const result = new Map<string, string>();
    for (const [hash, id] of Object.entries(links)) {
      if (!/^[0-9a-f]{64}$/.test(hash) || !BETA_TRIBUTES.some(person => person.id === id)) return null;
      result.set(hash, id);
    }
    if (new Set(result.values()).size !== BETA_TRIBUTES.length || result.size !== BETA_TRIBUTES.length) return null;
    return result;
  } catch {
    return null;
  }
}

async function memberKey(email: string, accounts: ReadonlyMap<string, string>): Promise<string> {
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(email));
  const hash = Array.from(new Uint8Array(digest), byte => byte.toString(16).padStart(2, '0')).join('');
  return `member:${accounts.get(hash) ?? hash}`;
}

/** One durable register for the small beta community; a transaction deduplicates tabs/devices. */
export class BetaHonors implements DurableObject {
  constructor(private readonly ctx: DurableObjectState, private readonly env: BetaEnv) {}

  async fetch(request: Request): Promise<Response> {
    // Only the Worker calls this internal endpoint with an authenticated email.
    if (request.method !== 'POST') return new Response('method', { status: 405 });
    const body = await request.json() as { email: string; name?: unknown; visit: boolean };
    const email = body.email.trim().toLowerCase();
    const accounts = founderAccounts(this.env.BETA_FOUNDER_ACCOUNTS);
    if (!accounts) return Response.json({ error: 'beta honors unavailable' }, { status: 503 });
    const key = await memberKey(email, accounts);
    const open = this.env.BETA_TESTING_OPEN === 'true';
    const day = betaDay(Date.now());
    const result = await this.ctx.storage.transaction(async storage => {
      const members = await storage.list<StoredMember>({ prefix: 'member:' });
      // Old participants are thanked immediately; no historical access count is invented.
      for (const founder of BETA_TRIBUTES) {
        const founderKey = `member:${founder.id}`;
        if (!members.has(founderKey)) {
          const member = { ...founder, days: 0, lastDay: null };
          members.set(founderKey, member);
          await storage.put(founderKey, member);
        }
      }
      let self = members.get(key);
      if (body.visit && open) {
        const founder = BETA_TRIBUTES.find(f => `member:${f.id}` === key);
        self = {
          id: self?.id ?? founder?.id ?? crypto.randomUUID(),
          name: founder?.name ?? betaDisplayName(body.name),
          days: (self?.days ?? 0) + (!self?.lastDay || day > self.lastDay ? 1 : 0),
          lastDay: !self?.lastDay || day > self.lastDay ? day : self.lastDay,
        };
        members.set(key, self);
        await storage.put(key, self);
      }
      return {
        members: sortedBetaMembers([...members.values()].map(({ id, name, days }) => ({ id, name, days }))),
        selfId: self?.id ?? null,
        open,
      } satisfies BetaHonorsData;
    });
    return Response.json(result);
  }
}
