import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const hooks = vi.hoisted(() => ({ cleanups: [] as (() => void)[] }));
vi.mock('react', () => ({
  useEffect: (effect: () => (() => void) | undefined) => { const cleanup = effect(); if (cleanup) hooks.cleanups.push(cleanup); },
  useSyncExternalStore: (_subscribe: unknown, snapshot: () => unknown) => snapshot(),
}));
vi.mock('../src/game/accessIdentity', () => ({ useAccessIdentity: () => ({ email: 'ana@example.com', name: 'Ana' }) }));
vi.mock('../src/game/edgeBase', () => ({ edgeHttpBase: () => '/api/edge' }));
vi.mock('../src/game/playerProfile', () => ({ playerNickname: () => 'Ana' }));

function answer(open = true) {
  return Response.json({ members: [{ id: 'ana', name: 'Ana', days: 1 }], selfId: open ? 'ana' : null, open });
}

beforeEach(() => {
  vi.resetModules();
  vi.useFakeTimers();
  vi.setSystemTime(new Date('2026-11-09T15:00:00Z'));
});
afterEach(() => {
  hooks.cleanups.splice(0).forEach(cleanup => cleanup());
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

async function presence(hidden = false, open = true) {
  const doc = Object.assign(new EventTarget(), { visibilityState: hidden ? 'hidden' : 'visible' });
  vi.stubGlobal('document', doc);
  const fetcher = vi.fn(async () => answer(open));
  vi.stubGlobal('fetch', fetcher);
  const module = await import('../src/game/betaHonors');
  module.useBetaPresence();
  // Await any in-flight operation without triggering a second visit.
  const settled = () => module.fetchBetaHonors();
  return { doc, fetcher, settled, module };
}

describe('foreground beta presence', () => {
  it('does not count an abandoned hidden tab, and counts once when returning', async () => {
    const { doc, fetcher, settled } = await presence(true);
    expect(fetcher).not.toHaveBeenCalled();
    vi.setSystemTime(new Date('2026-11-15T15:00:00Z'));
    expect(fetcher).not.toHaveBeenCalled();
    doc.visibilityState = 'visible';
    doc.dispatchEvent(new Event('visibilitychange'));
    await settled();
    expect(fetcher).toHaveBeenCalledOnce();
    doc.dispatchEvent(new Event('pointerdown'));
    doc.dispatchEvent(new Event('keydown'));
    expect(fetcher).toHaveBeenCalledOnce();
  });

  it('counts a new day only after foreground activity, and cleans up its listeners', async () => {
    const { doc, fetcher, settled } = await presence();
    await settled();
    expect(fetcher).toHaveBeenCalledOnce();
    vi.setSystemTime(new Date('2026-11-10T15:00:00Z'));
    expect(fetcher).toHaveBeenCalledOnce();
    doc.dispatchEvent(new Event('keydown'));
    await settled();
    expect(fetcher).toHaveBeenCalledTimes(2);
    hooks.cleanups.splice(0).forEach(cleanup => cleanup());
    vi.setSystemTime(new Date('2026-11-11T15:00:00Z'));
    doc.dispatchEvent(new Event('pointerdown'));
    expect(fetcher).toHaveBeenCalledTimes(2);
  });

  it('does not keep requesting enrollment after the beta is closed', async () => {
    const { doc, fetcher, settled } = await presence(false, false);
    await settled();
    vi.setSystemTime(Date.now() + 60_000);
    doc.dispatchEvent(new Event('pointerdown'));
    expect(fetcher).toHaveBeenCalledOnce();
  });

  it('serializes a visit behind an in-flight read instead of dropping it', async () => {
    vi.stubGlobal('fetch', vi.fn());
    const module = await import('../src/game/betaHonors');
    let release: (response: Response) => void = () => {};
    const fetcher = vi.fn().mockImplementationOnce(() => new Promise<Response>(resolve => { release = resolve; })).mockResolvedValue(answer());
    vi.stubGlobal('fetch', fetcher);
    const read = module.fetchBetaHonors();
    const visit = module.fetchBetaHonors('Ana');
    release(answer());
    await Promise.all([read, visit]);
    expect(fetcher.mock.calls.map(([url, init]) => [url, init.method])).toEqual([
      ['/api/edge/beta-honors', 'GET'], ['/api/edge/beta-honors/visit', 'POST'],
    ]);
  });

  it('retains the homage when an update fails', async () => {
    const { module, settled } = await presence();
    await settled();
    const previous = module.useBetaHonors().data;
    vi.stubGlobal('fetch', vi.fn().mockRejectedValue(new TypeError('offline')));
    await module.fetchBetaHonors();
    expect(module.useBetaHonors()).toEqual({ status: 'error', data: previous });
  });
});
