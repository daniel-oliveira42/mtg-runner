/**
 * A whole graveyard or exile pile. Clicking a card here has no game meaning,
 * so both buttons open its menu (CardMenu.tsx) — the same one the card gets
 * anywhere else on the table.
 */
import type { MouseEvent } from 'react';
import type { ObjectView, PlayerView, Seat } from '@mtg-runner/engine';
import { CardBox, HiddenBox } from './CardBox';
import { artOf } from '../game/setup';

export function ZoneOverlay({
  view,
  seat,
  zone,
  onClose,
  onHover,
  onCardMenu,
}: {
  view: PlayerView;
  seat: Seat;
  zone: 'graveyard' | 'exile';
  onClose: () => void;
  onHover?: (card: ObjectView) => void;
  onCardMenu?: (card: ObjectView, e: MouseEvent) => void;
}) {
  const pile = view.zones[seat]?.[zone] ?? [];
  const who = view.players[seat]?.name ?? `assento ${seat}`;
  const label = zone === 'graveyard' ? 'Cemitério' : 'Exílio';
  const openMenu = (card: ObjectView) =>
    onCardMenu
      ? (e: MouseEvent) => {
          e.preventDefault();
          // the backdrop closes the overlay on click; the menu opens over it instead
          e.stopPropagation();
          onCardMenu(card, e);
        }
      : undefined;

  return (
    <div className="zone-overlay" onClick={onClose}>
      <div className="zone-overlay__panel" onClick={(e) => e.stopPropagation()}>
        <div className="zone-overlay__head">
          <span>
            {label} de {who} <em>({pile.length})</em>
          </span>
          {onCardMenu && pile.length > 0 && <em className="zone-overlay__hint">clique numa carta para mexer nela</em>}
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
                  className={`zone-overlay__item ${onCardMenu ? 'is-hit' : ''}`.trim()}
                  onClick={openMenu(card)}
                  onContextMenu={openMenu(card)}
                >
                  <CardBox
                    card={card}
                    def={view.defs[card.oracleId]}
                    art={artOf(card.oracleId, 0, card.printId)}
                    layoutId={`overlay-${card.cardId}`}
                    compact
                    onHover={onHover ? () => onHover(card) : undefined}
                  />
                  {card.faceDown && <em className="zone-overlay__facedown">virada para baixo — só você vê</em>}
                  {card.mayPlay && <em className="zone-overlay__facedown">pode ser jogada por {view.players[card.mayPlay.seat]?.name}</em>}
                </div>
              ),
            )}
          </div>
        )}
      </div>
    </div>
  );
}
