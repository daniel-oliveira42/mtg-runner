/**
 * F6 (`passTurn`) must end the turn it was armed on and NOT the next one.
 *
 * The table reported the failure as a discard bug: with 8 cards in hand the
 * "Mão acima do limite" prompt opened before any play was possible and closed
 * the turn. The discard is only the symptom — `shouldAutoPass` answers priority
 * windows only, so a cleanup discard is the first thing that can stop a seat
 * whose whole turn has been auto-passed. What let that happen is an F6 still
 * armed when the seat's own main 1 arrived.
 */
import { describe, expect, it } from 'vitest';
import {
  fixtures,
  type Action,
  type Choice,
  type DecisionRequest,
  type GameConfig,
  type PlayerController,
  type Seat,
} from '@mtg-runner/engine';
import { DEFAULT_YIELD, Host, type FromWorker } from '@mtg-runner/host';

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

async function driveUntil(host: Host, stop: () => boolean, max = 300): Promise<void> {
  for (let i = 0; i < max; i++) {
    const pending = host.getState()?.pending;
    if (!pending || stop()) return;
    const action: Action = { type: 'decide', seat: pending.seat, decisionId: pending.id, choice: passively(pending) };
    await host.submit(action);
  }
  throw new Error(`driveUntil: passou de ${max} decisões sem parar`);
}

async function atMain(seed: number): Promise<{ host: Host; sinkA: FromWorker[] }> {
  const sinkA: FromWorker[] = [];
  const host = new Host();
  host.connect(0 as Seat, (m) => sinkA.push(m));
  host.connect(1 as Seat, () => {});
  await host.create(config(seed));
  await driveUntil(
    host,
    () => host.getState()!.pending?.kind === 'priority' && host.getState()!.turn.active === 0 && host.getState()!.turn.step === 'main1',
  );
  return { host, sinkA };
}

function latestAnchors(sinkA: FromWorker[]): { seq: number; label: string; seat?: Seat }[] {
  for (let i = sinkA.length - 1; i >= 0; i--) {
    const m = sinkA[i]!;
    if (m.type === 'steps' || m.type === 'view') return m.anchors;
  }
  throw new Error('no anchors seen yet');
}

const armed = { ...DEFAULT_YIELD, passTurn: true, stops: new Set<never>() };

const passiveBot: PlayerController = { decide: async (_view, req) => passively(req) };

describe('passTurn expiry', () => {
  // The solo table: every other seat is a bot, so `drive` never breaks for them
  // and ONE batch can span from the seat's own main 1 all the way back around to
  // its next one. That is the table the report came from.
  it('expires on the seat’s own next main 1 even when one drive spans the whole round', async () => {
    const host = new Host();
    host.connect(0 as Seat, () => {});
    host.setBots(new Map([[1 as Seat, passiveBot]]));
    await host.create(config(7));
    await driveUntil(
      host,
      () => host.getState()!.pending?.kind === 'priority' && host.getState()!.turn.active === 0 && host.getState()!.turn.step === 'main1',
    );
    const armedOn = host.getState()!.turn.number;

    host.setPolicy(0 as Seat, armed);
    await host.resume();

    // The drive that answers this F6 runs uninterrupted past the bot's turn and
    // back into seat 0's next one. `Host.state` is only assigned once that whole
    // batch returns, so an expiry keyed on `this.state.turn.number` still reads
    // the turn the batch STARTED on and never fires.
    const st = host.getState()!;
    expect(st.turn.number).toBeGreaterThan(armedOn);
    expect(st.pending!.seat).toBe(0);
    expect(st.pending!.kind).toBe('priority');
    expect(st.turn.step).toBe('main1');
    expect(st.turn.active).toBe(0);
  });

  it('a second passTurn:true after the first F6 expired does not skip the next own turn', async () => {
    const host = new Host();
    host.connect(0 as Seat, () => {});
    host.setBots(new Map([[1 as Seat, passiveBot]]));
    await host.create(config(7));
    await driveUntil(
      host,
      () => host.getState()!.pending?.kind === 'priority' && host.getState()!.turn.active === 0 && host.getState()!.turn.step === 'main1',
    );

    const armedOn = host.getState()!.turn.number;
    host.setPolicy(0 as Seat, { ...armed, passTurnFrom: armedOn });
    await host.resume();
    const first = host.getState()!;
    expect(first.pending!.kind).toBe('priority');
    expect(first.turn.step).toBe('main1');
    const landedOn = first.turn.number;

    // Same payload the client sends twice under Strict Mode: F6 armed on the
    // ORIGINAL turn, not the one the first drive already landed on.
    host.setPolicy(0 as Seat, { ...armed, passTurnFrom: armedOn });
    await host.resume();

    const st = host.getState()!;
    expect(st.turn.number).toBe(landedOn);
    expect(st.pending!.kind).toBe('priority');
    expect(st.turn.step).toBe('main1');
    expect(st.turn.active).toBe(0);
  });

  it('a policy repost while F6 is armed does not push expiry into the next own turn', async () => {
    const { host } = await atMain(7);
    expect(host.getState()!.turn.number).toBe(1);

    // Seat 1 opts into an upkeep stop so the drive has somewhere to pause
    // INSIDE seat 0's next turn, before seat 0's own main 1 — that is the only
    // window where a repost can move the arming turn forward.
    host.setPolicy(1 as Seat, { ...DEFAULT_YIELD, stops: new Set(['upkeep']) });
    host.setPolicy(0 as Seat, armed);
    await host.resume();

    const st = () => host.getState()!;
    await driveUntil(host, () => st().turn.number === 3 && st().turn.active === 0 && st().pending?.seat === 1);
    expect(st().turn.number).toBe(3);

    // What a stop toggle (or any other yield setter) used to send: the WHOLE
    // policy, passTurn included. Re-stamping the arming turn here made F6
    // survive seat 0's own main 1 and eat the entire turn.
    host.setPolicy(0 as Seat, { ...armed, stops: new Set(['combat']) });
    await host.resume();

    await driveUntil(host, () => st().pending?.seat === 0);
    expect(st().pending!.kind).toBe('priority');
    expect(st().turn.step).toBe('main1');
    expect(st().turn.number).toBe(3);
  });

  it('rewind disarms F6 so the window it lands on is not auto-passed again', async () => {
    const { host, sinkA } = await atMain(7);
    const atMain1 = host.getState()!.pending!;

    // A real decision from seat 0 is what tags a rewind anchor with the seat —
    // exactly what Ctrl+Z ("undo my last decision") aims at.
    await host.submit({ type: 'decide', seat: 0 as Seat, decisionId: atMain1.id, choice: { kind: 'pass' } });
    expect(host.getState()!.turn.number).toBe(1);

    host.setPolicy(0 as Seat, armed);
    const anchor = [...latestAnchors(sinkA)].reverse().find((a) => a.seat === 0);
    expect(anchor).toBeDefined();
    await host.requestRewind(0 as Seat, anchor!.seq);

    // Without the disarm, passTurn beats the holdOnce that rewind arms and the
    // deterministic re-drive runs straight past the window you asked for.
    expect(host.getState()!.pending!.seat).toBe(0);
    expect(host.getState()!.pending!.kind).toBe('priority');
    expect(host.getState()!.turn.step).toBe('main1');
  });
});
