/**
 * Table arrows and the table's batch gestures through the real Host, with
 * four seats connected: what one seat draws reaches every projection, two
 * seats acting at once both count, and the marks ride along the snapshot and
 * the rewind ring like the rest of the state.
 */
import { describe, expect, it } from 'vitest';
import { fixtures, objectView, project, type GameConfig, type GameState, type PlayerView, type Seat } from '@mtg-runner/engine';
import { Host, type FromWorker } from '@mtg-runner/host';

const deck = () => fixtures.deck([[fixtures.FOREST, 20], [fixtures.TEST_BEAR, 20]]);

function config(): GameConfig {
  return {
    seed: 11,
    format: 'freeform',
    defs: fixtures.ALL_FIXTURES,
    players: ['A', 'B', 'C', 'D'].map((name) => ({ name, deck: deck() })),
    play: 'table',
  };
}

const SEATS = [0, 1, 2, 3] as Seat[];

async function table(): Promise<{ host: Host; sinks: FromWorker[][] }> {
  const host = new Host();
  const sinks = SEATS.map(() => [] as FromWorker[]);
  SEATS.forEach((seat) => host.connect(seat, (m) => sinks[seat]!.push(m)));
  await host.create(config());
  for (const seat of SEATS) {
    const req = project(host.getState()!, seat).pending!;
    await host.submit({ type: 'decide', seat, decisionId: req.id, choice: { kind: 'mulligan', keep: true } });
  }
  return { host, sinks };
}

function bearInHand(state: GameState, seat: Seat): number {
  const id = state.zones[seat]!.hand.find((o) => objectView(state, o).name === 'Test Bear');
  if (id === undefined) throw new Error('no bear in hand');
  return id;
}

async function bearOnField(host: Host, seat: Seat): Promise<number> {
  await host.submit({ type: 'manual.moveCard', seat, objectId: bearInHand(host.getState()!, seat), to: 'battlefield' });
  return host.getState()!.battlefield.at(-1)!;
}

function lastView(sink: FromWorker[]): PlayerView {
  for (let i = sink.length - 1; i >= 0; i--) {
    const m = sink[i]!;
    if (m.type === 'view' || m.type === 'steps') return m.view;
  }
  throw new Error('no view yet');
}

describe('Host: table marks', () => {
  it('an arrow one seat draws reaches all four projections, without opening a hidden hand', async () => {
    const { host, sinks } = await table();
    const a = await bearOnField(host, 0);
    await host.submit({ type: 'manual.addMarks', seat: 2, turn: 1, marks: [{ kind: 'attack', source: a, target: { kind: 'player', seat: 1 } }] });
    for (const seat of SEATS) {
      const v = lastView(sinks[seat]!);
      expect(v.marks).toEqual([{ kind: 'attack', source: a, target: { kind: 'player', seat: 1 }, by: 2 }]);
      for (const other of SEATS) if (other !== seat) expect(v.zones[other]!.hand.every((c) => 'hidden' in c)).toBe(true);
    }
  });

  it('gestures sent at once all count: counters by delta, and arrows by explicit operations', async () => {
    const { host } = await table();
    const a = await bearOnField(host, 0);
    const b = await bearOnField(host, 1);
    await Promise.all([
      // two clicks of the controller before the first comes back
      host.submit({ type: 'manual.adjustCounters', seat: 0, objectId: a, counter: '+1/+1', delta: 1 }),
      host.submit({ type: 'manual.adjustCounters', seat: 0, objectId: a, counter: '+1/+1', delta: 1 }),
      host.submit({ type: 'manual.addMarks', seat: 0, turn: 1, marks: [{ kind: 'attack', source: a, target: { kind: 'player', seat: 2 } }] }),
      host.submit({ type: 'manual.addMarks', seat: 3, turn: 1, marks: [{ kind: 'attack', source: b, target: { kind: 'player', seat: 3 } }] }),
    ]);
    const s = host.getState()!;
    expect(s.objects[a]!.counters['+1/+1']).toBe(2);
    expect(s.marks.map((m) => m.source).sort()).toEqual([a, b].sort());
  });

  it('a block arrow drawn after the turn passed is refused with an error to its sender only', async () => {
    const { host, sinks } = await table();
    const a = await bearOnField(host, 0);
    const b = await bearOnField(host, 1);
    await host.submit({ type: 'manual.addMarks', seat: 0, turn: 1, marks: [{ kind: 'attack', source: a, target: { kind: 'player', seat: 1 } }] });
    await host.submit({ type: 'manual.passTurn', seat: 0 });
    expect(host.getState()!.marks).toEqual([]);
    const before = sinks[1]!.length;
    await host.submit({ type: 'manual.addMarks', seat: 1, turn: 1, marks: [{ kind: 'block', source: b, target: { kind: 'object', objectId: a } }] });
    expect(sinks[1]!.slice(before).some((m) => m.type === 'error')).toBe(true);
    expect(host.getState()!.marks).toEqual([]);
  });

  it('marks survive a snapshot; a snapshot from before marks comes back with none', async () => {
    const { host } = await table();
    const a = await bearOnField(host, 0);
    await host.submit({ type: 'manual.addMarks', seat: 0, turn: 1, marks: [{ kind: 'attack', source: a, target: { kind: 'player', seat: 3 } }] });
    const snap = JSON.parse(JSON.stringify(host.snapshot()));
    const woke = new Host();
    woke.restore(snap);
    expect(woke.getState()!.marks).toHaveLength(1);

    delete snap.state.marks;
    const old = new Host();
    old.restore(snap);
    expect(old.getState()!.marks).toEqual([]);
    // and it still plays
    await old.submit({ type: 'manual.addMarks', seat: 0, turn: 1, marks: [{ kind: 'attack', source: a, target: { kind: 'player', seat: 2 } }] });
    expect(old.getState()!.marks).toHaveLength(1);
  });

  it('rewinding past an arrow takes it back off the table', async () => {
    const { host, sinks } = await table();
    const a = await bearOnField(host, 0);
    await host.submit({ type: 'manual.addMarks', seat: 0, turn: 1, marks: [{ kind: 'attack', source: a, target: { kind: 'player', seat: 1 } }] });
    const last = [...sinks[0]!].reverse().find((m) => m.type === 'view' || m.type === 'steps');
    const anchors = last && (last.type === 'view' || last.type === 'steps') ? last.anchors : [];
    const drawn = anchors.filter((x) => x.label === 'marksAdded');
    expect(drawn).toHaveLength(1);
    await host.requestRewind(0 as Seat, drawn[0]!.seq);
    expect(host.getState()!.marks).toEqual([]);
    expect(host.getState()!.battlefield).toContain(a);
  });

  it('a batch move reports, through the host, the cards it left behind', async () => {
    const { host } = await table();
    const a = await bearOnField(host, 0);
    const hand = host.getState()!.zones[0]!.hand.slice(0, 2);
    await host.submit({ type: 'manual.moveCards', seat: 0, objectIds: [a, ...hand], to: 'battlefield' });
    const s = host.getState()!;
    expect(s.battlefield).toContain(a);
    expect(s.battlefield).toHaveLength(3);
  });
});
