import { useState } from 'react';
import type { ObjectView, PlayerView, Seat } from '@mtg-runner/engine';
import type { Table } from '../game/useTable';
import { CardBox, HiddenBox } from './CardBox';
import { CardActions, choosingTargets } from './CardActions';
import { artOf } from '../game/setup';

export function ZoneOverlay({
  table,
  view,
  seat,
  zone,
  onClose,
  onHover,
}: {
  table: Table;
  view: PlayerView;
  seat: Seat;
  zone: 'graveyard' | 'exile';
  onClose: () => void;
  onHover?: (card: ObjectView) => void;
}) {
  const pile = view.zones[seat]?.[zone] ?? [];
  const who = view.players[seat]?.name ?? `assento ${seat}`;
  const label = zone === 'graveyard' ? 'Cemitério' : 'Exílio';
  const locked = choosingTargets(table);
  const [selected, setSelected] = useState<number | null>(null);

  return (
    <div className="zone-overlay" onClick={onClose}>
      <div className="zone-overlay__panel" onClick={(e) => e.stopPropagation()}>
        <div className="zone-overlay__head">
          <span>
            {label} de {who} <em>({pile.length})</em>
          </span>
          <button onClick={onClose}>Fechar</button>
        </div>
        {pile.length === 0 ? (
          <p className="zone-overlay__empty">vazio</p>
        ) : (
          <div className="zone-overlay__list">
            {[...pile].reverse().map((card) =>
              'hidden' in card ? (
                <div key={card.objectId} className="zone-overlay__item">
                  <HiddenBox layoutId={`overlay-hidden-${card.objectId}`} />
                  <em className="zone-overlay__facedown">exilada virada para baixo</em>
                </div>
              ) : (
                <div
                  key={card.objectId}
                  className={`zone-overlay__item ${selected === card.objectId ? 'is-selected' : ''}`}
                  onClick={() => setSelected((id) => (id === card.objectId ? null : card.objectId))}
                >
                  <CardBox
                    card={card}
                    def={view.defs[card.oracleId]}
                    art={artOf(card.oracleId)}
                    layoutId={`overlay-${card.cardId}`}
                    compact
                    onHover={onHover ? () => onHover(card) : undefined}
                  />
                  {selected === card.objectId && (
                    <div className="zone-overlay__side">
                      {card.faceDown && <em className="zone-overlay__facedown">virada para baixo — só você vê</em>}
                      {card.mayPlay && (
                        <em className="zone-overlay__facedown">pode ser jogada por {view.players[card.mayPlay.seat]?.name}</em>
                      )}
                      <CardActions card={card} view={view} table={table} locked={locked} />
                    </div>
                  )}
                </div>
              ),
            )}
          </div>
        )}
      </div>
    </div>
  );
}
