/**
 * What a `steps` message repeats, sent once. On a crowded four-seat table a
 * single tap sent every seat 197 KB: two views of ~96 KB each, ~58 KB of them
 * card definitions. Both repeats go away for a connection that opts in:
 *
 * - Definitions. One never changes during a game (the engine only adds new
 *   ones), so each view carries only those this connection has not been sent
 *   yet (`defsDelta`). A `view` (connect, rewind, viewer change) still carries
 *   all in sight and starts the count again.
 * - The final view. It is almost always the last step's view; then it is left
 *   out and `viewIsLastStep` says so.
 *
 * The client folds both back with `hydrateWire`, so the rest of it reads full
 * views as before. A connection that did not opt in gets full messages.
 */
import type { CardDefinition, PlayerView } from '@mtg-runner/engine';
import type { FromWorker, ViewStep } from './protocol';

type Defs = PlayerView['defs'];
type Steps = Extract<FromWorker, { type: 'steps' }>;

/** A message as `WireDelta` sends it: a `steps` whose final view is the last step's may leave it out. */
export type WireMessage = FromWorker | (Omit<Steps, 'view'> & { defsDelta: true; viewIsLastStep: true });

/** Definitions are equal by id (they never change), so only their ids are compared. */
function sameView(a: PlayerView, b: PlayerView): boolean {
  const ids = (v: PlayerView) => Object.keys(v.defs).sort().join('|');
  return JSON.stringify({ ...a, defs: null }) === JSON.stringify({ ...b, defs: null }) && ids(a) === ids(b);
}

export class WireDelta {
  private sent: Set<string>;

  /** `known`: definitions the client already holds, e.g. those of the board it is showing */
  constructor(known: Iterable<string> = []) {
    this.sent = new Set(known);
  }

  encode(m: FromWorker): WireMessage {
    if (m.type === 'view') {
      this.sent = new Set(Object.keys(m.view.defs));
      return m;
    }
    if (m.type !== 'steps') return m;
    const fresh = (view: PlayerView): PlayerView => {
      const defs: Defs = {};
      for (const [id, def] of Object.entries(view.defs)) {
        if (this.sent.has(id)) continue;
        this.sent.add(id);
        defs[id] = def;
      }
      return { ...view, defs };
    };
    const last = m.steps.at(-1)?.view;
    const repeat = !!last && sameView(last, m.view);
    const steps = m.steps.map((s): ViewStep => (s.view ? { ...s, view: fresh(s.view) } : s));
    if (!repeat) return { ...m, steps, view: fresh(m.view), defsDelta: true };
    const { view: _final, ...rest } = m;
    return { ...rest, steps, defsDelta: true, viewIsLastStep: true };
  }
}

/** What the client knows: every definition its connection has been sent. */
export interface WireCache {
  defs: Defs;
}

/**
 * Full messages back from `WireDelta`, read in the order it wrote them. Views
 * with no new definition share one `defs` object, and a left-out final view is
 * the last step's own object, so memoized UI sees nothing new.
 */
export function hydrateWire(m: WireMessage, cache: WireCache): FromWorker {
  const full = (view: PlayerView): PlayerView => {
    // a definition never changes, so one already known is kept as it is
    const added = (Object.entries(view.defs) as [string, CardDefinition][]).filter(([id]) => cache.defs[id] === undefined);
    if (added.length) cache.defs = { ...cache.defs, ...Object.fromEntries(added) };
    return { ...view, defs: cache.defs };
  };
  // never forget a definition: the encoder may count on one a full view left out
  if (m.type === 'view') return { ...m, view: full(m.view) };
  if (m.type !== 'steps' || !m.defsDelta) return m as FromWorker;
  const steps = m.steps.map((s): ViewStep => (s.view ? { ...s, view: full(s.view) } : s));
  if ('viewIsLastStep' in m) {
    const { defsDelta: _delta, viewIsLastStep: _last, ...rest } = m;
    return { ...rest, steps, view: steps.at(-1)!.view! };
  }
  const { defsDelta: _delta, ...rest } = m;
  return { ...rest, steps, view: full(m.view) };
}
