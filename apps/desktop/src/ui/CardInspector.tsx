/**
 * Sidebar preview of the card currently under the mouse — the only place on
 * the table where rules text is legible without holding Alt (CardZoom.tsx
 * blows the same card up over the table). Read-only: no onClick, no
 * game-decision wiring, just `card`/`def`/`art` handed to `CardBox`.
 *
 * Sticky on purpose: it keeps showing the last-hovered card instead of
 * clearing on mouseleave, so it doesn't flash empty while the mouse crosses
 * gaps between cards.
 */
import { useState, type ReactNode } from 'react';
import type { CardDefinition, ObjectView, PlayerView } from '@mtg-runner/engine';
import { artOf } from '../game/setup';
import type { Table } from '../game/useTable';
import { CardBox } from './CardBox';
import { CardActions, choosingTargets } from './CardActions';
import { manaSymbols } from './format';
import type { InspectedCard } from './Board';

export function CardInspector({ inspected, table, view }: { inspected: InspectedCard | null; table: Table; view: PlayerView }) {
  const [peekKey, setPeekKey] = useState<string | null>(null);
  if (!inspected) {
    return (
      <div className="inspector inspector--empty">
        <span className="inspector__hint">
          passe o mouse sobre uma carta para ver os detalhes — segure <kbd>Alt</kbd> para ampliar
        </span>
      </div>
    );
  }

  const { card, def } = inspected;
  // a double-faced card shows the face that is up; the button peeks at the other one (ADR-032)
  const key = `${card.objectId}`;
  const peeking = peekKey === key && (def?.faces.length ?? 0) > 1;
  const faceIndex = peeking ? (card.faceIndex === 0 ? 1 : 0) : card.faceIndex;
  const art = artOf(card.oracleId, faceIndex) ?? inspected.art;
  const shown = faceShown(card, def, faceIndex);

  return (
    <div className="inspector">
      <CardBox card={shown} def={def} art={art} layoutId="inspector-card" />
      <span className="inspector__zoomhint">
        segure <kbd>Alt</kbd> sobre a carta para ampliar
      </span>
      <div className="inspector__text">
        <CardDetails
          card={shown}
          def={def}
          flip={
            (def?.faces.length ?? 0) > 1 && (
              <button className="inspector__flip" onClick={() => setPeekKey(peeking ? null : key)} title="ver a outra face">
                ⟲ {peeking ? 'face atual' : 'outra face'}
              </button>
            )
          }
        />
        <CardActions card={card} view={view} table={table} locked={choosingTargets(table)} />
      </div>
    </div>
  );
}

/** The card as seen through one face — the one that is up unless someone is peeking at the other. */
export function faceShown(card: ObjectView, def: CardDefinition | undefined, faceIndex: number): ObjectView {
  if (faceIndex === card.faceIndex) return card;
  const face = def?.faces[faceIndex];
  return face ? { ...card, faceIndex, name: face.name, power: face.power ?? null, toughness: face.toughness ?? null } : card;
}

/** Name, cost, type line, oracle text and what the script leaves to the table — shared by the inspector and the Alt zoom. */
export function CardDetails({ card, def, flip }: { card: ObjectView; def?: CardDefinition; flip?: ReactNode }) {
  const face = def?.faces[card.faceIndex] ?? def?.faces[0];
  const cost = manaSymbols(face?.manaCost);
  const creature = card.power !== null && card.toughness !== null;
  const manualText = face?.script?.manualText ?? [];

  return (
    <>
      <div className="inspector__head">
        <span className="inspector__name">{face?.name ?? card.name}</span>
        {flip}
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
      {/* a manualOnly card is papelão AND carries its how-to (ADR-034): show both */}
      {(!card.scripted || !!manualText.length) && (
        <div className="inspector__paper">
          {card.scripted ? 'automático em parte — fica com a mesa:' : 'papelão — sem script, resolva manualmente'}
          {!!manualText.length && (
            <ul className="inspector__manual">
              {manualText.map((t) => (
                <li key={t}>{t}</li>
              ))}
            </ul>
          )}
        </div>
      )}
    </>
  );
}
