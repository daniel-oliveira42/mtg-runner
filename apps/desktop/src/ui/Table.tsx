/**
 * Layout: opponent on top, you on the bottom; stack, graveyards and command
 * zones live in their own lateral column (`zones-aside`) instead of sitting
 * in the middle of the board. Renders `snapshot.view` and nothing else — the
 * board is always the state of the event currently being animated.
 *
 * Zones are labelled and the prompt bar shouts when it is your move: the table
 * should never leave you wondering what it wants from you.
 */
import { useState, type ReactNode } from 'react';
import type { ObjectId, ObjectView } from '@mtg-runner/engine';
import type { Table as TableModel } from '../game/useTable';
import { BOT_SEAT, HUMAN_SEAT } from '../game/setup';
import { Battlefield, Command, Graveyard, Hand, Lands, PlayerBar, Stack, type InspectedCard } from './Board';
import { NO_INTERACTION, type Interaction } from './interaction';
import { CardInspector } from './CardInspector';
import { EventLog } from './EventLog';
import { STEP_LABEL } from './format';

export interface TableProps {
  table: TableModel;
  interaction?: Interaction;
  prompt?: ReactNode;
  /** true when the prompt is a decision of yours, not a "waiting…" line */
  yourMove?: boolean;
  controls?: ReactNode;
  aside?: ReactNode;
}

export function Table({ table, interaction = NO_INTERACTION, prompt, yourMove, controls, aside }: TableProps) {
  const { snapshot, cardIdOf, log, error } = table;
  const view = snapshot.view;
  const [inspected, setInspected] = useState<InspectedCard | null>(null);

  if (!view) {
    return <main className="boot">{error ? <span className="boot__error">{error}</span> : 'embaralhando…'}</main>;
  }

  const layoutIdFor = (card: ObjectView) => `card-${card.cardId}`;
  // A hidden card carries no cardId, but we may have seen it move.
  const hiddenLayoutId = (objectId: ObjectId) => {
    const cardId = cardIdOf(objectId);
    return cardId !== undefined ? `card-${cardId}` : `obj-${objectId}`;
  };
  const zones = { interaction, layoutIdFor, hiddenLayoutId, view, onHoverCard: setInspected };
  const active = view.players[view.turn.active]?.name ?? '';

  return (
    <main className="table">
      <header className="topbar">
        <span className="topbar__turn">
          turno {view.turn.number}
          <b>{active}</b>
          <i>{STEP_LABEL[view.turn.step]}</i>
        </span>
        {snapshot.queued > 0 && <span className="topbar__queue">{snapshot.queued} na fila</span>}
        {view.over && (
          <span className="topbar__over">
            fim — {view.over.winner === null ? 'empate' : `${view.players[view.over.winner]?.name} venceu`}
          </span>
        )}
        <div className="topbar__controls">{controls}</div>
      </header>

      {error && <div className="banner banner--error">{error}</div>}

      <div className="table__body">
        <section className="seat seat--opponent">
          <PlayerBar view={view} seat={BOT_SEAT} side="top" />
          <div className="zone zone--hand">
            <span className="zone__label">mão</span>
            <Hand {...zones} seat={BOT_SEAT} />
          </div>
          <div className="zone zone--lands">
            <span className="zone__label">terrenos</span>
            <Lands {...zones} seat={BOT_SEAT} />
          </div>
          <div className="zone zone--field">
            <span className="zone__label">campo</span>
            <Battlefield {...zones} seat={BOT_SEAT} />
          </div>
        </section>

        <section className="seat seat--you">
          <div className="zone zone--field">
            <span className="zone__label">seu campo</span>
            <Battlefield {...zones} seat={HUMAN_SEAT} />
          </div>
          <div className="zone zone--lands">
            <span className="zone__label">seus terrenos</span>
            <Lands {...zones} seat={HUMAN_SEAT} />
          </div>
          <div className="zone zone--hand">
            <span className="zone__label">sua mão</span>
            <Hand {...zones} seat={HUMAN_SEAT} />
          </div>
          <PlayerBar view={view} seat={HUMAN_SEAT} side="bottom" you />
        </section>
      </div>

      <aside className="zones-aside">
        <div className="asidezone-group">
          <div className="asidezone">
            <span className="asidezone__label">cemitério</span>
            <Graveyard {...zones} seat={BOT_SEAT} />
          </div>
          <div className="asidezone">
            <span className="asidezone__label">comando</span>
            <Command {...zones} seat={BOT_SEAT} />
          </div>
        </div>

        <div className="zones-aside__stack">
          <span className="zone__label">pilha</span>
          <Stack {...zones} />
        </div>

        <div className="asidezone-group">
          <div className="asidezone">
            <span className="asidezone__label">seu cemitério</span>
            <Graveyard {...zones} seat={HUMAN_SEAT} />
          </div>
          <div className="asidezone">
            <span className="asidezone__label">seu comando</span>
            <Command {...zones} seat={HUMAN_SEAT} />
          </div>
        </div>
      </aside>

      <aside className="sidebar">
        <CardInspector inspected={inspected} />
        {aside}
        <EventLog log={log} view={view} />
      </aside>

      <footer className={`promptbar ${yourMove ? 'promptbar--yours' : ''}`}>{prompt}</footer>
    </main>
  );
}
