/**
 * The lobby screen: pick which deck YOU play before a match exists. Bots get
 * whatever is left of the pool, assigned by `assignBotDecks` once a seed
 * exists (see `useTable`) — this screen only needs the options, not the seed.
 * ADR-051: picking who starts lives here too — a click on the deck grid is
 * what commits both choices, so the first-player picker gets no button of
 * its own.
 */
import { useState } from 'react';
import type { StartingPlayerRule } from '@mtg-runner/engine';
import type { DeckOption } from '../game/setup';
import { FirstPlayerPicker, loadFirstPlayerChoice, saveFirstPlayerChoice } from './FirstPlayerPicker';

export function DeckPicker({
  options,
  onPick,
  onBack,
}: {
  options: DeckOption[];
  onPick: (index: number, firstPlayer: StartingPlayerRule) => void;
  onBack: () => void;
}) {
  const [firstPlayer, setFirstPlayer] = useState<StartingPlayerRule>(loadFirstPlayerChoice);
  const pickFirstPlayer = (choice: StartingPlayerRule) => {
    setFirstPlayer(choice);
    saveFirstPlayerChoice(choice);
  };

  return (
    <main className="deckpicker">
      <div className="deckpicker__panel">
        <div className="deckpicker__title">Escolha seu deck</div>
        <FirstPlayerPicker value={firstPlayer} onChange={pickFirstPlayer} />
        <div className="deckpicker__grid">
          {options.map((opt) => (
            <button key={opt.index} className="deckpicker__card" onClick={() => onPick(opt.index, firstPlayer)}>
              <div className="deckpicker__name">{opt.name}</div>
              {opt.stats && (
                <div className="deckpicker__stats">
                  {opt.stats.total} cartas · {opt.stats.distinct} distintas · {opt.stats.scripted} scriptadas
                </div>
              )}
            </button>
          ))}
        </div>
        <div className="deckpicker__actions">
          <button type="button" onClick={onBack}>
            Voltar
          </button>
        </div>
      </div>
    </main>
  );
}
