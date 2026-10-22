import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanNickname, DEFAULT_SETTINGS, loadSettings, NICKNAME_MAX, saveSettings, stepCardSize } from '../src/game/settings';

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
    expect(loadSettings()).toMatchObject({ language: 'pt-BR', animationSpeed: 2, permanentsDisplay: 'visiveis' });
    localStorage.setItem('mtg-runner:settings', JSON.stringify({ language: 'fr' }));
    expect(loadSettings().language).toBe('pt-BR');
  });
  it('defaults to DEFAULT_SETTINGS when nothing is stored', () => {
    vi.stubGlobal('localStorage', memoryStorage());
    expect(loadSettings()).toEqual(DEFAULT_SETTINGS);
  });

  it('round-trips a full settings object through localStorage', () => {
    vi.stubGlobal('localStorage', memoryStorage());
    const custom = { ...DEFAULT_SETTINGS, language: 'en', animationSpeed: 2, effectIntensity: 'reduced', showCardNameOverlay: true, playmat: 'roxo-arcano', tableLayout: 'classica', permanentsDisplay: 'reduzido', cardSize: 'g', landsPosition: 'acima', handHeight: 'compacta', turnAlertNotification: true, turnAlertVolume: 25 } as const;
    saveSettings({ ...custom, followActivePlayer: true });
    expect(loadSettings()).toEqual({ ...custom, followActivePlayer: true });
  });

  it('falls back to defaults for an unrecognized enum value (corrupt/old storage)', () => {
    vi.stubGlobal('localStorage', memoryStorage());
    localStorage.setItem('mtg-runner:settings', JSON.stringify({ animationSpeed: 99, effectIntensity: 'garbled', playmat: 'nope', tableLayout: 'triptych', permanentsDisplay: 'chips', cardSize: 'xl', landsPosition: 'meio', handHeight: 7 }));
    expect(loadSettings()).toEqual(DEFAULT_SETTINGS);
  });

  it('shows every permanent unless the compact table was chosen, preserving the rest', () => {
    vi.stubGlobal('localStorage', memoryStorage());
    for (const permanentsDisplay of [undefined, null, 'chips', 'grid', 1, true]) {
      localStorage.setItem('mtg-runner:settings', JSON.stringify({ permanentsDisplay, cardSize: 'g', tableLayout: 'classica' }));
      expect(loadSettings()).toMatchObject({ permanentsDisplay: 'visiveis', cardSize: 'g', tableLayout: 'classica' });
    }
    for (const permanentsDisplay of ['reduzido', 'visiveis'] as const) {
      saveSettings({ ...DEFAULT_SETTINGS, permanentsDisplay });
      expect(loadSettings().permanentsDisplay).toBe(permanentsDisplay);
    }
  });

  it('leaves automatic focus off for old or invalid preferences', () => {
    vi.stubGlobal('localStorage', memoryStorage());
    for (const followActivePlayer of [undefined, 'true', 1, null]) {
      localStorage.setItem('mtg-runner:settings', JSON.stringify({ followActivePlayer }));
      expect(loadSettings().followActivePlayer).toBe(false);
    }
  });

  it('keeps the rules assistant off unless it was turned on', () => {
    vi.stubGlobal('localStorage', memoryStorage());
    expect(loadSettings().rulesAssistant).toBe(false);
    for (const rulesAssistant of [undefined, 'true', 1, null]) {
      localStorage.setItem('mtg-runner:settings', JSON.stringify({ rulesAssistant }));
      expect(loadSettings().rulesAssistant).toBe(false);
    }
    saveSettings({ ...DEFAULT_SETTINGS, rulesAssistant: true });
    expect(loadSettings().rulesAssistant).toBe(true);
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

  it('migrates old preferences and validates alert settings', () => {
    vi.stubGlobal('localStorage', memoryStorage());
    localStorage.setItem('mtg-runner:settings', JSON.stringify({ animationSpeed: 2 }));
    expect(loadSettings()).toMatchObject({ turnAlertSound: true, turnAlertNotification: false, turnAlertVolume: 50, turnAlertBackgroundOnly: true, turnAlertTitle: true });
    localStorage.setItem('mtg-runner:settings', JSON.stringify({ turnAlertSound: 'yes', turnAlertNotification: false, turnAlertVolume: 'loud', turnAlertBackgroundOnly: null, turnAlertTitle: 0 }));
    expect(loadSettings()).toEqual(DEFAULT_SETTINGS);
    localStorage.setItem('mtg-runner:settings', JSON.stringify({ turnAlertVolume: 200 }));
    expect(loadSettings().turnAlertVolume).toBe(100);
    localStorage.setItem('mtg-runner:settings', JSON.stringify({ turnAlertVolume: -5 }));
    expect(loadSettings().turnAlertVolume).toBe(0);
  });
});

describe('stepCardSize', () => {
  it('steps one notch and stops at the ends', () => {
    expect(stepCardSize('m', 1)).toBe('g');
    expect(stepCardSize('m', -1)).toBe('p');
    expect(stepCardSize('g', 1)).toBe('g');
    expect(stepCardSize('p', -1)).toBe('p');
  });
});

describe('nickname', () => {
  it('is tidied the way the room keeps it', () => {
    expect(cleanNickname('  Jean   Paul ')).toBe('Jean Paul');
    expect(cleanNickname('x'.repeat(40))).toHaveLength(NICKNAME_MAX);
    expect(cleanNickname('​')).toBe('');
  });
});
