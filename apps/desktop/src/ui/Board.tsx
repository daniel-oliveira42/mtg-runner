/**
 * The zones. Everything here renders `view` — the PlayerView of the event being
 * animated — and reports clicks upward; none of it knows a rule.
 */
import { AnimatePresence, motion } from 'motion/react';
import type { ObjectId, ObjectView, PlayerView, Seat } from '@mtg-runner/engine';
import { CardBox, HiddenBox } from './CardBox';

export interface Interaction {
  /** objects the current prompt says are legal choices */
  choosable: Set<ObjectId>;
  selected: Set<ObjectId>;
  onCard?: (objectId: ObjectId) => void;
}

export const NO_INTERACTION: Interaction = { choosable: new Set(), selected: new Set(), onCard: undefined };

interface ZoneProps {
  view: PlayerView;
  seat: Seat;
  interaction: Interaction;
  layoutIdFor: (card: ObjectView) => string;
  hiddenLayoutId: (objectId: ObjectId) => string;
}

function cardProps(card: ObjectView, view: PlayerView, i: Interaction, layoutId: string) {
  const choosable = i.choosable.has(card.objectId);
  return {
    card,
    def: view.defs[card.oracleId],
    layoutId,
    choosable,
    selected: i.selected.has(card.objectId),
    onClick: choosable && i.onCard ? () => i.onCard!(card.objectId) : undefined,
  };
}

export function Battlefield({ view, seat, interaction, layoutIdFor }: Omit<ZoneProps, 'hiddenLayoutId'>) {
  const mine = view.battlefield.filter((o) => o.controller === seat);
  const lands = mine.filter((o) => o.types.includes('Land'));
  const rest = mine.filter((o) => !o.types.includes('Land'));
  return (
    <div className="battlefield">
      <div className="row row--permanents">
        <AnimatePresence mode="popLayout">
          {rest.map((o) => (
            <CardBox key={o.objectId} {...cardProps(o, view, interaction, layoutIdFor(o))} />
          ))}
        </AnimatePresence>
        {rest.length === 0 && <span className="row__empty">sem permanentes</span>}
      </div>
      <div className="row row--lands">
        <AnimatePresence mode="popLayout">
          {lands.map((o) => (
            <CardBox key={o.objectId} {...cardProps(o, view, interaction, layoutIdFor(o))} compact />
          ))}
        </AnimatePresence>
      </div>
    </div>
  );
}

export function Hand({ view, seat, interaction, layoutIdFor, hiddenLayoutId }: ZoneProps) {
  const hand = view.zones[seat]?.hand ?? [];
  return (
    <div className="row row--hand">
      <AnimatePresence mode="popLayout">
        {hand.map((c) =>
          'hidden' in c ? (
            <HiddenBox key={c.objectId} layoutId={hiddenLayoutId(c.objectId)} />
          ) : (
            <CardBox key={c.objectId} {...cardProps(c, view, interaction, layoutIdFor(c))} />
          ),
        )}
      </AnimatePresence>
      {hand.length === 0 && <span className="row__empty">mão vazia</span>}
    </div>
  );
}

export function Stack({ view, interaction, layoutIdFor }: Omit<ZoneProps, 'seat' | 'hiddenLayoutId'>) {
  if (view.stack.length === 0) return <div className="stack stack--empty">pilha vazia</div>;
  return (
    <div className="stack">
      {[...view.stack].reverse().map((item) => (
        <motion.div key={item.stackId} layout className="stack__item" transition={{ duration: 0.22 }}>
          <div className="stack__title">
            {item.name}
            {!item.scripted && <em> · papelão</em>}
          </div>
          <div className="stack__desc">
            {item.kind === 'triggered' ? 'gatilho' : 'mágica'} de {view.players[item.controller]?.name ?? item.controller}
            {item.description ? ` — ${item.description}` : ''}
          </div>
          {item.spell && (
            <div className="stack__card">
              <CardBox {...cardProps(item.spell, view, interaction, layoutIdFor(item.spell))} compact />
            </div>
          )}
        </motion.div>
      ))}
    </div>
  );
}

export function PlayerBar({ view, seat, side }: { view: PlayerView; seat: Seat; side: 'top' | 'bottom' }) {
  const p = view.players[seat];
  const z = view.zones[seat];
  if (!p || !z) return null;
  const active = view.turn.active === seat;
  const priority = view.turn.priority === seat;
  return (
    <div className={`playerbar playerbar--${side} ${p.lost ? 'playerbar--lost' : ''}`}>
      <span className={`playerbar__name ${active ? 'is-active' : ''}`}>
        {p.name}
        {active && <em title="jogador do turno"> ●</em>}
        {priority && <em title="tem prioridade"> ▸</em>}
      </span>
      <span className="playerbar__life">{p.life}</span>
      <span className="playerbar__stat">mão {p.handSize}</span>
      <span className="playerbar__stat">bib {p.librarySize}</span>
      <span className="playerbar__stat">cem {z.graveyard.length}</span>
      {z.exile.length > 0 && <span className="playerbar__stat">exí {z.exile.length}</span>}
      {p.commanders.length > 0 && <span className="playerbar__stat">cmd {z.command.length}</span>}
      {p.lost && <span className="playerbar__lost">perdeu</span>}
    </div>
  );
}
