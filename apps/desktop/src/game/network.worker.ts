/**
 * Network client Worker: a thin adapter over NetworkRelay, the same way
 * engine.worker.ts is a thin adapter over Host. Picking this Worker instead
 * of engine.worker.ts is how a client joins a real networked game instead of
 * playing locally (V1.2 passo 3a) — useTable.ts is otherwise unaware of the
 * difference, since both speak protocol.ts's ToWorker/FromWorker.
 */
import { NetworkRelay } from './networkRelay';
import type { FromWorker, ToWorker } from './protocol';

const relay = new NetworkRelay({ post: (m: FromWorker) => (self as unknown as Worker).postMessage(m) });

self.onmessage = (ev: MessageEvent<ToWorker>) => relay.handle(ev.data);
