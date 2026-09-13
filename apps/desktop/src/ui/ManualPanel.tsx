/**
 * Shortcut palette (ADR-027): tokens, mill/draw, mass life. Per-card cardboard
 * lives on the card itself (`CardActions`), not in a dropdown of permanents.
 */
import type { PlayerView, Seat } from '@mtg-runner/engine';
import { BEAR_TOKEN, INSECT_TOKEN, TREASURE_TOKEN, ZOMBIE_DRUID_TOKEN } from '@mtg-runner/engine';
import type { Table } from '../game/useTable';
import { choosingTargets } from './CardActions';

const TOKENS = [
  { spec: TREASURE_TOKEN, label: 'Treasure' },
  { spec: INSECT_TOKEN, label: 'Inseto 1/1' },
  { spec: ZOMBIE_DRUID_TOKEN, label: 'Zumbi 2/2' },
  { spec: BEAR_TOKEN, label: 'Urso 2/2' },
];

export function ManualPanel({ table, view }: { table: Table; view: PlayerView }) {
  const you = table.youSeat;
  const locked = choosingTargets(table);
  const act = table.act;
  const opponents = view.players.filter((p) => !p.lost && p.seat !== you);

  const eachOpp = (delta: number) => {
    for (const p of opponents) act({ type: 'manual.adjustLife', seat: you, player: p.seat, delta });
    if (delta < 0) act({ type: 'manual.adjustLife', seat: you, player: you, delta: -delta * opponents.length });
  };

  return (
    <div className={`manual ${locked ? 'manual--blocked' : ''}`}>
      <div className="manual__title">atalhos</div>
      {locked && <div className="manual__warn">indisponível enquanto você escolhe alvos</div>}
      <fieldset disabled={locked}>
        <div className="manual__row">
          <span className="manual__label">fichas</span>
          {TOKENS.map((t) => (
            <button key={t.label} onClick={() => act({ type: 'manual.createToken', seat: you, token: t.spec })}>
              {t.label}
            </button>
          ))}
        </div>
        <div className="manual__row">
          <span className="manual__label">biblioteca</span>
          <button onClick={() => act({ type: 'manual.mill', seat: you, player: you, count: 1 })}>moer 1</button>
          <button onClick={() => act({ type: 'manual.mill', seat: you, player: you, count: 3 })}>moer 3</button>
          <button onClick={() => act({ type: 'manual.draw', seat: you, player: you, count: 1 })}>comprar 1</button>
        </div>
        <div className="manual__row">
          <span className="manual__label">mesa</span>
          <button onClick={() => eachOpp(-1)} title="cada oponente −1, você ganha o total">
            oponentes −1 / você +
          </button>
          <button onClick={() => eachOpp(-2)}>oponentes −2 / você +</button>
          {view.players.map((p) => (
            <span key={p.seat} className="manual__group">
              <b>{p.name.slice(0, 8)}</b>
              <button onClick={() => act({ type: 'manual.adjustLife', seat: you, player: p.seat as Seat, delta: -1 })}>−1</button>
              <button onClick={() => act({ type: 'manual.adjustLife', seat: you, player: p.seat as Seat, delta: 1 })}>+1</button>
            </span>
          ))}
        </div>
      </fieldset>
    </div>
  );
}
