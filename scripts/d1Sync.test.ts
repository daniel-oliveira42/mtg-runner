import { describe, expect, it } from 'vitest';
import { syncPlan, type CardRecord } from './d1Sync';

const card = (id: string, version = 1, extra: Partial<CardRecord> = {}): CardRecord => ({
  oracleId: id,
  card: `('${id}', 'Carta ${id}', '{"v":${version}}', NULL, NULL, 0, 0)`,
  names: [`('carta ${id}', '${id}')`],
  tokens: [],
  emblems: [],
  ...extra,
});

const opts = { target: 'remote:mtg-runner-cards:abc', tokenPrintingIds: ['printing-1'], maxStatementBytes: 80_000 };

describe('D1 card sync', () => {
  it('sends everything the first time, as the full sync always did', () => {
    const plan = syncPlan([card('a'), card('b', 1, { tokens: [`('b', 't', '{}', NULL)`] })], { ...opts, previous: null });
    expect(plan.full).toBe(true);
    expect(plan.changed).toBe(2);
    expect(plan.sql).toContain('INSERT OR REPLACE INTO cards');
    expect(plan.sql).toContain('DELETE FROM card_tokens;\n');
    expect(plan.sql).toContain("DELETE FROM cards WHERE oracle_id IN ('printing-1')");
    expect(Object.keys(plan.manifest.hashes)).toEqual(['a', 'b']);
  });

  it('then sends only what changed, and deletes what is gone', () => {
    const first = syncPlan([card('a'), card('b'), card('gone')], { ...opts, previous: null });
    const next = syncPlan([card('a'), card('b', 2), card('new')], { ...opts, previous: first.manifest });
    expect(next.full).toBe(false);
    expect([next.changed, next.removed]).toEqual([2, 1]);
    expect(next.sql).not.toContain("'a'");
    expect(next.sql).toContain(`'{"v":2}'`);
    expect(next.sql).toContain("('carta new', 'new')");
    // a changed card's names, tokens and emblems are rewritten, never whole tables
    expect(next.sql).toContain("DELETE FROM card_tokens WHERE oracle_id IN ('b', 'new', 'gone')");
    expect(next.sql).toContain("DELETE FROM cards WHERE oracle_id IN ('gone')");
    expect(next.sql).not.toContain('DELETE FROM card_tokens;');
    expect(next.sql).not.toContain('printing-1');
  });

  it('notices a change that is only in the tokens, and sends nothing when nothing changed', () => {
    const first = syncPlan([card('a')], { ...opts, previous: null });
    const same = syncPlan([card('a')], { ...opts, previous: first.manifest });
    expect([same.changed, same.sql]).toEqual([0, '']);
    const token = syncPlan([card('a', 1, { tokens: [`('a', 't', '{}', NULL)`] })], { ...opts, previous: first.manifest });
    expect(token.changed).toBe(1);
    expect(token.sql).toContain('INSERT OR REPLACE INTO card_tokens');
  });

  it('starts over with a full sync for another database, or when asked', () => {
    const first = syncPlan([card('a')], { ...opts, previous: null });
    expect(syncPlan([card('a')], { ...opts, target: 'remote:mtg-runner-cards:new-id', previous: first.manifest }).full).toBe(true);
    expect(syncPlan([card('a')], { ...opts, previous: first.manifest, full: true }).full).toBe(true);
  });
});
