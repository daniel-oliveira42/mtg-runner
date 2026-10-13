import { tr } from '../i18n';
/**
 * ADR-051: the host picks, up front, how the first player is decided —
 * everyone rolls a d20, or the app just picks. Solo: `DeckPicker.tsx`, above
 * the deck grid. Online: `WaitingRoom.tsx`, next to the Bots selector — same
 * idea, whoever presses "Começar" is the host for this choice, same as Bots.
 */
import { Dices, Shuffle } from 'lucide-react';
import type { StartingPlayerRule } from '@mtg-runner/engine';
import { Icon } from './Icon';

const STORAGE_KEY = 'mtg-runner.firstPlayer';

export function loadFirstPlayerChoice(): StartingPlayerRule {
  try {
    return localStorage.getItem(STORAGE_KEY) === 'random' ? 'random' : 'd20';
  } catch {
    return 'd20';
  }
}

export function saveFirstPlayerChoice(choice: StartingPlayerRule): void {
  try {
    localStorage.setItem(STORAGE_KEY, choice);
  } catch {
    // private window / storage disabled — the choice just won't survive a reload
  }
}

export function FirstPlayerPicker({
  value,
  onChange,
}: {
  value: StartingPlayerRule;
  onChange: (choice: StartingPlayerRule) => void;
}) {
  return (
    <div className="firstplayerpicker">
      <span className="firstplayerpicker__label">{tr("Quem começa")}</span>
      <div className="firstplayerpicker__options">
        <button
          type="button"
          className={`firstplayerpicker__opt ${value === 'd20' ? 'is-picked' : ''}`}
          onClick={() => onChange('d20')}
        >
          <span className="firstplayerpicker__icon">
            <Icon icon={Dices} size={16} />
          </span>
          <span className="firstplayerpicker__title">{tr("Cada um rola um dado")}</span>
          <span className="firstplayerpicker__hint">{tr("Maior no d20 começa; empate rola de novo")}</span>
        </button>
        <button
          type="button"
          className={`firstplayerpicker__opt ${value === 'random' ? 'is-picked' : ''}`}
          onClick={() => onChange('random')}
        >
          <span className="firstplayerpicker__icon">
            <Icon icon={Shuffle} size={16} />
          </span>
          <span className="firstplayerpicker__title">{tr("Sorteio")}</span>
          <span className="firstplayerpicker__hint">{tr("O app sorteia quem começa")}</span>
        </button>
      </div>
    </div>
  );
}
