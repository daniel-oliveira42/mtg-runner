import { afterEach, describe, expect, it, vi } from 'vitest';
import type { Table } from '../src/game/useTable';
import { useShortcuts } from '../src/ui/useShortcuts';

vi.mock('react', () => ({ useEffect: (effect: () => void) => effect() }));
vi.mock('../src/ui/useDismiss', () => ({ useEscapeAdvance: vi.fn(), hasDismissLayer: () => false }));

afterEach(() => vi.unstubAllGlobals());

function shortcuts(passTurn: boolean) {
  let listener: (event: KeyboardEvent) => void = () => {};
  vi.stubGlobal('HTMLElement', class {});
  vi.stubGlobal('window', {
    addEventListener: (_: string, handler: typeof listener) => { listener = handler; },
    removeEventListener: vi.fn(),
  });
  const startPassTurn = vi.fn();
  const setPassTurn = vi.fn();
  const cancelAdvance = vi.fn();
  const table = { passTurn: false, skipAhead: passTurn ? 'nextTurn' : null, startPassTurn, setPassTurn, cancelAdvance } as unknown as Table;
  useShortcuts({ table, onToggleManual: vi.fn(), onToggleHelp: vi.fn(), onTogglePile: vi.fn(), clearBatchSelect: vi.fn(), batchCount: 0 });
  const press = (overrides: Partial<KeyboardEvent> = {}) => {
    const preventDefault = vi.fn();
    listener({ key: 'F6', repeat: false, defaultPrevented: false, target: null, preventDefault, ...overrides } as KeyboardEvent);
    return preventDefault;
  };
  return { press, startPassTurn, setPassTurn, cancelAdvance };
}

describe('F6 pass-turn command', () => {
  it.each([false, true])('starts the command without toggling or cancelling (active: %s)', (active) => {
    const keys = shortcuts(active);
    expect(keys.press()).toHaveBeenCalledOnce();
    expect(keys.startPassTurn).toHaveBeenCalledOnce();
    expect(keys.setPassTurn).not.toHaveBeenCalled();
    expect(keys.cancelAdvance).not.toHaveBeenCalled();
  });

  it('ignores key repeats and already handled events', () => {
    const keys = shortcuts(false);
    keys.press({ repeat: true });
    keys.press({ defaultPrevented: true });
    expect(keys.startPassTurn).not.toHaveBeenCalled();
  });
});

describe('keys of the scripted game', () => {
  function keys(play: 'table' | 'auto') {
    let listener: (event: KeyboardEvent) => void = () => {};
    vi.stubGlobal('HTMLElement', class {});
    vi.stubGlobal('window', {
      addEventListener: (_: string, handler: typeof listener) => { listener = handler; },
      removeEventListener: vi.fn(),
    });
    const setHold = vi.fn();
    const startSkipAhead = vi.fn();
    const table = {
      passTurn: false, skipAhead: null, cancelAdvance: vi.fn(), connected: true, youSeat: 0, holdPriority: false,
      setHold, startSkipAhead,
      snapshot: { view: { play }, pending: { kind: 'priority', seat: 0, id: 1 }, queued: 0 },
    } as unknown as Table;
    useShortcuts({ table, onToggleManual: vi.fn(), onToggleHelp: vi.fn(), onTogglePile: vi.fn(), clearBatchSelect: vi.fn(), batchCount: 0 });
    const press = (key: string) => {
      const preventDefault = vi.fn();
      listener({ key, repeat: false, defaultPrevented: false, target: null, preventDefault } as unknown as KeyboardEvent);
      return preventDefault;
    };
    return { press, setHold, startSkipAhead };
  }

  it('H holds priority and E/B/R skip ahead in the scripted game', () => {
    const k = keys('auto');
    k.press('h');
    for (const key of ['e', 'B', 'r']) k.press(key);
    expect(k.setHold).toHaveBeenCalledOnce();
    expect(k.startSkipAhead.mock.calls.map(([mode]) => mode)).toEqual(['endOfTurn', 'beforeMyTurn', 'actionOrEnd']);
  });

  it('H, E, B and R do nothing at the hand-played table and leave the key alone', () => {
    const k = keys('table');
    for (const key of ['h', 'E', 'b', 'R']) expect(k.press(key)).not.toHaveBeenCalled();
    expect(k.setHold).not.toHaveBeenCalled();
    expect(k.startSkipAhead).not.toHaveBeenCalled();
  });
});
