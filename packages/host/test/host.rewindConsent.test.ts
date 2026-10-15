/**
 * Rewind with consent (M10): undoing only your own actions happens at once;
 * undoing anyone else's waits for them to accept, and a refusal, a cancel or
 * any change to the table drops the request. An eliminated seat cannot rewind
 * or restart, and the ring never reaches back across a loss or a turn.
 */
import { describe, expect, it } from 'vitest';
import { fixtures, project, type GameConfig, type Seat } from '@mtg-runner/engine';
import { Host, routeSeatMessage, type FromWorker, type RewindAnchor } from '@mtg-runner/host';

const PROSPER = 0 as Seat;
const GRIST = 1 as Seat;
const THIRD = 2 as Seat;

function config(): GameConfig {
  return {
    seed: 11,
    format: 'freeform',
    defs: fixtures.ALL_FIXTURES,
    players: [
      { name: 'Prosper', deck: fixtures.RED_AGGRO },
      { name: 'Grist', deck: fixtures.GREEN_STOMPY },
      { name: 'Third', deck: fixtures.RED_AGGRO },
    ],
    play: 'table',
  };
}

async function table(): Promise<{ host: Host; sinks: FromWorker[][] }> {
  const host = new Host();
  const sinks: FromWorker[][] = [[], [], []];
  sinks.forEach((sink, seat) => host.connect(seat as Seat, (m) => sink.push(m)));
  await host.create(config());
  for (const seat of [PROSPER, GRIST, THIRD]) {
    const req = project(host.getState()!, seat).pending!;
    await host.submit({ type: 'decide', seat, decisionId: req.id, choice: { kind: 'mulligan', keep: true } });
  }
  expect(host.getState()!.turn).toMatchObject({ number: 1, active: PROSPER });
  for (const sink of sinks) sink.length = 0;
  return { host, sinks };
}

function anchors(sink: FromWorker[]): RewindAnchor[] {
  for (let i = sink.length - 1; i >= 0; i--) {
    const m = sink[i]!;
    if (m.type === 'steps' || m.type === 'view') return m.anchors;
  }
  throw new Error('no anchors seen yet');
}

/** The anchor right before `seat`'s latest action — what Ctrl+Z asks for. */
function lastOwn(sink: FromWorker[], seat: Seat): number {
  const a = [...anchors(sink)].reverse().find((x) => x.seat === seat);
  expect(a, `no anchor of seat ${seat}`).toBeDefined();
  return a!.seq;
}

function of<T extends FromWorker['type']>(sink: FromWorker[], type: T): Extract<FromWorker, { type: T }>[] {
  return sink.filter((m): m is Extract<FromWorker, { type: T }> => m.type === type);
}

const life = (host: Host, seat: Seat) => host.getState()!.players[seat]!.life;
const hand = (host: Host, seat: Seat) => host.getState()!.zones[seat]!.hand.length;

/** Prosper draws a card, then Grist takes 5 — the M10 table. */
async function m10(): Promise<{ host: Host; sinks: FromWorker[][]; to: number; handBefore: number; lifeBefore: number }> {
  const { host, sinks } = await table();
  const handBefore = hand(host, PROSPER);
  const lifeBefore = life(host, GRIST);
  await host.submit({ type: 'manual.draw', seat: PROSPER, player: PROSPER, count: 1 });
  const to = lastOwn(sinks[PROSPER]!, PROSPER);
  await host.submit({ type: 'manual.adjustLife', seat: GRIST, player: GRIST, delta: -5 });
  expect(life(host, GRIST)).toBe(lifeBefore - 5);
  return { host, sinks, to, handBefore, lifeBefore };
}

describe('Host rewind with consent (M10)', () => {
  it('undoing only your own actions happens at once, with no request', async () => {
    const { host, sinks } = await table();
    const before = hand(host, PROSPER);
    await host.submit({ type: 'manual.draw', seat: PROSPER, player: PROSPER, count: 1 });
    await host.requestRewind(PROSPER, lastOwn(sinks[PROSPER]!, PROSPER));

    expect(hand(host, PROSPER)).toBe(before);
    for (const sink of sinks) {
      expect(of(sink, 'rewindPending')).toEqual([]);
      expect(of(sink, 'rewound')).toHaveLength(1);
    }
  });

  it("asks the seat whose action it would undo, and changes nothing until it answers", async () => {
    const { host, sinks, to } = await m10();
    await host.requestRewind(PROSPER, to);

    for (const sink of sinks) {
      expect(of(sink, 'rewindPending')).toEqual([
        expect.objectContaining({ by: PROSPER, to, waiting: [GRIST], accepted: [] }),
      ]);
    }
    expect(of(sinks[PROSPER]!, 'rewound')).toEqual([]);
  });

  it('Grist refuses and keeps the 5 life lost', async () => {
    const { host, sinks, to, lifeBefore } = await m10();
    await host.requestRewind(PROSPER, to);
    const { id } = of(sinks[GRIST]!, 'rewindPending')[0]!;
    await host.respondRewind(GRIST, id, false);

    expect(life(host, GRIST)).toBe(lifeBefore - 5);
    expect(of(sinks[PROSPER]!, 'rewindResolved')).toEqual([{ type: 'rewindResolved', id, by: PROSPER, outcome: 'refused', seat: GRIST }]);
    expect(of(sinks[THIRD]!, 'rewound')).toEqual([]);
  });

  it('Grist accepts and both actions go back', async () => {
    const { host, sinks, to, handBefore, lifeBefore } = await m10();
    await host.requestRewind(PROSPER, to);
    const { id } = of(sinks[GRIST]!, 'rewindPending')[0]!;
    await host.respondRewind(GRIST, id, true);

    expect(life(host, GRIST)).toBe(lifeBefore);
    expect(hand(host, PROSPER)).toBe(handBefore);
    for (const sink of sinks) {
      expect(of(sink, 'rewindResolved')).toEqual([{ type: 'rewindResolved', id, by: PROSPER, outcome: 'accepted' }]);
      expect(of(sink, 'rewound')).toEqual([expect.objectContaining({ by: PROSPER, to })]);
    }
  });

  it('waits for every affected seat, and says who already accepted', async () => {
    const { host, sinks, to, lifeBefore } = await m10();
    await host.submit({ type: 'manual.adjustLife', seat: THIRD, player: THIRD, delta: 1 });
    await host.requestRewind(PROSPER, to);
    const { id, waiting } = of(sinks[GRIST]!, 'rewindPending')[0]!;
    expect([...waiting].sort()).toEqual([GRIST, THIRD]);

    await host.respondRewind(GRIST, id, true);
    expect(life(host, GRIST)).toBe(lifeBefore - 5);
    expect(of(sinks[THIRD]!, 'rewindPending').at(-1)).toMatchObject({ id, waiting: [THIRD], accepted: [GRIST] });

    await host.respondRewind(THIRD, id, true);
    expect(life(host, GRIST)).toBe(lifeBefore);
  });

  it('a new action on the table drops the request', async () => {
    const { host, sinks, to, lifeBefore } = await m10();
    await host.requestRewind(PROSPER, to);
    const { id } = of(sinks[GRIST]!, 'rewindPending')[0]!;

    await host.submit({ type: 'manual.adjustLife', seat: THIRD, player: THIRD, delta: -1 });
    expect(of(sinks[PROSPER]!, 'rewindResolved')).toEqual([{ type: 'rewindResolved', id, by: PROSPER, outcome: 'stale' }]);

    // too late to accept: the table is not what was asked about any more
    await host.respondRewind(GRIST, id, true);
    expect(life(host, GRIST)).toBe(lifeBefore - 5);
    expect(of(sinks[GRIST]!, 'error')).toHaveLength(1);
  });

  it('a refused action does not drop the request', async () => {
    const { host, sinks, to } = await m10();
    await host.requestRewind(PROSPER, to);
    await host.submit({ type: 'manual.tap', seat: THIRD, objectId: 999_999, tapped: true });
    expect(of(sinks[THIRD]!, 'error')).toHaveLength(1);
    expect(of(sinks[PROSPER]!, 'rewindResolved')).toEqual([]);
  });

  it('the requester can cancel; a second request waits for the first to end', async () => {
    const { host, sinks, to } = await m10();
    await host.requestRewind(PROSPER, to);
    const { id } = of(sinks[GRIST]!, 'rewindPending')[0]!;

    await host.requestRewind(GRIST, lastOwn(sinks[GRIST]!, GRIST));
    expect(of(sinks[GRIST]!, 'error')).toHaveLength(1);
    expect(of(sinks[GRIST]!, 'rewound')).toEqual([]);

    await host.respondRewind(PROSPER, id, false);
    expect(of(sinks[GRIST]!, 'rewindResolved')).toEqual([{ type: 'rewindResolved', id, by: PROSPER, outcome: 'cancelled' }]);
    await host.requestRewind(GRIST, lastOwn(sinks[GRIST]!, GRIST));
    expect(of(sinks[GRIST]!, 'rewound')).toHaveLength(1);
  });

  it('a seat that connects while a request is open hears it after the board', async () => {
    const { host, sinks, to } = await m10();
    await host.requestRewind(PROSPER, to);
    host.disconnect(GRIST);
    const back: FromWorker[] = [];
    host.connect(GRIST, (m) => back.push(m));
    expect(back.map((m) => m.type).slice(0, 2)).toEqual(['view', 'rewindPending']);
    expect(of(back, 'rewindPending')[0]).toMatchObject({ by: PROSPER, waiting: [GRIST] });
    expect(of(sinks[PROSPER]!, 'rewindPending')).toHaveLength(1);
  });

  it('a request open when the host slept without its ring is closed as stale for everyone on the first answer', async () => {
    const { host, sinks, to, lifeBefore } = await m10();
    await host.requestRewind(PROSPER, to);
    const { id } = of(sinks[GRIST]!, 'rewindPending')[0]!;

    const woke = new Host();
    woke.restore(JSON.parse(JSON.stringify(host.snapshot())));
    const after: FromWorker[][] = [[], [], []];
    after.forEach((sink, seat) => woke.connect(seat as Seat, (m) => sink.push(m), { silent: true, rebind: true }));

    await woke.respondRewind(GRIST, id, true);
    expect(woke.getState()!.players[GRIST]!.life).toBe(lifeBefore - 5);
    for (const sink of after) expect(of(sink, 'rewindResolved')).toEqual([{ type: 'rewindResolved', id, by: PROSPER, outcome: 'stale' }]);

    // the next request gets a fresh id, never one the clients already closed
    await woke.submit({ type: 'manual.draw', seat: PROSPER, player: PROSPER, count: 1 });
    await woke.submit({ type: 'manual.adjustLife', seat: GRIST, player: GRIST, delta: -1 });
    await woke.requestRewind(PROSPER, lastOwn(after[PROSPER]!, PROSPER));
    expect(of(after[GRIST]!, 'rewindPending')[0]!.id).toBeGreaterThan(id);
  });

  it('an eliminated seat cannot rewind nor restart the game still going on', async () => {
    const { host, sinks } = await table();
    await host.submit({ type: 'manual.draw', seat: THIRD, player: THIRD, count: 1 });
    const to = lastOwn(sinks[THIRD]!, THIRD);
    await host.submit({ type: 'concede', seat: THIRD });
    expect(host.getState()!.players[THIRD]!.lost).toBe(true);
    const seed = host.getState()!.seed;

    await host.requestRewind(THIRD, to);
    await host.restart(THIRD);
    expect(of(sinks[THIRD]!, 'error')).toHaveLength(2);
    expect(of(sinks[PROSPER]!, 'rewound')).toEqual([]);
    expect(of(sinks[PROSPER]!, 'restarted')).toEqual([]);
    expect(host.getState()!.seed).toBe(seed);
  });

  it('never reaches back across a concession', async () => {
    const { host, sinks } = await table();
    await host.submit({ type: 'manual.draw', seat: PROSPER, player: PROSPER, count: 1 });
    const to = lastOwn(sinks[PROSPER]!, PROSPER);
    await host.submit({ type: 'concede', seat: THIRD });

    await host.requestRewind(PROSPER, to);
    expect(host.getState()!.players[THIRD]!.lost).toBe(true);
    expect(of(sinks[PROSPER]!, 'error')).toHaveLength(1);
    expect(anchors(sinks[PROSPER]!).some((a) => a.seq <= to)).toBe(false);
  });

  it('never reaches back across the turn', async () => {
    const { host, sinks } = await table();
    await host.submit({ type: 'manual.draw', seat: PROSPER, player: PROSPER, count: 1 });
    const to = lastOwn(sinks[PROSPER]!, PROSPER);
    await host.submit({ type: 'manual.passTurn', seat: PROSPER });
    expect(host.getState()!.turn.active).toBe(GRIST);

    await host.requestRewind(PROSPER, to);
    expect(host.getState()!.turn.active).toBe(GRIST);
    expect(of(sinks[PROSPER]!, 'error')).toHaveLength(1);
  });

  it('routes request and answer from the connection, not the payload', async () => {
    const { host, sinks, to, lifeBefore } = await m10();
    const reply = { makeBot: () => { throw new Error('no bots'); }, reply: () => {} };
    await routeSeatMessage(host, PROSPER, JSON.stringify({ type: 'rewindRequest', to }), reply);
    const { id } = of(sinks[GRIST]!, 'rewindPending')[0]!;
    // Prosper cannot answer for Grist: from his own socket an accept is a no-op
    await routeSeatMessage(host, PROSPER, JSON.stringify({ type: 'rewindRespond', id, accept: true }), reply);
    expect(life(host, GRIST)).toBe(lifeBefore - 5);
    await routeSeatMessage(host, GRIST, JSON.stringify({ type: 'rewindRespond', id, accept: true }), reply);
    expect(life(host, GRIST)).toBe(lifeBefore);
  });
});
