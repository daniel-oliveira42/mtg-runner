import { tr } from '../i18n';
/**
 * The sidebar's "Em vigor" list (inForce.ts), grouped by how long each
 * thing lasts. Folded into a thin bar at the foot of the sidebar with a count,
 * so it never takes height from the inspector; opened, it lays over the seats
 * above it (Escape or the bar closes it). Hovering a line shows its card in the inspector; a click
 * or right-click opens the card's menu, the same one it has on the table, whose
 * P/T group lists each modifier with an × — the way to take a forgotten pump
 * off without hunting for the creature.
 */
import { useState, type MouseEvent } from 'react';
import { ChevronDown, ChevronUp } from 'lucide-react';
import type { ObjectView, PlayerView } from '@mtg-runner/engine';
import { artOf } from '../game/setup';
import { activeEffects, EFFECT_GROUP_LABEL, type ActiveEffect, type EffectKind } from './inForce';
import type { InspectedCard } from './Board';
import { Icon } from './Icon';
import { useDismiss } from './useDismiss';

export function ActiveEffects({
  view,
  onHoverCard,
  onCardMenu,
}: {
  view: PlayerView;
  onHoverCard?: (info: InspectedCard) => void;
  onCardMenu?: (card: ObjectView, e: MouseEvent) => void;
}) {
  const [open, setOpen] = useState(false);
  useDismiss(open ? () => setOpen(false) : null);
  const effects = activeEffects(view);
  const groups = new Map<EffectKind, ActiveEffect[]>();
  for (const e of effects) groups.set(e.kind, [...(groups.get(e.kind) ?? []), e]);

  return (
    <section className={`effects${open ? ' is-open' : ''}`} aria-label={tr("Em vigor")}>
      <button type="button" className="effects__head" aria-expanded={open} onClick={() => setOpen((v) => !v)}>
        <span>{tr("Em vigor")}</span>
        <b className={effects.length === 0 ? 'is-zero' : undefined}>{effects.length}</b>
        <Icon icon={open ? ChevronDown : ChevronUp} size={12} />
      </button>
      {!open ? null : effects.length === 0 ? (
        <p className="effects__empty">{tr("Nada em vigor")}</p>
      ) : (
        <div className="effects__list">
          {[...groups].map(([kind, items]) => (
            <div key={kind} className="effects__group">
              <span className="effects__group-label">{EFFECT_GROUP_LABEL[kind]}</span>
              <ul>
                {items.map((e) => {
                  const card = e.card;
                  return (
                    <li
                      key={e.key}
                      className={`effects__item${card ? ' is-card' : ''}`}
                      data-hue={e.hue}
                      onMouseEnter={
                        card && onHoverCard
                          ? () => onHoverCard({ card, def: view.defs[card.oracleId], art: artOf(card.oracleId, card.faceIndex, card.printId) })
                          : undefined
                      }
                      onContextMenu={
                        card && onCardMenu
                          ? (ev) => {
                              ev.preventDefault();
                              onCardMenu(card, ev);
                            }
                          : undefined
                      }
                      onClick={card && onCardMenu ? (ev) => onCardMenu(card, ev) : undefined}
                      title={card && onCardMenu ? tr("clique para abrir o menu da carta e tirar o efeito") : undefined}
                    >
                      <i className="effects__dot" />
                      <span className="effects__label">{e.label}</span>
                      <span className="effects__detail">{e.detail}</span>
                    </li>
                  );
                })}
              </ul>
            </div>
          ))}
        </div>
      )}
    </section>
  );
}
