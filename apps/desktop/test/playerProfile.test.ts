import { afterEach, describe, expect, it, vi } from 'vitest';
import { getAccessIdentity, type AccessIdentity } from '../src/game/accessIdentity';
import { nicknameForClaim, playerNickname } from '../src/game/playerProfile';
import { DEFAULT_SETTINGS, getSettings, updateSettings } from '../src/game/settings';

vi.mock('../src/game/accessIdentity', () => ({
  getAccessIdentity: vi.fn(),
  useAccessIdentity: vi.fn(),
}));

afterEach(() => {
  updateSettings(DEFAULT_SETTINGS);
  vi.resetAllMocks();
});

describe('player profile defaults', () => {
  const identity = { email: 'ana@example.com', name: 'Ana Amiga' };

  it('uses the login name unless a manual nickname was chosen', () => {
    expect(playerNickname('', identity)).toBe('Ana Amiga');
    expect(playerNickname('  Maga  ', identity)).toBe('Maga');
    expect(playerNickname('', null)).toBe('');
    expect(playerNickname('', { email: 'ana@example.com' })).toBe('');
    expect(playerNickname('', { ...identity, name: '  Ana   ' + 'x'.repeat(40) })).toBe('Ana ' + 'x'.repeat(20));
  });

  it('waits for login on a direct invite and reads any nickname edited while waiting', async () => {
    let finish!: (identity: AccessIdentity | null) => void;
    vi.mocked(getAccessIdentity).mockReturnValue(new Promise(resolve => { finish = resolve; }));
    const claim = nicknameForClaim();
    updateSettings({ nickname: 'Maga' });
    finish(identity);
    expect(await claim).toBe('Maga');
  });

  it('keeps login defaults out of saved preferences and follows the current account', async () => {
    vi.mocked(getAccessIdentity).mockResolvedValue(identity);
    expect(await nicknameForClaim()).toBe('Ana Amiga');
    expect(getSettings().nickname).toBe('');
    vi.mocked(getAccessIdentity).mockResolvedValue({ email: 'bia@example.com', name: 'Bia' });
    expect(await nicknameForClaim()).toBe('Bia');
    vi.mocked(getAccessIdentity).mockResolvedValue(null);
    expect(await nicknameForClaim()).toBe('');
  });
});
