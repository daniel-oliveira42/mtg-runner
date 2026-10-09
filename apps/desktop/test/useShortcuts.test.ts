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
