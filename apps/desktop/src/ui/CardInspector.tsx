/**
 * Sidebar preview of the card currently under the mouse — the only place on
 * the table where rules text is actually legible. Read-only: no onClick, no
 * game-decision wiring, just `card`/`def`/`art` handed to `CardBox`.
 *
 * Sticky on purpose: it keeps showing the last-hovered card instead of
 * clearing on mouseleave, so it doesn't flash empty while the mouse crosses
 * gaps between cards.
 */
import type { PlayerView } from '@mtg-runner/engine';
import type { Table } from '../game/useTable';
import { CardBox } from './CardBox';
import { CardActions, choosingTargets } from './CardActions';
import { manaSymbols } from './format';
import type { InspectedCard } from './Board';

export function CardInspector({ inspected, table, view }: { inspected: InspectedCard | null; table: Table; view: PlayerView }) {
  if (!inspected) {
    return (
      <div className="inspector inspector--empty">
        <span className="inspector__hint">passe o mouse sobre uma carta para ver os detalhes</span>
      </div>
    );
  }

  const { card, def, art } = inspected;
  const face = def?.faces[0];
  const cost = manaSymbols(face?.manaCost);
  const creature = card.power !== null && card.toughness !== null;

  return (
    <div className="inspector">
      <CardBox card={card} def={def} art={art} layoutId="inspector-card" />
      <div className="inspector__text">
        <div className="inspector__head">
          <span className="inspector__name">{card.name}</span>
          {cost.length > 0 && (
            <span className="inspector__cost">
              {cost.map((s, i) => (
                <i key={i} className={`pip pip--${s}`}>
                  {s}
                </i>
              ))}
            </span>
          )}
        </div>
        {face && (
          <div className="inspector__type">
            {face.typeLine}
            {creature && (
              <b className="inspector__pt">
                {card.power}/{card.toughness}
              </b>
            )}
          </div>
        )}
        {face?.oracleText && <p className="inspector__oracle">{face.oracleText}</p>}
        {!card.scripted && <p className="inspector__paper">papelão — sem script, resolva manualmente</p>}
        {card.scripted && !!face?.script?.manualText?.length && (
          <div className="inspector__paper">
            automático em parte — fica com a mesa:
            <ul className="inspector__manual">
              {face.script.manualText.map((t) => (
                <li key={t}>{t}</li>
              ))}
            </ul>
          </div>
        )}
        <CardActions card={card} view={view} table={table} locked={choosingTargets(table)} />
      </div>
    </div>
  );
}
