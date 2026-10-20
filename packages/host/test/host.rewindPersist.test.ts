/**
 * The rewind ring survives the Durable Object sleeping: `ringSnapshot()` keeps
 * the undo patches beside `snapshot()`, and `restore()` walks them back from
 * the stored state. A ring from another moment is never applied.
 */
import { describe, expect, it } from 'vitest';
import { fixtures, project, tokenArtIdOf, type Action, type GameConfig, type GameState, type Seat } from '@mtg-runner/engine';
import { Host, type FromWorker, type HostRing, type HostSnapshot, type RewindAnchor } from '@mtg-runner/host';
import { applyUndo, diffState } from '../src/undoPatches';

const PROSPER = 0 as Seat;
const GRIST = 1 as Seat;
const THIRD = 2 as Seat;

function config(): GameConfig {
  return {
    seed: 23,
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

type Table = { host: Host; sinks: FromWorker[][] };

function seated(host: Host): FromWorker[][] {
  const sinks: FromWorker[][] = [[], [], []];
  sinks.forEach((sink, seat) => host.connect(seat as Seat, (m) => sink.push(m), { silent: true }));
  return sinks;
}

async function table(): Promise<Table> {
  const host = new Host();
  const sinks = seated(host);
  await host.create(config());
  for (const seat of [PROSPER, GRIST, THIRD]) {
    const req = project(host.getState()!, seat).pending!;
    await host.submit({ type: 'decide', seat, decisionId: req.id, choice: { kind: 'mulligan', keep: true } });
  }
  expect(host.getState()!.turn).toMatchObject({ number: 1, active: PROSPER });
  return { host, sinks };
}

/** What storage hands back after a sleep: both values through a serialization round trip. */
function stored(host: Host): { snap: HostSnapshot; ring: HostRing } {
  return JSON.parse(JSON.stringify({ snap: host.snapshot(), ring: host.ringSnapshot() }));
}

/** A fresh Host over what `host` stored, its seats back on the sockets they kept. */
function wake(host: Host, ring: 'ring' | 'no ring' = 'ring'): Table {
  const { snap, ring: saved } = stored(host);
  const woke = new Host();
  woke.restore(snap, ring === 'ring' ? saved : null);
  const sinks = seated(woke);
  return { host: woke, sinks };
}

function anchors(sink: FromWorker[]): RewindAnchor[] {
  for (let i = sink.length - 1; i >= 0; i--) {
    const m = sink[i]!;
    if (m.type === 'steps' || m.type === 'view') return m.anchors;
  }
  throw new Error('no anchors seen yet');
}

function lastOwn(sink: FromWorker[], seat: Seat): number {
  const a = [...anchors(sink)].reverse().find((x) => x.seat === seat);
  expect(a, `no anchor of seat ${seat}`).toBeDefined();
  return a!.seq;
}

function of<T extends FromWorker['type']>(sink: FromWorker[], type: T): Extract<FromWorker, { type: T }>[] {
  return sink.filter((m): m is Extract<FromWorker, { type: T }> => m.type === type);
}

const life = (host: Host, seat: Seat) => host.getState()!.players[seat]!.life;
const hand = (state: GameState, seat: Seat) => state.zones[seat]!.hand;

/** A busy stretch of one turn: draws, a land and a creature down, taps, a token, counters, life. */
async function busyTurn(host: Host): Promise<void> {
  const play = async (a: Action) => {
    await host.submit(a);
  };
  await play({ type: 'manual.draw', seat: PROSPER, player: PROSPER, count: 2 });
  const [first, second] = hand(host.getState()!, PROSPER);
  await play({ type: 'manual.moveCard', seat: PROSPER, objectId: first!, to: 'battlefield' });
  await play({ type: 'manual.moveCard', seat: PROSPER, objectId: second!, to: 'battlefield' });
  const onField = host.getState()!.battlefield.at(-1)!;
  await play({ type: 'manual.tap', seat: PROSPER, objectId: onField, tapped: true });
  await play({ type: 'manual.adjustCounters', seat: PROSPER, objectId: onField, counter: '+1/+1', delta: 2 });
  await play({
    type: 'manual.createToken',
    seat: PROSPER,
    token: { name: 'Sprout', colors: ['G'], types: ['Creature'], subtypes: ['Plant'], keywords: [], power: 0, toughness: 1 },
  });
  await play({ type: 'manual.mill', seat: GRIST, player: GRIST, count: 3 });
  await play({ type: 'manual.adjustLife', seat: GRIST, player: GRIST, delta: -4 });
  await play({ type: 'manual.shuffle', seat: THIRD, player: THIRD });
}

describe('undo patches', () => {
  it('rebuild every earlier state of a busy turn, also after a JSON round trip', async () => {
    const { host, sinks } = await table();
    const states: GameState[] = [host.getState()!];
    const push = () => states.push(host.getState()!);
    await host.submit({ type: 'manual.draw', seat: PROSPER, player: PROSPER, count: 2 });
    push();
    await busyTurn(host);
    push();
    await host.submit({ type: 'manual.moveCard', seat: PROSPER, objectId: hand(host.getState()!, PROSPER)[0]!, to: 'graveyard' });
    push();
    expect(sinks[PROSPER]!.length).toBeGreaterThan(0);

    for (let i = 1; i < states.length; i++) {
      const [before, after] = [states[i - 1]!, states[i]!];
      const patches = diffState(after, before);
      expect(applyUndo(after, patches)).toEqual(before);
      const json = <T>(v: T): T => JSON.parse(JSON.stringify(v));
      expect(applyUndo(json(after), json(patches))).toEqual(json(before));
    }
  });

  it('keep the common head and tail of an array', () => {
    expect(diffState([1, 2, 3, 4], [2, 3, 4])).toEqual([{ op: 'remove', path: [0] }]);
    expect(diffState([1, 2, 3], [1, 2, 9, 3])).toEqual([{ op: 'add', path: [2], value: 9 }]);
    expect(diffState({ a: 1, b: { c: [1] } }, { b: { c: [1, 2] }, d: 4 })).toEqual([
      { op: 'remove', path: ['a'] },
      { op: 'add', path: ['b', 'c', 1], value: 2 },
      { op: 'add', path: ['d'], value: 4 },
    ]);
  });
});

describe('Host rewind ring across hibernation', () => {
  it('keeps emblem art through hibernation and removes the whole emblem on undo', async () => {
    const { host, sinks } = await table();
    const emblem = { name: 'Keeper Emblem', text: 'Remember.', artId: 'emblem:keeper:0' };
    const before = host.getState()!.battlefield.length;
    await host.submit({ type: 'manual.createEmblem', seat: PROSPER, ...emblem });
    const to = lastOwn(sinks[PROSPER]!, PROSPER);
    const woke = wake(host);
    const seen = project(woke.host.getState()!, THIRD).battlefield.filter((o) => o.name === emblem.name);
    expect(seen.map((o) => [o.controller, tokenArtIdOf(o.oracleId)])).toEqual([[PROSPER, emblem.artId]]);
    await woke.host.requestRewind(PROSPER, to);
    expect(woke.host.getState()!.battlefield).toHaveLength(before);
  });
  it('undoes your own action after snapshot → restore, at once', async () => {
    const { host, sinks } = await table();
    const handBefore = hand(host.getState()!, PROSPER).length;
    await host.submit({ type: 'manual.draw', seat: PROSPER, player: PROSPER, count: 1 });
    const to = lastOwn(sinks[PROSPER]!, PROSPER);

    const woke = wake(host);
    expect(woke.host.ringSnapshot()!.entries.map((e) => e.seq)).toEqual(host.ringSnapshot()!.entries.map((e) => e.seq));
    await woke.host.requestRewind(PROSPER, to);

    expect(of(woke.sinks[PROSPER]!, 'error')).toEqual([]);
    expect(of(woke.sinks[GRIST]!, 'rewound')).toEqual([expect.objectContaining({ by: PROSPER, to })]);
    expect(hand(woke.host.getState()!, PROSPER)).toHaveLength(handBefore);
  });

  it('goes back to exactly the state the entry held, deep in a busy turn', async () => {
    const { host, sinks } = await table();
    await host.submit({ type: 'manual.draw', seat: PROSPER, player: PROSPER, count: 1 });
    const to = lastOwn(sinks[PROSPER]!, PROSPER);
    await busyTurn(host);
    await busyTurn(host);

    // the host that slept and the one that never did undo to the same table
    const woke = wake(host);
    for (const t of [woke, { host, sinks }]) {
      await t.host.requestRewind(PROSPER, to);
      const { id, waiting } = of(t.sinks[GRIST]!, 'rewindPending').at(-1)!;
      expect([...waiting].sort()).toEqual([GRIST, THIRD]);
      await t.host.respondRewind(GRIST, id, true);
      await t.host.respondRewind(THIRD, id, true);
    }
    expect(of(woke.sinks[PROSPER]!, 'rewound')).toHaveLength(1);
    expect(JSON.parse(JSON.stringify(woke.host.getState()))).toEqual(JSON.parse(JSON.stringify(host.getState())));
  });

  it('a request open when the host slept can still be accepted after it wakes', async () => {
    const { host, sinks } = await table();
    const lifeBefore = life(host, GRIST);
    await host.submit({ type: 'manual.draw', seat: PROSPER, player: PROSPER, count: 1 });
    const to = lastOwn(sinks[PROSPER]!, PROSPER);
    await host.submit({ type: 'manual.adjustLife', seat: GRIST, player: GRIST, delta: -5 });
    await host.requestRewind(PROSPER, to);
    const { id } = of(sinks[GRIST]!, 'rewindPending')[0]!;

    const woke = wake(host);
    await woke.host.respondRewind(GRIST, id, true);
    expect(life(woke.host, GRIST)).toBe(lifeBefore);
    for (const sink of woke.sinks) {
      expect(of(sink, 'rewindResolved')).toEqual([{ type: 'rewindResolved', id, by: PROSPER, outcome: 'accepted' }]);
      expect(of(sink, 'rewound')).toEqual([expect.objectContaining({ by: PROSPER, to })]);
    }
  });

  it('without its ring the open request closes as stale, and the anchors are gone', async () => {
    const { host, sinks } = await table();
    const lifeBefore = life(host, GRIST);
    await host.submit({ type: 'manual.draw', seat: PROSPER, player: PROSPER, count: 1 });
    const to = lastOwn(sinks[PROSPER]!, PROSPER);
    await host.submit({ type: 'manual.adjustLife', seat: GRIST, player: GRIST, delta: -5 });
    await host.requestRewind(PROSPER, to);
    const { id } = of(sinks[GRIST]!, 'rewindPending')[0]!;

    const woke = wake(host, 'no ring');
    await woke.host.respondRewind(GRIST, id, true);
    expect(life(woke.host, GRIST)).toBe(lifeBefore - 5);
    for (const sink of woke.sinks) expect(of(sink, 'rewindResolved')).toEqual([{ type: 'rewindResolved', id, by: PROSPER, outcome: 'stale' }]);
    expect(anchors(woke.sinks[PROSPER]!)).toEqual([]);
  });

  it('ignores a ring saved at another moment of the game', async () => {
    const { host, sinks } = await table();
    await host.submit({ type: 'manual.draw', seat: PROSPER, player: PROSPER, count: 1 });
    const old = JSON.parse(JSON.stringify(host.ringSnapshot())) as HostRing;
    await host.submit({ type: 'manual.draw', seat: PROSPER, player: PROSPER, count: 1 });
    expect(anchors(sinks[PROSPER]!).length).toBeGreaterThan(old.entries.length);

    const woke = new Host();
    woke.restore(JSON.parse(JSON.stringify(host.snapshot())), old);
    const back = seated(woke);
    expect(anchors(back[PROSPER]!)).toEqual([]);
    expect(woke.ringSnapshot()!.entries).toEqual([]);
  });

  it('keeps counting seq after a wake, so an old anchor never names a new entry', async () => {
    const { host, sinks } = await table();
    await host.submit({ type: 'manual.draw', seat: PROSPER, player: PROSPER, count: 1 });
    const before = anchors(sinks[PROSPER]!).map((a) => a.seq);

    const woke = wake(host, 'no ring');
    await woke.host.submit({ type: 'manual.draw', seat: PROSPER, player: PROSPER, count: 1 });
    const after = anchors(woke.sinks[PROSPER]!).map((a) => a.seq);
    expect(after.length).toBeGreaterThan(0);
    expect(Math.min(...after)).toBeGreaterThan(Math.max(...before));
  });

  it('a whole busy turn stores in a small fraction of the room for one value', async () => {
    const { host } = await table();
    for (let i = 0; i < 5; i++) await busyTurn(host);
    const ring = host.ringSnapshot()!;
    const ringBytes = JSON.stringify(ring).length;
    const stateBytes = JSON.stringify(host.snapshot()).length;
    expect(ring.entries.length).toBeGreaterThan(40);
    // a few hundred bytes per entry, not a state per entry
    expect(ringBytes).toBeLessThan(stateBytes);
  });

  it('leaves the oldest entries out past the byte cap, and the rest still rebuilds', async () => {
    const { host, sinks } = await table();
    for (let i = 0; i < 3; i++) await busyTurn(host);
    const full = host.ringSnapshot()!;
    const cap = Host.RING_BYTES_CAP;
    try {
      (Host as unknown as { RING_BYTES_CAP: number }).RING_BYTES_CAP = Math.floor(JSON.stringify(full).length / 2);
      const half = host.ringSnapshot()!;
      expect(half.entries.length).toBeLessThan(full.entries.length);
      expect(half.entries.at(-1)!.seq).toBe(full.entries.at(-1)!.seq);

      const woke = new Host();
      woke.restore(JSON.parse(JSON.stringify(host.snapshot())), JSON.parse(JSON.stringify(half)));
      const back = seated(woke);
      expect(anchors(back[PROSPER]!).map((a) => a.seq)).toEqual(half.entries.map((e) => e.seq));
      await woke.requestRewind(PROSPER, lastOwn(sinks[PROSPER]!, PROSPER));
      expect(of(back[PROSPER]!, 'error')).toEqual([]);
      expect(of(back[GRIST]!, 'rewindPending')).toHaveLength(1);
    } finally {
      (Host as unknown as { RING_BYTES_CAP: number }).RING_BYTES_CAP = cap;
    }
  });
});
