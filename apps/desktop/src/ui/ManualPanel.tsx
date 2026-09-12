/**
 * "Papelão" controls (ADR-004): manual.* are engine actions, not a free-move
 * client — they validate, emit events and show up in the bot's world model.
 *
 * The fixture decks are fully scripted, so this panel is a debugging tool today;
 * it becomes the critical path when real unscripted cards arrive (M2).
 */
import { useState } from 'react';
import type { ObjectId, PlayerView, Seat } from '@mtg-runner/engine';
import type { Table } from '../game/useTable';

const BEAR = {
  name: 'Ficha 2/2',
  colors: [] as [],
  types: ['Creature'] as ['Creature'],
  subtypes: ['Bear'],
  power: 2,
  toughness: 2,
  keywords: [] as string[],
};

export function ManualPanel({ table, view }: { table: Table; view: PlayerView }) {
  const { youSeat } = table;
  const [target, setTarget] = useState<ObjectId | ''>('');
  const mine = view.battlefield.filter((o) => o.controller === youSeat);
  const selected = mine.find((o) => o.objectId === target);

  // A manual action makes the engine reissue the pending decision, and a cast in
  // progress is cancelled back to priority (engine.ts reissuePending). So while
  // targets or payment are being chosen, this panel stays out of the way.
  const choosingTargets =
    table.snapshot.pending?.kind === 'targets' ||
    table.snapshot.pending?.kind === 'payment' ||
    table.snapshot.pending?.kind === 'chooseX';
  const act = table.act;

  const life = (player: Seat, delta: number) => act({ type: 'manual.adjustLife', seat: youSeat, player, delta });

  return (
    <div className={`manual ${choosingTargets ? 'manual--blocked' : ''}`}>
      <div className="manual__title">modo manual</div>

      {choosingTargets && <div className="manual__warn">indisponível enquanto você escolhe alvos</div>}

      <fieldset disabled={choosingTargets}>
        <div className="manual__row">
          <span className="manual__label">vida</span>
          {view.players.map((p) => (
            <span key={p.seat} className="manual__group">
              <b>{p.name.slice(0, 8)}</b>
              <button onClick={() => life(p.seat, -5)}>−5</button>
              <button onClick={() => life(p.seat, -1)}>−1</button>
              <button onClick={() => life(p.seat, +1)}>+1</button>
            </span>
          ))}
        </div>

        <div className="manual__row">
          <span className="manual__label">permanente</span>
          <select value={target} onChange={(e) => setTarget(e.target.value ? Number(e.target.value) : '')}>
            <option value="">— escolha —</option>
            {mine.map((o) => (
              <option key={o.objectId} value={o.objectId}>
                {o.name} {o.tapped ? '(virado)' : ''}
              </option>
            ))}
          </select>
        </div>

        {selected && (
          <div className="manual__row manual__row--wrap">
            <button onClick={() => act({ type: 'manual.tap', seat: youSeat, objectId: selected.objectId, tapped: !selected.tapped })}>
              {selected.tapped ? 'desvirar' : 'virar'}
            </button>
            <button
              onClick={() =>
                act({
                  type: 'manual.setCounters',
                  seat: youSeat,
                  objectId: selected.objectId,
                  counter: '+1/+1',
                  count: (selected.counters['+1/+1'] ?? 0) + 1,
                })
              }
            >
              +1/+1
            </button>
            <button
              onClick={() =>
                act({
                  type: 'manual.addModifier',
                  seat: youSeat,
                  objectId: selected.objectId,
                  modifier: { power: 2, toughness: 2, until: 'endOfTurn', note: 'manual +2/+2' },
                })
              }
            >
              +2/+2 (turno)
            </button>
            <button onClick={() => act({ type: 'manual.moveCard', seat: youSeat, objectId: selected.objectId, to: 'graveyard' })}>
              → cemitério
            </button>
            <button onClick={() => act({ type: 'manual.moveCard', seat: youSeat, objectId: selected.objectId, to: 'hand' })}>
              → mão
            </button>
          </div>
        )}

        <div className="manual__row">
          <button onClick={() => act({ type: 'manual.createToken', seat: youSeat, token: BEAR })}>criar ficha 2/2</button>
          <button
            onClick={() =>
              act({
                type: 'manual.reveal',
                seat: youSeat,
                objectIds: (view.zones[youSeat]?.hand ?? []).flatMap((c) => ('hidden' in c ? [] : [c.objectId])),
                // showing your hand shows it to the whole table, not to one opponent
                to: view.players.flatMap((p) => (p.seat === youSeat ? [] : [p.seat])),
                until: 'endOfTurn',
              })
            }
          >
            revelar a mão
          </button>
        </div>
      </fieldset>
    </div>
  );
}
