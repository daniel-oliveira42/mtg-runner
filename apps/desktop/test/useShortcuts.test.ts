import { afterEach, describe, expect, it, vi } from 'vitest';
import type { Table } from '../src/game/useTable';
import { getSettings, updateSettings } from '../src/game/settings';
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

describe('1–4 and 0 switch the focus', () => {
  function keys() {
    let listener: (event: KeyboardEvent) => void = () => {};
    vi.stubGlobal('HTMLElement', class {});
    vi.stubGlobal('window', {
      addEventListener: (_: string, handler: typeof listener) => { listener = handler; },
      removeEventListener: vi.fn(),
    });
    const table = { passTurn: false, skipAhead: null, cancelAdvance: vi.fn(), snapshot: { view: { play: 'table' }, queued: 0 } } as unknown as Table;
    const onVistaKey = vi.fn((key: string) => ['0', '1', '2'].includes(key));
    useShortcuts({ table, onToggleManual: vi.fn(), onToggleHelp: vi.fn(), onTogglePile: vi.fn(), clearBatchSelect: vi.fn(), batchCount: 0, onVistaKey });
    const press = (key: string, mods: Partial<KeyboardEvent> = {}) => {
      const preventDefault = vi.fn();
      listener({ key, repeat: false, defaultPrevented: false, target: null, preventDefault, ...mods } as unknown as KeyboardEvent);
      return preventDefault;
    };
    return { press, onVistaKey };
  }

  it('hands the digit over and takes the key only when it meant a vista', () => {
    const k = keys();
    expect(k.press('2')).toHaveBeenCalledOnce();
    expect(k.press('4')).not.toHaveBeenCalled();
    expect(k.onVistaKey.mock.calls.map(([key]) => key)).toEqual(['2', '4']);
  });

  it('leaves Ctrl/Alt/Cmd + digit to the browser', () => {
    const k = keys();
    k.press('1', { ctrlKey: true });
    k.press('1', { altKey: true });
    k.press('1', { metaKey: true });
    expect(k.onVistaKey).not.toHaveBeenCalled();
  });
});

describe('= and − step the card size', () => {
  it('steps your field’s cards a size up or down, stopping at the ends', () => {
    let listener: (event: KeyboardEvent) => void = () => {};
    vi.stubGlobal('HTMLElement', class {});
    vi.stubGlobal('window', {
      addEventListener: (_: string, handler: typeof listener) => { listener = handler; },
      removeEventListener: vi.fn(),
    });
    const table = { passTurn: false, skipAhead: null, cancelAdvance: vi.fn(), snapshot: { view: { play: 'table' }, queued: 0 } } as unknown as Table;
    useShortcuts({ table, onToggleManual: vi.fn(), onToggleHelp: vi.fn(), onTogglePile: vi.fn(), clearBatchSelect: vi.fn(), batchCount: 0 });
    const press = (key: string, mods: Partial<KeyboardEvent> = {}) =>
      listener({ key, repeat: false, defaultPrevented: false, target: null, preventDefault: vi.fn(), ...mods } as unknown as KeyboardEvent);
    updateSettings({ cardSize: 'm' });
    press('=');
    expect(getSettings().cardSize).toBe('g');
    press('+');
    expect(getSettings().cardSize).toBe('g');
    press('-');
    press('-');
    expect(getSettings().cardSize).toBe('p');
    // Ctrl/Cmd + = / − is the browser's zoom
    press('=', { ctrlKey: true });
    press('=', { metaKey: true });
    expect(getSettings().cardSize).toBe('p');
    updateSettings({ cardSize: 'm' });
  });
});
