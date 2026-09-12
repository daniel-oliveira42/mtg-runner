/**
 * The lobby screen: pick which deck YOU play before a match exists. Bots get
 * whatever is left of the pool, assigned by `assignBotDecks` once a seed
 * exists (see `useTable`) — this screen only needs the options, not the seed.
 */
import type { DeckOption } from '../game/setup';

export function DeckPicker({ options, onPick }: { options: DeckOption[]; onPick: (index: number) => void }) {
  return (
    <main className="deckpicker">
      <div className="deckpicker__panel">
        <div className="deckpicker__title">escolha seu deck</div>
        <div className="deckpicker__grid">
          {options.map((opt) => (
            <button key={opt.index} className="deckpicker__card" onClick={() => onPick(opt.index)}>
              <div className="deckpicker__name">{opt.name}</div>
              {opt.stats && (
                <div className="deckpicker__stats">
                  {opt.stats.total} cartas · {opt.stats.distinct} distintas · {opt.stats.scripted} scriptadas
                </div>
              )}
            </button>
          ))}
        </div>
      </div>
    </main>
  );
}
