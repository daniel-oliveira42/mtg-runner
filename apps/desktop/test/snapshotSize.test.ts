/**
 * How big does `HostSnapshot` actually get (I4, ADR-050)? `room.ts`'s
 * `persist()` writes it to Durable Object storage after every action, so this
 * is the number that decides whether the naive "just snapshot GameState" design
 * needs splitting before it becomes a problem, not after.
 *
 * `wrangler.toml` puts `Room` on the SQLite storage backend
 * (`new_sqlite_classes`), whose per-key/value limit is 2 MiB — NOT the 128 KiB
 * limit of the legacy KV-backed DO storage
 * (https://developers.cloudflare.com/durable-objects/platform/limits/,
 * https://developers.cloudflare.com/durable-objects/api/sqlite-storage-api/).
 *
 * `GameState.defs` embeds every card definition for all four decks in EVERY
 * snapshot — that part is roughly constant. What actually grows with the game
 * is `objects`/`cards` (tokens, copies, more zones filling up), so driving a
 * real Commander table (real decks, not fixtures, when the bundles are
 * present — see setup.ts's `hasRealDecks`) through ~30 turns is the
 * representative measurement, not a short game.
 */
import { describe, expect, it } from 'vitest';
import { apply, createGame, project, type Action, type Seat, type StepResult } from '@mtg-runner/engine';
import { LinearBot } from '@mtg-runner/ai';
import { Host, type HostSnapshot } from '@mtg-runner/host';
import { SEATS, tableConfig } from '../src/game/setup';

const TURN_CAP = 30;
/** The real SQLite-backend per-value limit (2 MiB), not the legacy KV-backend's 128 KiB. */
const STORAGE_LIMIT_BYTES = 2 * 1024 * 1024;
/**
 * A tighter practical ceiling with headroom over the measured ~534 KiB at 30
 * turns — catches runaway growth (e.g. an unbounded token/copy leak) long
 * before it gets anywhere near the real 2 MiB wall.
 */
const PRACTICAL_CEILING_BYTES = 1 * 1024 * 1024;

describe('HostSnapshot size (I4, ADR-050)', () => {
  it('stays well under the Durable Object per-value storage limit through a long game', async () => {
    const bots = new Map(SEATS.map((s) => [s, new LinearBot(s)]));
    let result: StepResult = createGame(tableConfig(42, 0));
    let guard = 0;

    while (!result.state.over && result.pending && result.state.turn.number < TURN_CAP) {
      if (guard++ >= 20_000) throw new Error(`drove past the decision safety valve before turn ${TURN_CAP}`);
      const req = result.pending;
      const bot = bots.get(req.seat)!;
      const choice = await bot.decide(project(result.state, req.seat), req);
      const next = apply(result.state, { type: 'decide', seat: req.seat, decisionId: req.id, choice });
      if (next.error) throw new Error(`bot ${req.seat} made an illegal choice: ${next.error}`);
      result = next;
    }

    // Shaped exactly like Host.snapshot()'s return value (packages/host/src/host.ts) —
    // policies/passTurnFromTurn/seen are a handful of small records regardless of
    // game length, so `state` is what this measurement is actually about.
    const snap: HostSnapshot = {
      state: result.state,
      policies: [],
      passTurnFromTurn: [],
      defaultFullControl: false,
      seen: [],
    };
    const bytes = JSON.stringify(snap).length;
    // eslint-disable-next-line no-console
    console.log(
      `HostSnapshot after ${result.state.turn.number} turns: ${bytes} bytes (${(bytes / 1024).toFixed(1)} KiB)`,
    );

    expect(bytes).toBeLessThan(PRACTICAL_CEILING_BYTES);
    expect(bytes).toBeLessThan(STORAGE_LIMIT_BYTES);
  }, 20_000);

  /**
   * The rewind ring goes to its own storage key (room.ts `persistGame`), as
   * undo patches chained back from the state. A hand-played turn as long as
   * the in-memory ring allows has to fit whole under `Host.RING_BYTES_CAP`,
   * so the cap only ever trims something absurd.
   */
  it('a hand-played turn as long as the ring keeps fits whole in its own storage value', async () => {
    const base = tableConfig(42, 0);
    const host = new Host();
    await host.create({ ...base, play: 'table', players: base.players.map(({ manualAllowed: _, ...p }) => p) });
    for (let guard = 0; host.getState()!.turn.number === 0; guard++) {
      if (guard >= 50) throw new Error('pregame did not end');
      const state = host.getState()!;
      for (const seat of SEATS) {
        const req = project(state, seat).pending;
        if (!req || req.seat !== seat) continue;
        const choice = req.kind === 'mulligan' ? { kind: 'mulligan' as const, keep: true } : { kind: 'startingRoll' as const };
        await host.submit({ type: 'decide', seat, decisionId: req.id, choice });
      }
    }

    const ME = host.getState()!.turn.active;
    const play = (a: Action) => host.submit(a);
    let entries = 0;
    for (let i = 0; entries < 500 && i < 400; i++) {
      const s = host.getState()!;
      const seat = SEATS[i % SEATS.length]! as Seat;
      if (s.zones[ME]!.library.length > 0) await play({ type: 'manual.draw', seat: ME, player: ME, count: 1 });
      const card = host.getState()!.zones[ME]!.hand[0];
      if (card !== undefined) await play({ type: 'manual.moveCard', seat: ME, objectId: card, to: 'battlefield' });
      const mine = host.getState()!.battlefield.filter((id) => host.getState()!.objects[id]!.controller === ME);
      const target = mine[i % Math.max(1, mine.length)];
      if (target !== undefined) {
        await play({ type: 'manual.tap', seat: ME, objectId: target, tapped: i % 2 === 0 });
        await play({ type: 'manual.adjustCounters', seat: ME, objectId: target, counter: '+1/+1', delta: 1 });
      }
      await play({ type: 'manual.adjustLife', seat, player: seat, delta: -1 });
      if (i % 5 === 0) {
        await play({
          type: 'manual.createToken',
          seat: ME,
          token: { name: 'Soldier', colors: ['W'], types: ['Creature'], subtypes: ['Soldier'], keywords: [], power: 1, toughness: 1 },
        });
      }
      entries = host.ringSnapshot()!.entries.length;
    }
    expect(host.getState()!.turn.active).toBe(ME);

    const snapBytes = JSON.stringify(host.snapshot()).length;
    const ring = host.ringSnapshot()!;
    const ringBytes = JSON.stringify(ring).length;
    // eslint-disable-next-line no-console
    console.log(
      `rewind ring of ${ring.entries.length} entries: ${ringBytes} bytes (${(ringBytes / 1024).toFixed(1)} KiB); `
        + `HostSnapshot beside it: ${(snapBytes / 1024).toFixed(1)} KiB`,
    );

    expect(ring.entries.length).toBeGreaterThanOrEqual(500);
    expect(ringBytes).toBeLessThan(Host.RING_BYTES_CAP);
    expect(snapBytes).toBeLessThan(STORAGE_LIMIT_BYTES);
  }, 30_000);
});
