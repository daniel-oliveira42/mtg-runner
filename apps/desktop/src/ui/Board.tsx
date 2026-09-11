/**
 * The zones. Everything here renders `view` — the PlayerView of the event being
 * animated — and reports clicks upward; none of it knows a rule.
 *
 * No AnimatePresence on purpose: an exiting card would stay mounted while the
 * card arriving in the next zone mounts, so two elements would hold the same
 * `layoutId` at once and the hand→campo handoff would break. Movement is what
 * matters here, and layoutId already gives it.
 */
import { motion } from 'motion/react';
import { BASIC_TYPE_COLOR, type Color, type ObjectId, type ObjectView, type PlayerView, type Seat } from '@mtg-runner/engine';
import { CardBox, HiddenBox } from './CardBox';
import { artOf } from '../game/setup';
import type { Interaction } from './interaction';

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
    art: artOf(card.oracleId),
    layoutId,
    choosable,
    dimmed: !!i.dim && !choosable,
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
        {rest.map((o) => (
          <CardBox key={o.objectId} {...cardProps(o, view, interaction, layoutIdFor(o))} />
        ))}
        {rest.length === 0 && <span className="row__empty">sem permanentes</span>}
      </div>
      <div className="row row--lands">
        {lands.map((o) => (
          <CardBox key={o.objectId} {...cardProps(o, view, interaction, layoutIdFor(o))} compact />
        ))}
      </div>
    </div>
  );
}

export function Hand({ view, seat, interaction, layoutIdFor, hiddenLayoutId }: ZoneProps) {
  const hand = view.zones[seat]?.hand ?? [];
  return (
    <div className="row row--hand">
      {hand.map((c) =>
        'hidden' in c ? (
          <HiddenBox key={c.objectId} layoutId={hiddenLayoutId(c.objectId)} />
        ) : (
          <CardBox key={c.objectId} {...cardProps(c, view, interaction, layoutIdFor(c))} />
        ),
      )}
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

/**
 * Untapped mana this seat could tap right now. M0 mana comes only from basic
 * land types (ADR-008), so BASIC_TYPE_COLOR from the engine is the whole rule —
 * this reads it, it does not restate it.
 */
function availableMana(view: PlayerView, seat: Seat): Record<Color, number> {
  const pool = { W: 0, U: 0, B: 0, R: 0, G: 0 };
  for (const o of view.battlefield) {
    if (o.controller !== seat || o.tapped || !o.types.includes('Land')) continue;
    for (const sub of o.subtypes) {
      const color = BASIC_TYPE_COLOR[sub];
      if (color) {
        pool[color]++;
        break;
      }
    }
  }
  return pool;
}

export function PlayerBar({ view, seat, side, you }: { view: PlayerView; seat: Seat; side: 'top' | 'bottom'; you?: boolean }) {
  const p = view.players[seat];
  const z = view.zones[seat];
  if (!p || !z) return null;
  const active = view.turn.active === seat;
  const priority = view.turn.priority === seat;
  const mana = availableMana(view, seat);
  const manaTotal = Object.values(mana).reduce((a, b) => a + b, 0);

  return (
    <div className={`playerbar playerbar--${side} ${p.lost ? 'playerbar--lost' : ''} ${active ? 'is-active' : ''}`}>
      <span className="playerbar__name">
        {p.name}
        {you && <em className="playerbar__you">você</em>}
      </span>
      <span className="playerbar__life" title="vida">
        {p.life}
      </span>

      <span className="playerbar__mana" title="mana disponível (terrenos básicos destapados)">
        {manaTotal === 0 ? (
          <em className="playerbar__nomana">sem mana</em>
        ) : (
          (Object.entries(mana) as [Color, number][])
            .filter(([, n]) => n > 0)
            .map(([c, n]) => (
              <b key={c} className={`pip pip--${c}`} title={`${n} de ${c}`}>
                {n}
              </b>
            ))
        )}
      </span>

      <span className="playerbar__zones">
        <b title="cartas na mão">{p.handSize}</b> mão
        <b title="cartas na biblioteca">{p.librarySize}</b> bib
        <b title="cartas no cemitério">{z.graveyard.length}</b> cem
        {z.exile.length > 0 && (
          <>
            <b>{z.exile.length}</b> exí
          </>
        )}
      </span>

      {p.commanders.length > 0 && (
        <span className="playerbar__cmd" title="comandante na zona de comando">
          {z.command.length > 0 ? '⬢ comandante' : '◇ comandante fora'}
        </span>
      )}

      {active && <span className="playerbar__turn">turno dele</span>}
      {priority && !active && <span className="playerbar__turn playerbar__turn--prio">prioridade</span>}
      {p.lost && <span className="playerbar__lost">perdeu</span>}
    </div>
  );
}
