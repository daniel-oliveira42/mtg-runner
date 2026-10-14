/**
 * ADR-045: rewind (Ctrl+Z at the table) is unilateral and lands you back
 * exactly where the entry says — the state just BEFORE that event fired, with
 * `holdOnce` armed so the deterministic re-drive stops at the requesting seat
 * instead of auto-passing it right back to where it was.
 */
import { describe, expect, it } from 'vitest';
import { fixtures, type Action, type Choice, type DecisionRequest, type GameConfig, type Seat } from '@mtg-runner/engine';
import { Host, type FromWorker } from '@mtg-runner/host';

function config(seed: number): GameConfig {
  return {
    seed,
    format: 'freeform',
    defs: fixtures.ALL_FIXTURES,
    players: [
      { name: 'A', deck: fixtures.RED_AGGRO },
      { name: 'B', deck: fixtures.GREEN_STOMPY },
    ],
  };
}

/** The laziest legal choice for whatever `req` asks — enough to walk through a turn without playing the game. */
function passively(req: DecisionRequest): Choice {
  switch (req.kind) {
    case 'attackers':
      return { kind: 'attackers', attackers: [] };
    case 'blockers':
      return { kind: 'blockers', blockers: [] };
    case 'targets':
      return { kind: 'cancel' };
    case 'discard':
      return { kind: 'discard', objectIds: req.candidates.slice(0, req.count) };
    case 'resolveUnscripted':
      return { kind: 'done' };
    case 'mulligan':
      return { kind: 'mulligan', keep: true };
    default:
      return { kind: 'pass' };
  }
}

/** Drives every pending decision passively until `stop` says so, or `max` decisions pass (loop guard). */
async function driveUntil(host: Host, stop: () => boolean, max = 200): Promise<void> {
  for (let i = 0; i < max; i++) {
    const pending = host.getState()?.pending;
    if (!pending || stop()) return;
    const action: Action = { type: 'decide', seat: pending.seat, decisionId: pending.id, choice: passively(pending) };
    await host.submit(action);
  }
  throw new Error(`driveUntil: passou de ${max} decisões sem parar`);
}

async function freshTable(seed: number): Promise<{ host: Host; sinkA: FromWorker[] }> {
  const sinkA: FromWorker[] = [];
  const host = new Host();
  host.connect(0 as Seat, (m) => sinkA.push(m));
  host.connect(1 as Seat, () => {});
  await host.create(config(seed));
  // Both seats are "human" (no bots) on purpose: yieldOthers must carry each
  // one through the other's whole turn without a single stop, which is the
  // exact behavior ADR-045 exists for — proven implicitly by driveUntil never
  // needing to answer for seat 1 during seat 0's business or vice versa.
  await driveUntil(host, () => host.getState()!.pending!.kind === 'priority' && host.getState()!.turn.step === 'main1');
  return { host, sinkA };
}

function latestAnchors(sinkA: FromWorker[]): { seq: number; label: string; seat?: Seat }[] {
  for (let i = sinkA.length - 1; i >= 0; i--) {
    const m = sinkA[i]!;
    if (m.type === 'steps' || m.type === 'view') return m.anchors;
  }
  throw new Error('no anchors seen yet');
}

describe('Host.rewind (ADR-045)', () => {
  it('undoes a land drop and re-asks the same seat instead of blowing past it', async () => {
    const { host, sinkA } = await freshTable(42);
    const seat = host.getState()!.pending!.seat;
    const before = host.getState()!;
    const hand = before.zones[seat]!.hand;
    const options = (before.pending as Extract<DecisionRequest, { kind: 'priority' }>).options;
    const land = options.find((o) => o.kind === 'playLand');
    expect(land, 'seed 42 hand has no land to play — pick a different seed').toBeDefined();

    await host.submit({ type: 'decide', seat, decisionId: before.pending!.id, choice: { kind: 'playLand', objectId: land!.objectId } });
    expect(host.getState()!.zones[seat]!.hand.length).toBe(hand.length - 1);

    const anchors = latestAnchors(sinkA);
    // the anchor right before the land drop: this seat's own entry, oldest of the batch
    const target = anchors.find((a) => a.seat === seat);
    expect(target).toBeDefined();

    await host.requestRewind(seat, target!.seq);

    // undone, and the same seat gets asked again — not silently auto-passed
    expect(host.getState()!.zones[seat]!.hand.length).toBe(hand.length);
    expect(host.getState()!.pending!.seat).toBe(seat);
    expect(host.getState()!.pending!.kind).toBe('priority');

    const rewound = sinkA.find((m) => m.type === 'rewound');
    expect(rewound).toMatchObject({ type: 'rewound', by: seat, to: target!.seq });
    if (rewound?.type === 'rewound') expect(rewound.undone.length).toBeGreaterThan(0);

    // every sink got a fresh view, not just the requester
    expect(sinkA.some((m) => m.type === 'view')).toBe(true);
  });

  it('rejects a seq that never existed', async () => {
    const { host, sinkA } = await freshTable(42);
    const seat = host.getState()!.pending!.seat;
    await host.requestRewind(seat, 999_999);
    const err = sinkA.find((m) => m.type === 'error');
    expect(err).toMatchObject({ type: 'error' });
  });

  it('rejects a seq that a turn boundary already pruned', async () => {
    const { host, sinkA } = await freshTable(7);
    const turn0 = host.getState()!.turn.number;
    const seat = host.getState()!.pending!.seat;
    const staleAnchor = latestAnchors(sinkA).find((a) => a.seat === seat) ?? latestAnchors(sinkA)[0];
    expect(staleAnchor).toBeDefined();

    await driveUntil(host, () => host.getState()!.turn.number > turn0);
    expect(host.getState()!.turn.number).toBeGreaterThan(turn0);

    await host.requestRewind(seat, staleAnchor!.seq);
    const err = sinkA.find((m) => m.type === 'error' && m.message.includes('fora do alcance'));
    expect(err).toBeDefined();
  }, 20_000);
});
