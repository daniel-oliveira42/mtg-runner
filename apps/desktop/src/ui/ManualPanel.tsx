/**
 * The EDHPlay kit (ADR-027, ADR-029): everything a player does with the table
 * by hand that isn't about one specific card — the library, the hand, tokens,
 * life, player counters, the crown, dice, extra combats and emblems. Per-card
 * gestures live on the card itself (`CardActions`). Every button is a
 * `manual.*` action through the engine.
 */
import { useState } from 'react';
import type { PlayerView, Seat } from '@mtg-runner/engine';
import { BEAR_TOKEN, INSECT_TOKEN, TREASURE_TOKEN, ZOMBIE_DRUID_TOKEN } from '@mtg-runner/engine';
import type { Table } from '../game/useTable';
import { choosingTargets } from './CardActions';
import { COUNTER_LABEL } from './format';

const TOKENS = [
  { spec: TREASURE_TOKEN, label: 'Treasure' },
  { spec: INSECT_TOKEN, label: 'Inseto 1/1' },
  { spec: ZOMBIE_DRUID_TOKEN, label: 'Zumbi 2/2' },
  { spec: BEAR_TOKEN, label: 'Urso 2/2' },
];

const PLAYER_COUNTERS = ['poison', 'energy', 'experience'] as const;

export function ManualPanel({ table, view }: { table: Table; view: PlayerView }) {
  const you = table.youSeat;
  const locked = choosingTargets(table) || view.pending?.kind === 'librarySearch' || view.pending?.kind === 'arrangeTop';
  const act = table.act;
  const [n, setN] = useState(3);
  const [life, setLife] = useState(1);
  const [emblem, setEmblem] = useState<{ name: string; text: string } | null>(null);
  const alive = view.players.filter((p) => !p.lost);
  const opponents = alive.filter((p) => p.seat !== you);
  const count = Math.max(1, Math.floor(n) || 1);
  const amount = Math.max(1, Math.floor(life) || 1);

  const drain = (delta: number) => {
    for (const p of opponents) act({ type: 'manual.adjustLife', seat: you, player: p.seat, delta: -delta });
    act({ type: 'manual.adjustLife', seat: you, player: you, delta: delta * opponents.length });
  };
  const bumpCounter = (player: Seat, counter: string, delta: number) => {
    const now = view.players[player]?.counters[counter] ?? 0;
    act({ type: 'manual.setPlayerCounter', seat: you, player, counter, count: Math.max(0, now + delta) });
  };
  const setDesignation = (designation: 'monarch' | 'initiative', player: Seat) =>
    act({ type: 'manual.setDesignation', seat: you, designation, player: view.designations[designation] === player ? null : player });

  return (
    <div className={`manual ${locked ? 'manual--blocked' : ''}`}>
      <div className="manual__title">atalhos</div>
      {locked && <div className="manual__warn">indisponível enquanto você escolhe</div>}
      <fieldset disabled={locked}>
        <div className="manual__row">
          <span className="manual__label">grimório</span>
          <button onClick={() => act({ type: 'manual.searchLibrary', seat: you })} title="ver sua biblioteca inteira e tirar cartas dela">
            buscar
          </button>
          <button onClick={() => act({ type: 'manual.shuffle', seat: you, player: you })}>embaralhar</button>
          <label className="manual__num" title="quantas cartas">
            <input type="number" min={1} max={20} value={n} onChange={(e) => setN(Number(e.target.value))} />
          </label>
          <button onClick={() => act({ type: 'manual.lookTop', seat: you, count })} title="olhar, vidência, vigiar: você decide para onde vai cada carta">
            olhar {count}
          </button>
          <button onClick={() => act({ type: 'manual.revealTop', seat: you, count })}>revelar {count}</button>
          <button onClick={() => act({ type: 'manual.mill', seat: you, player: you, count })}>moer {count}</button>
          <button onClick={() => act({ type: 'manual.draw', seat: you, player: you, count })}>comprar {count}</button>
        </div>

        <div className="manual__row">
          <span className="manual__label">mão</span>
          <button onClick={() => act({ type: 'manual.revealHand', seat: you, to: 'all' })}>revelar a mão para a mesa</button>
        </div>

        <div className="manual__row">
          <span className="manual__label">fichas</span>
          {TOKENS.map((t) => (
            <button key={t.label} onClick={() => act({ type: 'manual.createToken', seat: you, token: t.spec })}>
              {t.label}
            </button>
          ))}
        </div>

        <div className="manual__row">
          <span className="manual__label">mesa</span>
          <button onClick={() => act({ type: 'manual.untapAll', seat: you, player: you })}>desvirar tudo</button>
          <button onClick={() => act({ type: 'manual.addCombat', seat: you })} title="mais uma fase de combate depois desta">
            combate extra
          </button>
          <button onClick={() => act({ type: 'manual.roll', seat: you, sides: 6 })}>d6</button>
          <button onClick={() => act({ type: 'manual.roll', seat: you, sides: 20 })}>d20</button>
          <button onClick={() => act({ type: 'manual.roll', seat: you, sides: 2 })}>moeda</button>
          <button onClick={() => setEmblem(emblem ? null : { name: '', text: '' })}>emblema…</button>
        </div>
        {emblem && (
          <div className="manual__row manual__emblem">
            <input placeholder="nome" value={emblem.name} onChange={(e) => setEmblem({ ...emblem, name: e.target.value })} />
            <input placeholder="texto" value={emblem.text} onChange={(e) => setEmblem({ ...emblem, text: e.target.value })} />
            <button
              disabled={!emblem.name.trim()}
              onClick={() => {
                act({ type: 'manual.createEmblem', seat: you, name: emblem.name, text: emblem.text });
                setEmblem(null);
              }}
            >
              criar
            </button>
          </div>
        )}

        <div className="manual__row">
          <span className="manual__label">vida</span>
          <label className="manual__num" title="quanto">
            <input type="number" min={1} max={99} value={life} onChange={(e) => setLife(Number(e.target.value))} />
          </label>
          <button onClick={() => drain(amount)} title="cada oponente perde, você ganha o total">
            drenar {amount}
          </button>
          {alive.map((p) => (
            <span key={p.seat} className="manual__group">
              <b>{p.name.slice(0, 8)}</b>
              <button onClick={() => act({ type: 'manual.adjustLife', seat: you, player: p.seat, delta: -amount })}>−{amount}</button>
              <button onClick={() => act({ type: 'manual.adjustLife', seat: you, player: p.seat, delta: amount })}>+{amount}</button>
            </span>
          ))}
        </div>

        <div className="manual__markers">
          <span className="manual__label">marcadores</span>
          {alive.map((p) => (
            <div key={p.seat} className="manual__marker-row">
              <b className="manual__marker-who">{p.name.slice(0, 10)}</b>
              {PLAYER_COUNTERS.map((c) => (
                <span key={c} className="manual__counter" title={COUNTER_LABEL[c]}>
                  <button onClick={() => bumpCounter(p.seat, c, -1)} disabled={!(p.counters[c] ?? 0)}>
                    −
                  </button>
                  <span>
                    {COUNTER_LABEL[c]!.slice(0, 3)} {p.counters[c] ?? 0}
                  </span>
                  <button onClick={() => bumpCounter(p.seat, c, 1)}>+</button>
                </span>
              ))}
              <button
                className={view.designations.monarch === p.seat ? 'btn--picked' : ''}
                title="monarca"
                onClick={() => setDesignation('monarch', p.seat)}
              >
                ♛
              </button>
              <button
                className={view.designations.initiative === p.seat ? 'btn--picked' : ''}
                title="iniciativa"
                onClick={() => setDesignation('initiative', p.seat)}
              >
                inic.
              </button>
            </div>
          ))}
        </div>
      </fieldset>
    </div>
  );
}
