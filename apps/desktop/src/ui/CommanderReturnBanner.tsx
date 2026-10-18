import { useCallback, useEffect, useRef, useState } from 'react';
import type { CardId, PlayerView, Seat } from '@mtg-runner/engine';
import { tr } from '../i18n';
import { commanderSlots } from './commandZone';
import { strayCommanders, strayText } from './commanderReturn';
import { usePromptPrimary } from './promptShortcuts';

/**
 * "Aragorn foi para o cemitério — mandar para a zona de comando?" for each of
 * your commanders out of play. Blocks nothing; Enter is yes for the first one,
 * "Não" leaves it there until it moves again.
 */
export function CommanderReturnBanner({ view, seat, onReturn }: { view: PlayerView; seat: Seat; onReturn: (cardId: CardId) => void }) {
  const [dismissed, setDismissed] = useState<ReadonlySet<string>>(new Set());
  // the name of one that went into the library, from when you last saw it
  const names = useRef(new Map<CardId, string>());
  for (const slot of commanderSlots(view, seat)) if (slot.object) names.current.set(slot.cardId, slot.object.name);
  const stray = strayCommanders(view, seat, names.current);
  const shown = stray.filter((c) => !dismissed.has(c.key));
  const keys = stray.map((c) => c.key).join('|');

  // a "Não" lasts while the commander stays put
  useEffect(() => {
    setDismissed((d) => {
      const live = new Set(keys.split('|'));
      const kept = [...d].filter((k) => live.has(k));
      return kept.length === d.size ? d : new Set(kept);
    });
  }, [keys]);

  const first = shown[0]?.cardId;
  const yes = useCallback(() => {
    if (first !== undefined) onReturn(first);
  }, [first, onReturn]);
  usePromptPrimary(first === undefined ? null : yes);

  return (
    <>
      {shown.map((c) => (
        <div key={c.key} className="banner banner--warning banner--commander" role="status">
          <span>{strayText(c)}</span>
          <span className="banner__actions">
            <button type="button" className="banner__report" onClick={() => onReturn(c.cardId)}>
              {tr("Sim")}{c.cardId === first ? ' ⏎' : ''}
            </button>
            <button type="button" className="banner__report" onClick={() => setDismissed((d) => new Set(d).add(c.key))}>{tr("Não")}</button>
          </span>
        </div>
      ))}
    </>
  );
}
