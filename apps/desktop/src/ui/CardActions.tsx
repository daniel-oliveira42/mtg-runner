/**
 * EDHPlay-style cardboard gestures on one card. Every button is a `manual.*`
 * action through the engine (ADR-004/027) — never a free client move.
 */
import { expandAssist, type ObjectId, type ObjectView, type PlayerView, type Seat } from '@mtg-runner/engine';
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
  const assists = view.defs[card.oracleId]?.faces[card.faceIndex]?.script?.assists ?? [];
  const bump = (counter: string, count: number) => act({ type: 'manual.setCounters', seat: you, objectId: id, counter, count });

  return (
    <div className={`card-actions ${locked ? 'card-actions--locked' : ''}`}>
      {locked && <em className="card-actions__warn">Indisponível enquanto você escolhe alvos</em>}
      <fieldset disabled={locked}>
        {assists.length > 0 && <AssistButtons card={card} view={view} table={table} />}
        {onBf && (
          <div className="card-actions__row">
            <button onClick={() => act({ type: 'manual.tap', seat: you, objectId: id, tapped: !card.tapped })}>
              {card.tapped ? 'Desvirar' : 'Virar'}
            </button>
            {(view.defs[card.oracleId]?.faces.length ?? 1) > 1 && (
              <button onClick={() => act({ type: 'manual.transform', seat: you, objectId: id })}>Transformar</button>
            )}
            <button onClick={() => bump('+1/+1', plus + 1)}>+1/+1</button>
            <button onClick={() => bump('+1/+1', Math.max(0, plus - 1))} disabled={plus === 0}>
              −1/+1
            </button>
            <button onClick={() => bump('-1/-1', minus + 1)}>−1/−1</button>
            <button onClick={() => bump('loyalty', loyalty + 1)}>Lealdade+</button>
            <button onClick={() => bump('loyalty', Math.max(0, loyalty - 1))} disabled={loyalty === 0}>
              Lealdade−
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
                    Pode desvirar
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
                Não desvira
              </button>
            )}
          </div>
        )}
        {onBf && hosts.length > 0 && (
          <div className="card-actions__row">
            <span className="card-actions__label">Anexar</span>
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
            <span className="card-actions__label">Controle</span>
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
          {card.zone !== 'exile' && (
            <button onClick={() => act({ type: 'manual.moveCard', seat: you, objectId: id, to: 'exile', faceDown: true })}>
              → exílio virada
            </button>
          )}
          {card.zone !== 'command' && <button onClick={() => move('command')}>→ comando</button>}
          {card.zone !== 'library' && (
            <>
              <button onClick={() => act({ type: 'manual.moveCard', seat: you, objectId: id, to: 'library', position: 'top' })}>
                → topo do grimório
              </button>
              <button onClick={() => act({ type: 'manual.moveCard', seat: you, objectId: id, to: 'library', position: 'bottom' })}>
                → fundo do grimório
              </button>
            </>
          )}
        </div>
        {card.zone !== 'hand' && (
          <div className="card-actions__row">
            <span className="card-actions__label">Cópia</span>
            <button onClick={() => act({ type: 'manual.copyToken', seat: you, objectId: id })}>Ficha cópia</button>
            {card.types.includes('Creature') && (
              <button
                title="uma cópia que é 1/1 Inseto preto e verde (Grist)"
                onClick={() =>
                  act({
                    type: 'manual.copyToken',
                    seat: you,
                    objectId: id,
                    overrides: { power: 1, toughness: 1, colors: ['B', 'G'], subtypes: ['Insect'] },
                  })
                }
              >
                Cópia 1/1 Inseto
              </button>
            )}
          </div>
        )}
        {(card.zone === 'exile' || card.zone === 'graveyard') && view.players.length > 1 && (
          <div className="card-actions__row">
            <span className="card-actions__label">Pode jogar</span>
            {view.players
              .filter((p) => !p.lost)
              .map((p) => (
                <button
                  key={p.seat}
                  className={card.mayPlay?.seat === p.seat ? 'btn--picked' : ''}
                  title="até o fim do próximo turno desse jogador"
                  onClick={() =>
                    act({
                      type: 'manual.grantPlay',
                      seat: you,
                      objectId: id,
                      to: card.mayPlay?.seat === p.seat ? null : p.seat,
                      until: 'yourNextTurn',
                    })
                  }
                >
                  {p.name.slice(0, 8)}
                </button>
              ))}
          </div>
        )}
      </fieldset>
    </div>
  );
}

/** The card's own shortcuts (ADR-034), each one a batch of `manual.*` actions. */
export function AssistButtons({ card, view, table }: { card: ObjectView; view: PlayerView; table: Table }) {
  const assists = view.defs[card.oracleId]?.faces[card.faceIndex]?.script?.assists ?? [];
  if (!assists.length || !view.players[table.youSeat]?.manualAllowed) return null;
  return (
    <div className="card-actions__row card-actions__assists">
      <span className="card-actions__label">Atalhos</span>
      {assists.map((a) => (
        <button
          key={a.label}
          className="assist"
          onClick={() => {
            for (const action of expandAssist(view, table.youSeat, card.objectId, a)) table.act(action);
          }}
        >
          {a.label}
        </button>
      ))}
    </div>
  );
}

export function choosingTargets(table: Table): boolean {
  const kind = table.snapshot.pending?.kind;
  return kind === 'targets' || kind === 'payment' || kind === 'chooseX' || kind === 'chooseModes';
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
