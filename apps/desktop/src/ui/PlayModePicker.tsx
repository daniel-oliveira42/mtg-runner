import { tr } from '../i18n';
/**
 * The host picks, before the room starts, how the whole table plays: the
 * scripted game (the default — priority, stack, scripts, bots allowed) or the
 * hand-played table (`play: 'table'`, EDHPlay-style, humans only). Sits next
 * to `FirstPlayerPicker` in `WaitingRoom.tsx` and borrows its look. There is
 * no switching mid-game.
 */
import { Hand, Sparkles } from 'lucide-react';
import type { PlayMode } from '@mtg-runner/engine';
import { Icon } from './Icon';
import { DevelopmentNotice, DevelopmentRibbon } from './DevelopmentRibbon';

const STORAGE_KEY = 'mtg-runner.playMode';

export function loadPlayModeChoice(): PlayMode {
  try {
    return localStorage.getItem(STORAGE_KEY) === 'scripted' ? 'scripted' : 'table';
  } catch {
    return 'table';
  }
}

export function savePlayModeChoice(choice: PlayMode): void {
  try {
    localStorage.setItem(STORAGE_KEY, choice);
  } catch {
    // private window / storage disabled — the choice just won't survive a reload
  }
}

export function PlayModePicker({ value, onChange }: { value: PlayMode; onChange: (choice: PlayMode) => void }) {
  return (
    <div className="firstplayerpicker">
      <span className="firstplayerpicker__label">{tr("Regras")}</span>
      <div className="firstplayerpicker__options firstplayerpicker__options--play-mode">
        <button
          type="button"
          className={`firstplayerpicker__opt firstplayerpicker__opt--development ${value === 'scripted' ? 'is-picked' : ''}`}
          onClick={() => onChange('scripted')}
        >
          <DevelopmentRibbon />
          <span className="firstplayerpicker__icon">
            <Icon icon={Sparkles} size={16} />
          </span>
          <span className="firstplayerpicker__title">{tr("Mesa scripted")}</span>
          <span className="firstplayerpicker__hint">{tr("A engine cuida de prioridade, pilha e combate; aceita bots")}</span>
          <DevelopmentNotice />
        </button>
        <button
          type="button"
          className={`firstplayerpicker__opt ${value === 'table' ? 'is-picked' : ''}`}
          onClick={() => onChange('table')}
        >
          <span className="firstplayerpicker__icon">
            <Icon icon={Hand} size={16} />
          </span>
          <span className="firstplayerpicker__title">{tr("Mesa manual")}</span>
          <span className="firstplayerpicker__hint">{tr("Tudo à mão, como no EDHPlay; só pessoas, sem bots")}</span>
        </button>
      </div>
    </div>
  );
}
