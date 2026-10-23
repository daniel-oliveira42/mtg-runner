/**
 * Engine Worker: a thin transport adapter over Host — one sink (postMessage)
 * for whichever seat this UI thread is currently viewing. The multi-viewer
 * logic itself lives in host.ts so it works the same with one local sink
 * (today) or many, over a real transport (V1.2).
 */
import { type PlayerController, type Seat } from '@mtg-runner/engine';
import { LinearBot, RandomController } from '@mtg-runner/ai';
import { parsePolicy } from './autoPass';
import { Host } from './host';
import { WireDelta } from '@mtg-runner/host';
import type { FromWorker, ToWorker } from './protocol';
import { prepareTraining, type CourseId } from './onboarding';

let viewer: Seat | 'god' = 0;
const bots = new Map<Seat, PlayerController>();

// what a batch repeats crosses to the page once (wireDelta.ts): a bot round is dozens of views
const wire = new WireDelta();
const post = (m: FromWorker) => (self as unknown as Worker).postMessage(wire.encode(m));
const host = new Host();
host.connect(viewer, post);

self.onmessage = async (ev: MessageEvent<ToWorker & { training?: CourseId }>) => {
  const m = ev.data;
  switch (m.type) {
    case 'create':
      host.disconnect(viewer);
      viewer = m.viewer;
      if (!m.training) host.connect(viewer, post);
      await host.create(m.config);
      if (m.training) {
        await prepareTraining(host, m.training);
        host.connect(viewer, post);
      }
      return;

    case 'setViewer':
      host.disconnect(viewer);
      viewer = m.viewer;
      // connect() reprojects the CURRENT state immediately: switching viewer
      // must not blank the board nor swallow the pending decision.
      host.connect(viewer, post);
      return;

    case 'bots':
      bots.clear();
      for (const b of m.seats) {
        if (b.profile === 'linear') bots.set(b.seat, new LinearBot(b.seat));
        else if (b.profile === 'random') bots.set(b.seat, new RandomController(b.seed ?? b.seat));
      }
      host.setBots(bots);
      return;

    case 'options': {
      // the policy is a player's, not the viewer's — god view must not fall
      // back to seat 0 (that bug predates ADR-045; fixed alongside it)
      const seat = m.seat ?? (typeof viewer === 'number' ? viewer : 0);
      host.setPolicy(seat, parsePolicy(m.policy));
      // a more yielding policy (F6, drop full control) may unblock this window
      await host.resume();
      return;
    }

    case 'apply':
      {
        const error = await host.submit(m.action);
        if (m.requestId) {
          const player = m.action.type === 'manual.adjustLife' || m.action.type === 'manual.setLife' ? m.action.player : undefined;
          const life = player === undefined ? undefined : host.getState()?.players[player]?.life;
          postMessage({ type: 'actionResult', requestId: m.requestId, ok: !error, ...(life === undefined ? {} : { life }) } satisfies FromWorker);
        }
      }
      return;
    case 'rewindRequest': {
      const seat = typeof viewer === 'number' ? viewer : 0;
      await host.requestRewind(seat, m.to);
      return;
    }
    case 'rewindRespond': {
      const seat = typeof viewer === 'number' ? viewer : 0;
      await host.respondRewind(seat, m.id, m.accept);
      return;
    }
    case 'ping':
      // solo: the bots don't look, but the player sees their own ping the same way the table would
      host.ping(typeof viewer === 'number' ? viewer : 0, m.target);
      return;
    case 'awayAct':
    case 'connect':
    case 'restart':
    case 'restartRespond':
      return;
  }
};
