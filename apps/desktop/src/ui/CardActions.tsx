/**
 * EDHPlay-style cardboard gestures on one card. Every button is a `manual.*`
 * action through the engine (ADR-004/027) — never a free client move.
 */
import type { ObjectId, ObjectView, PlayerView, Seat } from '@mtg-runner/engine';
import type { Table } from '../game/useTable';
import type { ManualZone } from '@mtg-runner/engine';

export function CardActions({
  card,
  view,
  table,
  locked,
}: {
  card: ObjectView;
  view: PlayerView;
  table: Table;
  locked?: boolean;
}) {
  const you = table.youSeat;
  if (!view.players[you]?.manualAllowed) return null;

  const act = table.act;
  const id = card.objectId;
  const onBf = card.zone === 'battlefield';
  const hosts = view.battlefield.filter((o) => o.objectId !== id);
  const doesntUntap = card.modifiers.some((m) => m.flags?.includes('doesntUntap'));
  const plus = card.counters['+1/+1'] ?? 0;
  const minus = card.counters['-1/-1'] ?? 0;
  const loyalty = card.counters['loyalty'] ?? 0;

  const move = (to: ManualZone) => act({ type: 'manual.moveCard', seat: you, objectId: id, to });
  const bump = (counter: string, count: number) => act({ type: 'manual.setCounters', seat: you, objectId: id, counter, count });

  return (
    <div className={`card-actions ${locked ? 'card-actions--locked' : ''}`}>
      {locked && <em className="card-actions__warn">indisponível enquanto você escolhe alvos</em>}
      <fieldset disabled={locked}>
        {onBf && (
          <div className="card-actions__row">
            <button onClick={() => act({ type: 'manual.tap', seat: you, objectId: id, tapped: !card.tapped })}>
              {card.tapped ? 'desvirar' : 'virar'}
            </button>
            <button onClick={() => bump('+1/+1', plus + 1)}>+1/+1</button>
            <button onClick={() => bump('+1/+1', Math.max(0, plus - 1))} disabled={plus === 0}>
              −1/+1
            </button>
            <button onClick={() => bump('-1/-1', minus + 1)}>−1/−1</button>
            <button onClick={() => bump('loyalty', loyalty + 1)}>lealdade+</button>
            <button onClick={() => bump('loyalty', Math.max(0, loyalty - 1))} disabled={loyalty === 0}>
              lealdade−
            </button>
            <button
              onClick={() =>
                act({
                  type: 'manual.addModifier',
                  seat: you,
                  objectId: id,
                  modifier: { power: 2, toughness: 2, until: 'endOfTurn', note: 'manual +2/+2' },
                })
              }
            >
              +2/+2 turno
            </button>
            {doesntUntap ? (
              card.modifiers
                .filter((m) => m.flags?.includes('doesntUntap'))
                .map((m) => (
                  <button key={m.id} onClick={() => act({ type: 'manual.removeModifier', seat: you, objectId: id, modifierId: m.id })}>
                    pode desvirar
                  </button>
                ))
            ) : (
              <button
                onClick={() =>
                  act({
                    type: 'manual.addModifier',
                    seat: you,
                    objectId: id,
                    modifier: { flags: ['doesntUntap'], until: null, note: 'does not untap' },
                  })
                }
              >
                não desvira
              </button>
            )}
          </div>
        )}
        {onBf && hosts.length > 0 && (
          <div className="card-actions__row">
            <span className="card-actions__label">anexar</span>
            <select
              value={card.attachedTo ?? ''}
              onChange={(e) =>
                act({
                  type: 'manual.attach',
                  seat: you,
                  objectId: id,
                  to: e.target.value ? Number(e.target.value) : null,
                })
              }
            >
              <option value="">— solto —</option>
              {hosts.map((h) => (
                <option key={h.objectId} value={h.objectId}>
                  {h.name}
                </option>
              ))}
            </select>
          </div>
        )}
        {onBf && view.players.length > 1 && (
          <div className="card-actions__row">
            <span className="card-actions__label">controle</span>
            {view.players
              .filter((p) => !p.lost && p.seat !== card.controller)
              .map((p) => (
                <button key={p.seat} onClick={() => act({ type: 'manual.setController', seat: you, objectId: id, controller: p.seat })}>
                  {p.name.slice(0, 8)}
                </button>
              ))}
          </div>
        )}
        <div className="card-actions__row">
          {card.zone !== 'battlefield' && <button onClick={() => move('battlefield')}>→ campo</button>}
          {card.zone !== 'hand' && <button onClick={() => move('hand')}>→ mão</button>}
          {card.zone !== 'graveyard' && <button onClick={() => move('graveyard')}>→ cemitério</button>}
          {card.zone !== 'exile' && <button onClick={() => move('exile')}>→ exílio</button>}
          {card.zone !== 'command' && <button onClick={() => move('command')}>→ comando</button>}
        </div>
      </fieldset>
    </div>
  );
}

export function choosingTargets(table: Table): boolean {
  const kind = table.snapshot.pending?.kind;
  return kind === 'targets' || kind === 'payment' || kind === 'chooseX';
}

export function lifeButtons(table: Table, view: PlayerView, player: Seat) {
  const you = table.youSeat;
  const locked = choosingTargets(table);
  const bump = (delta: number) => table.act({ type: 'manual.adjustLife', seat: you, player, delta });
  return (
    <span className="life-btns">
      <button disabled={locked} onClick={(e) => (e.stopPropagation(), bump(-5))}>
        −5
      </button>
      <button disabled={locked} onClick={(e) => (e.stopPropagation(), bump(-1))}>
        −1
      </button>
      <button disabled={locked} onClick={(e) => (e.stopPropagation(), bump(1))}>
        +1
      </button>
    </span>
  );
}
