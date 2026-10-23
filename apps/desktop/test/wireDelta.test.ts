/**
 * The crowded four-seat table on the wire: every seat has 16 permanents out,
 * then one is tapped. Measured before wireDelta.ts: the tap's `steps` message
 * was 197 KB for every seat (two views of ~96 KB, ~58 KB of them definitions);
 * with it, 43 KB.
 */
import { describe, expect, it } from 'vitest';
import { project, type ObjectView, type Seat } from '@mtg-runner/engine';
import { Host, WireDelta, hydrateWire, type FromWorker, type WireCache, type WireMessage } from '@mtg-runner/host';
import { tableConfig } from '../src/game/setup';

async function crowdedTable(sink: (m: FromWorker) => void): Promise<Host> {
  const base = tableConfig(42, 0);
  const host = new Host();
  host.connect(2, sink);
  await host.create({ ...base, play: 'table', players: base.players.map((p) => ({ ...p, manualAllowed: true })) });
  for (let round = 0; round < 30; round++) {
    let decided = false;
    for (const seat of [0, 1, 2, 3] as Seat[]) {
      const req = project(host.getState()!, seat).pending;
      if (!req || req.seat !== seat) continue;
      decided = true;
      const choice = req.kind === 'mulligan' ? { kind: 'mulligan' as const, keep: true } : { kind: req.kind };
      await host.submit({ type: 'decide', seat, decisionId: req.id, choice } as never);
    }
    if (!decided) break;
  }
  for (const seat of [0, 1, 2, 3] as Seat[]) {
    await host.submit({ type: 'manual.draw', seat, player: seat, count: 16 });
    await host.submit({ type: 'manual.moveCards', seat, objectIds: host.getState()!.zones[seat]!.hand.slice(0, 16), to: 'battlefield' });
  }
  return host;
}

const bytes = (m: unknown) => JSON.stringify(m).length;

describe('lean steps on the wire (crowded table)', () => {
  it('a tap sends a fraction of the bytes, and the client rebuilds the same views', async () => {
    const raw: FromWorker[] = [];
    const host = await crowdedTable((m) => raw.push(m));
    const encoder = new WireDelta();
    const cache: WireCache = { defs: {} };
    // what the connection had seen before the tap
    for (const m of raw) hydrateWire(JSON.parse(JSON.stringify(encoder.encode(m))) as WireMessage, cache);
    raw.length = 0;

    const mine = project(host.getState()!, 2).battlefield.find((o: ObjectView) => o.controller === 0)!;
    await host.submit({ type: 'manual.tap', seat: 0, objectId: mine.objectId, tapped: true });
    const tap = raw.find((m) => m.type === 'steps')!;
    const wire = JSON.parse(JSON.stringify(encoder.encode(tap))) as WireMessage;

    expect(bytes(tap)).toBeGreaterThan(150_000);
    expect(bytes(wire)).toBeLessThan(bytes(tap) * 0.25);
    const back = hydrateWire(wire, cache);
    if (tap.type !== 'steps' || back.type !== 'steps') throw new Error('steps');
    // the client reads the same board: every definition in sight, the same objects, the same final view
    for (const id of Object.keys(tap.view.defs)) expect(back.view.defs[id]).toEqual(tap.view.defs[id]);
    const strip = (v: typeof tap.view) => ({ ...v, defs: null });
    expect(strip(back.view)).toEqual(strip(tap.view));
    expect(back.steps.map((s) => s.event)).toEqual(tap.steps.map((s) => s.event));
    expect(strip(back.steps[0]!.view!)).toEqual(strip(tap.steps[0]!.view!));
  });
});
