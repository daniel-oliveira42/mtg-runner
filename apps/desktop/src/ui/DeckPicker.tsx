/**
 * The lobby screen: pick which deck YOU play before a match exists. Bots get
 * whatever is left of the pool, assigned by `assignBotDecks` once a seed
 * exists (see `useTable`). Optional seed + who starts (ADR-051) are chosen
 * here; a click on the deck grid commits all three.
 */
import { useState } from 'react';
import type { StartingPlayerRule } from '@mtg-runner/engine';
import type { DeckOption } from '../game/setup';
import { FirstPlayerPicker, loadFirstPlayerChoice, saveFirstPlayerChoice } from './FirstPlayerPicker';
import { parseSeedInput, SeedField } from './SeedField';

export function DeckPicker({
  options,
  onPick,
  onBack,
}: {
  options: DeckOption[];
  onPick: (index: number, firstPlayer: StartingPlayerRule, seed?: number) => void;
  onBack: () => void;
}) {
  const [firstPlayer, setFirstPlayer] = useState<StartingPlayerRule>(loadFirstPlayerChoice);
  const [seedText, setSeedText] = useState('');
  const [seedError, setSeedError] = useState<string | null>(null);
  const pickFirstPlayer = (choice: StartingPlayerRule) => {
    setFirstPlayer(choice);
    saveFirstPlayerChoice(choice);
  };
  const commit = (index: number) => {
    const seed = parseSeedInput(seedText);
    if (seed === 'invalid') {
      setSeedError('Use só números, ou deixe vazia.');
      return;
    }
    setSeedError(null);
    onPick(index, firstPlayer, seed);
  };

  return (
    <main className="deckpicker">
      <div className="deckpicker__panel">
        <div className="deckpicker__title">Escolha seu deck</div>
        <FirstPlayerPicker value={firstPlayer} onChange={pickFirstPlayer} />
        <SeedField
          value={seedText}
          error={seedError}
          onChange={(raw) => {
            setSeedText(raw);
            setSeedError(null);
          }}
        />
        <div className="deckpicker__grid">
          {options.map((opt) => (
            <button key={opt.index} className="deckpicker__card" onClick={() => commit(opt.index)}>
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
