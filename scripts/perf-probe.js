/**
 * Performance probe for the table, injected before the page's own scripts
 * (`pnpm table:drive serve --probe scripts/perf-probe.js`). Plain browser JS, no imports.
 *
 *   __perf.start()  resets the counters and starts sampling frames
 *   __perf.stop()   stops and returns a summary:
 *     frames   rAF intervals (a frame over 50 ms is a visible hitch)
 *     loaf     long animation frames (≥ 50 ms) and the scripts that held them
 *     input    event timing entries ≥ 16 ms (pointer/key → next paint)
 *     react    commits and component renders, by name (names are minified in a production build)
 *
 * React is watched through the DevTools hook: a component counts as rendered when its fiber
 * carries PerformedWork, and a subtree is walked only when it bubbled that flag up.
 */
(() => {
  const PERFORMED_WORK = 1;
  const COMPONENT_TAGS = new Set([0, 1, 11, 14, 15]);
  const state = { on: false, t0: 0, frames: [], loaf: [], input: [], commits: 0, renders: 0, perCommit: [], byName: new Map() };

  const nameOf = (fiber) => {
    const t = fiber.type;
    if (!t) return '?';
    return t.displayName || t.name || t.type?.displayName || t.type?.name || t.render?.name || '?';
  };
  const walk = (fiber) => {
    for (let f = fiber; f; f = f.sibling) {
      if (COMPONENT_TAGS.has(f.tag) && (f.flags & PERFORMED_WORK)) {
        state.renders++;
        const n = nameOf(f);
        state.byName.set(n, (state.byName.get(n) ?? 0) + 1);
      }
      if (f.child && (f.subtreeFlags & PERFORMED_WORK)) walk(f.child);
    }
  };
  const hook = window.__REACT_DEVTOOLS_GLOBAL_HOOK__ ?? {
    renderers: new Map(),
    supportsFiber: true,
    inject() { return 1; },
    onScheduleFiberRoot() {},
    onCommitFiberRoot() {},
    onCommitFiberUnmount() {},
    onPostCommitFiberRoot() {},
    checkDCE() {},
  };
  const prior = hook.onCommitFiberRoot.bind(hook);
  hook.onCommitFiberRoot = (id, root, ...rest) => {
    if (state.on) {
      state.commits++;
      const before = state.renders;
      const names = state.byName;
      if (state.detail && state.details.length < state.detail) state.byName = new Map();
      const current = root.current;
      if (current.child && (current.subtreeFlags & PERFORMED_WORK)) walk(current.child);
      state.perCommit.push(state.renders - before);
      if (state.byName !== names) {
        state.details.push([...state.byName].sort((a, b) => b[1] - a[1]).slice(0, 25).map(([k, v]) => `${v} ${k}`).join(', '));
        for (const [k, v] of state.byName) names.set(k, (names.get(k) ?? 0) + v);
        state.byName = names;
      }
    }
    return prior(id, root, ...rest);
  };
  window.__REACT_DEVTOOLS_GLOBAL_HOOK__ = hook;

  // one sampling loop at a time, even when a run never reached stop()
  let loop = 0;
  const sample = (id) => {
    const frame = (t) => {
      if (!state.on || id !== loop) return;
      state.frames.push(t);
      requestAnimationFrame(frame);
    };
    requestAnimationFrame(frame);
  };
  try {
    new PerformanceObserver((list) => {
      if (!state.on) return;
      for (const e of list.getEntries()) state.loaf.push(e);
    }).observe({ type: 'long-animation-frame', buffered: false });
  } catch {}
  try {
    new PerformanceObserver((list) => {
      if (!state.on) return;
      for (const e of list.getEntries()) state.input.push(e);
    }).observe({ type: 'event', durationThreshold: 16, buffered: false });
  } catch {}

  const pct = (xs, p) => {
    if (!xs.length) return 0;
    const s = [...xs].sort((a, b) => a - b);
    return Math.round(s[Math.min(s.length - 1, Math.floor((p / 100) * s.length))]);
  };

  window.__perf = {
    start(detail = 0) {
      Object.assign(state, { detail, details: [], on: true, t0: performance.now(), frames: [], loaf: [], input: [], commits: 0, renders: 0, perCommit: [], byName: new Map() });
      sample(++loop);
      return 'ok';
    },
    stop(top = 15) {
      state.on = false;
      const ms = Math.round(performance.now() - state.t0);
      const gaps = state.frames.slice(1).map((t, i) => t - state.frames[i]);
      const scripts = new Map();
      for (const f of state.loaf) for (const s of f.scripts ?? []) {
        const key = `${s.invoker || s.invokerType} @ ${(s.sourceURL || '').split('/').pop()}:${s.sourceFunctionName || ''}`;
        scripts.set(key, (scripts.get(key) ?? 0) + s.duration);
      }
      return {
        ms,
        frames: {
          n: state.frames.length,
          fps: Math.round((state.frames.length / ms) * 1000),
          p50: pct(gaps, 50),
          p95: pct(gaps, 95),
          max: Math.round(Math.max(0, ...gaps)),
          over50: gaps.filter((g) => g > 50).length,
          over100: gaps.filter((g) => g > 100).length,
        },
        loaf: {
          n: state.loaf.length,
          blockingMs: Math.round(state.loaf.reduce((s, f) => s + (f.blockingDuration ?? 0), 0)),
          maxMs: Math.round(Math.max(0, ...state.loaf.map((f) => f.duration))),
          styleLayoutMs: Math.round(state.loaf.reduce((s, f) => s + (f.styleAndLayoutStart ? f.startTime + f.duration - f.styleAndLayoutStart : 0), 0)),
          scripts: [...scripts].sort((a, b) => b[1] - a[1]).slice(0, 8).map(([k, v]) => `${Math.round(v)}ms ${k}`),
        },
        input: state.input.map((e) => `${e.name} ${Math.round(e.duration)}ms (espera ${Math.round(e.processingStart - e.startTime)}, handler ${Math.round(e.processingEnd - e.processingStart)})`).slice(0, 12),
        react: {
          commits: state.commits,
          renders: state.renders,
          perCommit: state.perCommit.slice(0, 40).join(' '),
          details: state.details,
          top: [...state.byName].sort((a, b) => b[1] - a[1]).slice(0, top).map(([k, v]) => `${v} ${k}`),
        },
      };
    },
  };
})();
