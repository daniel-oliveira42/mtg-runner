import { useSyncExternalStore } from 'react';
import { Lightbulb } from 'lucide-react';
import type { PlayerView, Seat } from '@mtg-runner/engine';
import { tr, useLanguage } from '../i18n';
import { getSettings, subscribeSettings, updateSettings } from '../game/settings';
import { dismissHint, rulesHint, seenHints, subscribeSeenHints } from '../game/rulesHints';
import { PopoverPanel, usePopover } from './Popover';

/**
 * Learner mode's turn tip (game/rulesHints.ts): a one-line pill on your own
 * player bar, after the turn tools, that follows the step marker, the stack and
 * the arrows. The detail opens only on a click, so nothing covers the board
 * unasked. A tip set aside ("Já entendi") folds to its bulb. With
 * the assistant off it renders nothing.
 */
export function RulesHintPill({ view, you }: { view: PlayerView; you: Seat }) {
  const { rulesAssistant } = useSyncExternalStore(subscribeSettings, getSettings);
  const seen = useSyncExternalStore(subscribeSeenHints, seenHints);
  const pop = usePopover();
  useLanguage();
  const hint = rulesAssistant ? rulesHint(view, you) : null;
  if (!hint) return null;
  const quiet = seen.has(hint.id);
  return (
    // the player bar is a click target of its own (attack arrows, pings): keep the tip's clicks here
    <div className="popover-anchor rules-hint" ref={pop.ref} data-tutorial="rules-hint" onClick={(e) => e.stopPropagation()}>
      <button
        type="button"
        className={`rules-hint__pill${quiet ? ' is-quiet' : ''}`}
        aria-expanded={pop.open}
        aria-haspopup="dialog"
        aria-label={quiet ? tr("Dica do turno: {0}", [hint.short]) : undefined}
        title={hint.short}
        onClick={pop.toggle}
      >
        <Lightbulb size={14} aria-hidden />
        {!quiet && <span className="rules-hint__short" aria-live="polite">{hint.short}</span>}
      </button>
      <PopoverPanel pop={pop} className="rules-hint__panel" label={tr("Dica do turno")}>
        <span className="rules-hint__eyebrow">{tr("Dica do turno")}</span>
        <p className="rules-hint__lead">{hint.short}</p>
        <p className="rules-hint__detail">{hint.detail}</p>
        <div className="rules-hint__actions">
          <button type="button" className="btn-ghost" onClick={() => updateSettings({ rulesAssistant: false })}>{tr("Desligar o assistente")}</button>
          {!quiet && <button type="button" className="btn-primary" onClick={() => { dismissHint(hint.id); pop.setOpen(false); }}>{tr("Já entendi")}</button>}
        </div>
      </PopoverPanel>
    </div>
  );
}
