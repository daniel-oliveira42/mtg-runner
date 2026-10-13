import { afterEach, describe, expect, it, vi } from 'vitest';
import { DEFAULT_SETTINGS, loadSettings, saveSettings } from '../src/game/settings';

function memoryStorage(): Storage {
  const data = new Map<string, string>();
  return {
    getItem: (k) => data.get(k) ?? null,
    setItem: (k, v) => void data.set(k, v),
    removeItem: (k) => void data.delete(k),
    clear: () => data.clear(),
    key: (i) => Array.from(data.keys())[i] ?? null,
    get length() {
      return data.size;
    },
  } as Storage;
}

afterEach(() => vi.unstubAllGlobals());

describe('loadSettings / saveSettings', () => {
  it('migrates old settings to Portuguese and rejects invalid language choices', () => {
    vi.stubGlobal('localStorage', memoryStorage());
    localStorage.setItem('mtg-runner:settings', JSON.stringify({ animationSpeed: 2 }));
    expect(loadSettings()).toMatchObject({ language: 'pt-BR', animationSpeed: 2 });
    localStorage.setItem('mtg-runner:settings', JSON.stringify({ language: 'fr' }));
    expect(loadSettings().language).toBe('pt-BR');
  });
  it('defaults to DEFAULT_SETTINGS when nothing is stored', () => {
    vi.stubGlobal('localStorage', memoryStorage());
    expect(loadSettings()).toEqual(DEFAULT_SETTINGS);
  });

  it('round-trips a full settings object through localStorage', () => {
    vi.stubGlobal('localStorage', memoryStorage());
    const custom = { language: 'en', animationSpeed: 2, effectIntensity: 'reduced', showCardNameOverlay: true, playmat: 'roxo-arcano', threeSeatLayout: 'triptych' } as const;
    saveSettings(custom);
    expect(loadSettings()).toEqual(custom);
  });

  it('falls back to defaults for an unrecognized enum value (corrupt/old storage)', () => {
    vi.stubGlobal('localStorage', memoryStorage());
    localStorage.setItem('mtg-runner:settings', JSON.stringify({ animationSpeed: 99, effectIntensity: 'garbled', playmat: 'nope', threeSeatLayout: 'circle' }));
    expect(loadSettings()).toEqual(DEFAULT_SETTINGS);
  });

  it('degrades to defaults / no-op when storage throws', () => {
    vi.stubGlobal('localStorage', {
      getItem: () => {
        throw new Error('blocked');
      },
      setItem: () => {
        throw new Error('blocked');
      },
    });
    expect(loadSettings()).toEqual(DEFAULT_SETTINGS);
    expect(() => saveSettings(DEFAULT_SETTINGS)).not.toThrow();
  });
});
