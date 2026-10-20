import type { PlayerView, Seat } from '@mtg-runner/engine';
import { tr } from '../i18n';
import { getSettings, subscribeSettings, type Settings } from './settings';

/** Snapshots establish a baseline; only live forward progress can ring. */
export class TurnAlertTracker {
  private highestTurn = 0;

  observe(view: PlayerView, you: Seat, live: boolean): boolean {
    const fresh = view.turn.number > this.highestTurn;
    this.highestTurn = Math.max(this.highestTurn, view.turn.number);
    return live && fresh && !view.over && view.turn.active === you &&
      view.players.some((player) => player.seat === you && !player.lost);
  }
}

let audio: AudioContext | null = null;

function audioContext(): AudioContext | null {
  try {
    if (!audio || audio.state === 'closed') audio = new AudioContext();
    return audio;
  } catch { return null; }
}

/** Called from user gestures, including the lobby, before a background turn arrives. */
export function installTurnAudioUnlock(): () => void {
  const unlock = () => {
    if (!getSettings().turnAlertSound) return;
    const context = audioContext();
    if (context?.state === 'suspended') void context.resume().catch(() => {});
  };
  window.addEventListener('pointerdown', unlock, true);
  window.addEventListener('keydown', unlock, true);
  return () => {
    window.removeEventListener('pointerdown', unlock, true);
    window.removeEventListener('keydown', unlock, true);
  };
}

/** A gentle two-note chime, synthesized locally without fetching an audio file. */
export async function playTurnChime(volume: number, resume = true): Promise<boolean> {
  if (volume <= 0) return true;
  try {
    const context = audioContext();
    if (!context) return false;
    if (context.state === 'suspended' && resume) await context.resume();
    if (context.state !== 'running') return false;
    const level = Math.min(100, volume) / 100 * 0.2;
    for (const [offset, frequency] of [[0, 660], [0.18, 880]]) {
      const oscillator = context.createOscillator();
      const gain = context.createGain();
      const start = context.currentTime + offset;
      oscillator.type = 'sine';
      oscillator.frequency.value = frequency;
      gain.gain.setValueAtTime(0, start);
      gain.gain.linearRampToValueAtTime(level, start + 0.015);
      gain.gain.exponentialRampToValueAtTime(0.001, start + 0.28);
      oscillator.connect(gain);
      gain.connect(context.destination);
      oscillator.onended = () => { oscillator.disconnect(); gain.disconnect(); };
      oscillator.start(start);
      oscillator.stop(start + 0.3);
    }
    return true;
  } catch { return false; }
}

export type TurnNotificationPermission = NotificationPermission | 'unsupported';

export function turnNotificationPermission(): TurnNotificationPermission {
  return typeof Notification === 'undefined' || !window.isSecureContext
    ? 'unsupported' : Notification.permission;
}

/** Invoke only in the notification toggle's click handler. Never during a turn. */
export async function requestTurnNotificationPermission(): Promise<TurnNotificationPermission> {
  const permission = turnNotificationPermission();
  if (permission !== 'default') return permission;
  try { return await Notification.requestPermission(); } catch { return 'default'; }
}

export function tableInBackground(): boolean {
  return document.visibilityState !== 'visible' || !document.hasFocus();
}

/** `leave` when the table goes to the background (another tab, Discord), `back` when it returns. */
export function watchTableAway(leave: () => void, back: () => void): () => void {
  let away = tableInBackground();
  if (away) leave();
  const check = () => {
    const now = tableInBackground();
    if (now === away) return;
    away = now;
    if (now) leave(); else back();
  };
  window.addEventListener('focus', check);
  window.addEventListener('blur', check);
  document.addEventListener('visibilitychange', check);
  return () => {
    window.removeEventListener('focus', check);
    window.removeEventListener('blur', check);
    document.removeEventListener('visibilitychange', check);
  };
}

/** Owns the transient title and notification, cleared on focus, exit or turn change. */
export class TurnAlertPresenter {
  private notification: Notification | null = null;
  private originalTitle: string | null = null;
  private disposeSettings: () => void;
  private clearOnFocus = () => { if (!tableInBackground()) this.clear(); };

  constructor() {
    window.addEventListener('focus', this.clearOnFocus);
    document.addEventListener('visibilitychange', this.clearOnFocus);
    this.disposeSettings = subscribeSettings(() => {
      if (!getSettings().turnAlertTitle) this.clearTitle();
      if (!getSettings().turnAlertNotification) this.clearNotification();
    });
  }

  async show(turn: number, settings: Settings = getSettings(), test = false): Promise<boolean> {
    if (!test && settings.turnAlertBackgroundOnly && !tableInBackground()) return true;
    this.clear();
    const sound = settings.turnAlertSound ? playTurnChime(settings.turnAlertVolume, test) : Promise.resolve(true);
    if (!test && settings.turnAlertTitle && tableInBackground()) {
      this.originalTitle = document.title;
      document.title = `${tr('Seu turno!')} · ${this.originalTitle}`;
    }
    let notificationOk = true;
    if (settings.turnAlertNotification) {
      notificationOk = false;
      if (turnNotificationPermission() === 'granted') {
        try {
          this.notification = new Notification(test ? tr('Teste de aviso de turno') : tr('Seu turno!'), {
            body: test ? tr('Assim será o aviso quando começar seu turno.') : tr('Seu turno começou no Mesão. Turno {0}.', [turn]),
            tag: 'mesao-your-turn',
            // The chime setting owns audio; prevent a second OS sound.
            silent: true,
          });
          this.notification.onclick = () => { window.focus(); this.clear(); };
          notificationOk = true;
        } catch { /* Unsupported constructor or OS/browser restrictions. */ }
      }
    }
    return await sound && notificationOk;
  }

  private clearTitle(): void {
    if (this.originalTitle !== null) document.title = this.originalTitle;
    this.originalTitle = null;
  }

  private clearNotification(): void {
    this.notification?.close();
    this.notification = null;
  }

  clear(): void { this.clearTitle(); this.clearNotification(); }

  dispose(): void {
    this.clear();
    this.disposeSettings();
    window.removeEventListener('focus', this.clearOnFocus);
    document.removeEventListener('visibilitychange', this.clearOnFocus);
  }
}
