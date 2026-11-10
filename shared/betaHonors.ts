/** Public beta recognition. Identity and access-day accounting stay on the server. */
export const BETA_MILESTONES = [
  { days: 1, title: 'Beta tester' },
  { days: 3, title: 'Presença marcada' },
  { days: 7, title: 'Firme na mesa' },
  { days: 15, title: 'Incansável' },
  { days: 30, title: 'Lenda do beta' },
] as const;

export const BETA_FOUNDERS = [
  { id: 'founder-di', name: 'Di' },
  { id: 'founder-edu', name: 'Edu' },
  { id: 'founder-leo', name: 'Leo' },
] as const;

export const BETA_HONORABLE_MENTIONS = [
  { id: 'honorable-jean', name: 'Jean' },
] as const;

export const BETA_TRIBUTES = [...BETA_FOUNDERS, ...BETA_HONORABLE_MENTIONS];

export interface BetaMember {
  id: string;
  name: string;
  days: number;
}

export interface BetaHonorsData {
  members: BetaMember[];
  selfId: string | null;
  open: boolean;
}

/** Founders keep their base medal even before their first recorded day. */
export function betaProgress(days: number) {
  const count = Number.isFinite(days) ? Math.max(0, Math.floor(days)) : 0;
  let level = 0;
  for (let i = 0; i < BETA_MILESTONES.length; i++) {
    if (count >= BETA_MILESTONES[i]!.days) level = i;
  }
  const current = BETA_MILESTONES[level]!;
  const next = count < current.days ? current : BETA_MILESTONES[level + 1] ?? null;
  const start = count < current.days ? 0 : current.days;
  const fraction = next ? (count - start) / (next.days - start) : 1;
  return { count, level, current, next, remaining: next ? next.days - count : 0, fraction };
}

export function sortedBetaMembers(members: readonly BetaMember[]): BetaMember[] {
  return [...members].sort((a, b) => a.name.localeCompare(b.name, 'pt-BR', { sensitivity: 'base' }) || a.id.localeCompare(b.id));
}
