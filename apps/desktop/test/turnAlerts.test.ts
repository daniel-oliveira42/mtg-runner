import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createGame, fixtures, project, type PlayerView } from '@mtg-runner/engine';
import { DEFAULT_SETTINGS, updateSettings } from '../src/game/settings';
import { installTurnAudioUnlock, playTurnChime, requestTurnNotificationPermission, TurnAlertPresenter, TurnAlertTracker } from '../src/game/turnAlerts';

function view(number: number, active = 0): PlayerView {
  const game = createGame({ seed: 42, format: 'freeform', defs: fixtures.ALL_FIXTURES,
    players: [{ name: 'Ana', deck: fixtures.RED_AGGRO }, { name: 'Beto', deck: fixtures.GREEN_STOMPY }] });
  const result = project(game.state, 0);
  result.turn.number = number;
  result.turn.active = active;
  return result;
}

describe('turn alert tracking', () => {
  it('ignores pregame and opponents, rings once on your own turn and on a consecutive extra turn', () => {
    const tracker = new TurnAlertTracker();
    expect(tracker.observe(view(0), 0, true)).toBe(false);
    expect(tracker.observe(view(1, 1), 0, true)).toBe(false);
    expect(tracker.observe(view(2), 0, true)).toBe(true);
    expect(tracker.observe(view(2), 0, true)).toBe(false);
    expect(tracker.observe(view(3), 0, true)).toBe(true);
  });

  it('uses the local seat rather than the viewer or seat zero', () => {
    expect(new TurnAlertTracker().observe(view(1, 1), 1, true)).toBe(true);
    expect(new TurnAlertTracker().observe(view(1), 1, true)).toBe(false);
  });

  it('never rings on snapshot load or reconnect; rewind and replay cannot duplicate a turn', () => {
    const tracker = new TurnAlertTracker();
    expect(tracker.observe(view(5), 0, false)).toBe(false);
    expect(tracker.observe(view(5), 0, true)).toBe(false);
    expect(tracker.observe(view(6), 0, true)).toBe(true);
    expect(tracker.observe(view(7), 0, false)).toBe(false);
    expect(tracker.observe(view(4), 0, false)).toBe(false);
    expect(tracker.observe(view(6), 0, true)).toBe(false);
    expect(tracker.observe(view(7), 0, true)).toBe(false);
    expect(tracker.observe(view(8), 0, true)).toBe(true);
    // A restart creates a fresh tracker, so turn one can notify again.
    expect(new TurnAlertTracker().observe(view(1), 0, true)).toBe(true);
  });

  it('does not ring for a finished game or eliminated player', () => {
    const over = view(1);
    over.over = { winner: 0 };
    expect(new TurnAlertTracker().observe(over, 0, true)).toBe(false);
    const eliminated = view(1);
    eliminated.players[0].lost = true;
    expect(new TurnAlertTracker().observe(eliminated, 0, true)).toBe(false);
  });
});

const presenters: TurnAlertPresenter[] = [];
const noticeClose = vi.fn();
const requestPermission = vi.fn();
const notifications: { title: string; options: NotificationOptions; onclick?: () => void; close: typeof noticeClose }[] = [];
let focused = false;
let page: EventTarget & { title: string; visibilityState: string; hasFocus: () => boolean };
let browser: EventTarget & { isSecureContext: boolean; focus: ReturnType<typeof vi.fn> };
class FakeNotification {
  static permission: NotificationPermission = 'granted';
  static requestPermission = requestPermission;
  close = noticeClose;
  constructor(public title: string, public options: NotificationOptions) { notifications.push(this); }
}
function presenter() { const result = new TurnAlertPresenter(); presenters.push(result); return result; }

beforeEach(() => {
  updateSettings(DEFAULT_SETTINGS);
  focused = false;
  page = Object.assign(new EventTarget(), { title: 'Mesão', visibilityState: 'hidden', hasFocus: () => focused });
  browser = Object.assign(new EventTarget(), { isSecureContext: true, focus: vi.fn() });
  vi.stubGlobal('document', page);
  vi.stubGlobal('window', browser);
  FakeNotification.permission = 'granted';
  vi.stubGlobal('Notification', FakeNotification);
  notifications.length = 0;
  noticeClose.mockReset();
  requestPermission.mockReset();
});
afterEach(() => {
  for (const item of presenters.splice(0)) item.dispose();
  updateSettings(DEFAULT_SETTINGS);
  vi.unstubAllGlobals();
});

describe('turn alert delivery', () => {
  const options = { ...DEFAULT_SETTINGS, turnAlertSound: false, turnAlertNotification: true };

  it('only delivers in the background, including a visible but unfocused window', async () => {
    const alerts = presenter();
    page.visibilityState = 'visible'; focused = true;
    await alerts.show(2, options);
    expect(notifications).toHaveLength(0);
    expect(page.title).toBe('Mesão');
    focused = false;
    await alerts.show(2, options);
    expect(notifications).toHaveLength(1);
    expect(notifications[0].options).toMatchObject({ body: 'Seu turno começou no Mesão. Turno 2.', silent: true });
    expect(page.title).toBe('Seu turno! · Mesão');
  });

  it('clears the title and notification when focus returns, when disabled, or on disposal', async () => {
    const alerts = presenter();
    await alerts.show(2, options);
    page.visibilityState = 'visible'; focused = true;
    browser.dispatchEvent(new Event('focus'));
    expect(page.title).toBe('Mesão');
    expect(noticeClose).toHaveBeenCalledTimes(1);
    focused = false;
    await alerts.show(3, options);
    updateSettings({ turnAlertTitle: false, turnAlertNotification: false });
    expect(page.title).toBe('Mesão');
    expect(noticeClose).toHaveBeenCalledTimes(2);
    await alerts.show(4, options);
    alerts.dispose();
    expect(page.title).toBe('Mesão');
    expect(noticeClose).toHaveBeenCalledTimes(3);
  });

  it('clicking a notification focuses the table and clears it', async () => {
    const alerts = presenter();
    await alerts.show(2, options);
    notifications[0].onclick?.();
    expect(browser.focus).toHaveBeenCalledOnce();
    expect(page.title).toBe('Mesão');
    expect(noticeClose).toHaveBeenCalledOnce();
  });

  it('requests permission only explicitly; denial and unsupported APIs do not break play', async () => {
    const alerts = presenter();
    FakeNotification.permission = 'default';
    expect(await alerts.show(2, options)).toBe(false);
    expect(requestPermission).not.toHaveBeenCalled();
    requestPermission.mockResolvedValue('denied');
    expect(await requestTurnNotificationPermission()).toBe('denied');
    expect(requestPermission).toHaveBeenCalledOnce();
    vi.stubGlobal('Notification', undefined);
    expect(await alerts.show(3, options)).toBe(false);
    expect(await requestTurnNotificationPermission()).toBe('unsupported');
  });

  it('reports constructor failures, and the preview works in the foreground without changing the title', async () => {
    const alerts = presenter();
    page.visibilityState = 'visible'; focused = true;
    expect(await alerts.show(0, options, true)).toBe(true);
    expect(notifications[0].title).toBe('Teste de aviso de turno');
    expect(page.title).toBe('Mesão');
    vi.stubGlobal('Notification', class extends FakeNotification {
      constructor(title: string, opts: NotificationOptions) { super(title, opts); throw new Error('unavailable'); }
    });
    expect(await alerts.show(0, options, true)).toBe(false);
  });

  it('supports foreground opt-in, independent channels, and translated alerts', async () => {
    updateSettings({ language: 'en' });
    page.visibilityState = 'visible'; focused = true;
    const alerts = presenter();
    await alerts.show(2, { ...options, turnAlertBackgroundOnly: false });
    expect(notifications[0].title).toBe('Your turn!');
    await alerts.show(3, { ...options, turnAlertBackgroundOnly: false, turnAlertNotification: false });
    expect(notifications).toHaveLength(1);
    expect(await playTurnChime(0)).toBe(true);
  });

  it('unlocks audio during a user gesture, honors volume and disconnects finished notes', async () => {
    const oscillators: { onended: () => void; frequency: { value: number }; disconnect: ReturnType<typeof vi.fn>; stop: ReturnType<typeof vi.fn> }[] = [];
    const gains: { gain: { linearRampToValueAtTime: ReturnType<typeof vi.fn> }; disconnect: ReturnType<typeof vi.fn> }[] = [];
    class FakeAudio {
      state = 'suspended'; currentTime = 0; destination = {};
      resume = vi.fn(async () => { this.state = 'running'; });
      createOscillator() {
        const node = { type: '', frequency: { value: 0 }, connect: vi.fn(), disconnect: vi.fn(), start: vi.fn(), stop: vi.fn(), onended: () => {} };
        oscillators.push(node); return node;
      }
      createGain() {
        const node = { gain: { setValueAtTime: vi.fn(), linearRampToValueAtTime: vi.fn(), exponentialRampToValueAtTime: vi.fn() }, connect: vi.fn(), disconnect: vi.fn() };
        gains.push(node); return node;
      }
    }
    vi.stubGlobal('AudioContext', FakeAudio);
    const remove = installTurnAudioUnlock();
    browser.dispatchEvent(new Event('pointerdown'));
    expect(await playTurnChime(25, false)).toBe(true);
    expect(oscillators.map((node) => node.frequency.value)).toEqual([660, 880]);
    expect(gains[0].gain.linearRampToValueAtTime).toHaveBeenCalledWith(0.05, 0.015);
    oscillators.forEach((node) => node.onended());
    expect(gains.every((node) => node.disconnect.mock.calls.length === 1)).toBe(true);
    remove();
  });
});
