/**
 * How big does `HostSnapshot` actually get (I4, ADR-048)? `room.ts`'s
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
import { apply, createGame, project, type StepResult } from '@mtg-runner/engine';
import { LinearBot } from '@mtg-runner/ai';
import type { HostSnapshot } from '@mtg-runner/host';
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

describe('HostSnapshot size (I4, ADR-048)', () => {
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
});
