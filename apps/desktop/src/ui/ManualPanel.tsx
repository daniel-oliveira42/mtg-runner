/**
 * The EDHPlay kit (ADR-027, ADR-029) as its own modal behind the ⚡ button:
 * everything a player does with the table by hand that isn't about one specific
 * card — the library, the hand, tokens, life, player counters, the crown, dice,
 * extra combats and emblems. Per-card gestures are the card's right-click menu
 * (CardMenu.tsx). Every button is a `manual.*` action through the engine.
 *
 * A gesture whose result you want to see on the table (drawing, milling, a
 * library search that opens its own overlay, a die) closes the modal; the ones
 * clicked in runs — tokens, life, player counters — keep it open.
 */
import { useEffect, useState, type ReactNode } from 'react';
import type { Action, PlayerView, Seat } from '@mtg-runner/engine';
import { BEAR_TOKEN, INSECT_TOKEN, TREASURE_TOKEN, ZOMBIE_DRUID_TOKEN } from '@mtg-runner/engine';
import type { Table } from '../game/useTable';
import { choosingTargets } from './CardActions';
import { COUNTER_LABEL } from './format';
import { Crown } from 'lucide-react';
import { Icon } from './Icon';

const TOKENS = [
  { spec: TREASURE_TOKEN, label: 'Treasure' },
  { spec: INSECT_TOKEN, label: 'Inseto 1/1' },
  { spec: ZOMBIE_DRUID_TOKEN, label: 'Zumbi 2/2' },
  { spec: BEAR_TOKEN, label: 'Urso 2/2' },
];

const PLAYER_COUNTERS = ['poison', 'energy', 'experience'] as const;

export function ManualPanel({ table, view, onClose }: { table: Table; view: PlayerView; onClose: () => void }) {
  const you = table.youSeat;
  const locked = choosingTargets(table) || view.pending?.kind === 'librarySearch' || view.pending?.kind === 'arrangeTop';
  const act = table.act;
  const [n, setN] = useState(3);
  const [life, setLife] = useState(1);
  const [emblem, setEmblem] = useState({ name: '', text: '' });
  const alive = view.players.filter((p) => !p.lost);
  const opponents = alive.filter((p) => p.seat !== you);
  const count = Math.max(1, Math.floor(n) || 1);
  const amount = Math.max(1, Math.floor(life) || 1);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onClose]);

  const once = (...actions: Action[]) => {
    for (const a of actions) act(a);
    onClose();
  };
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
    <div className="history-overlay" onClick={onClose}>
      <div
        className="history-overlay__panel manual-modal"
        role="dialog"
        aria-modal="true"
        aria-label="Kit manual"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="history-overlay__head">
          <span>Kit manual</span>
          <button onClick={onClose}>Fechar</button>
        </div>
        {locked && <div className="manual__warn">Indisponível enquanto você escolhe</div>}

        <fieldset className="manual" disabled={locked}>
          <Section title="Grimório">
            <div className="manual__row">
              <button
                onClick={() => once({ type: 'manual.searchLibrary', seat: you })}
                title="ver sua biblioteca inteira e tirar cartas dela"
              >
                Buscar
              </button>
              <button onClick={() => once({ type: 'manual.shuffle', seat: you, player: you })}>Embaralhar</button>
            </div>
            <div className="manual__row">
              <label className="manual__num" title="quantas cartas">
                <input type="number" min={1} max={20} value={n} onChange={(e) => setN(Number(e.target.value))} />
                <span>cartas</span>
              </label>
            </div>
            <div className="manual__row">
              <button
                onClick={() => once({ type: 'manual.lookTop', seat: you, count })}
                title="olhar, vidência, vigiar: você decide para onde vai cada carta"
              >
                Olhar {count}
              </button>
              <button onClick={() => once({ type: 'manual.revealTop', seat: you, count })}>Revelar {count}</button>
              <button onClick={() => once({ type: 'manual.mill', seat: you, player: you, count })}>Moer {count}</button>
              <button onClick={() => once({ type: 'manual.draw', seat: you, player: you, count })}>Comprar {count}</button>
            </div>
          </Section>

          <Section title="Mão">
            <div className="manual__row">
              <button onClick={() => once({ type: 'manual.revealHand', seat: you, to: 'all' })}>Revelar a mão para a mesa</button>
            </div>
          </Section>

          <Section title="Fichas">
            <div className="manual__row">
              {TOKENS.map((t) => (
                <button key={t.label} onClick={() => act({ type: 'manual.createToken', seat: you, token: t.spec })}>
                  {t.label}
                </button>
              ))}
            </div>
          </Section>

          <Section title="Mesa">
            <div className="manual__row">
              <button onClick={() => once({ type: 'manual.untapAll', seat: you, player: you })}>Desvirar tudo</button>
              <button onClick={() => once({ type: 'manual.addCombat', seat: you })} title="mais uma fase de combate depois desta">
                Combate extra
              </button>
            </div>
            <div className="manual__row">
              <button onClick={() => once({ type: 'manual.roll', seat: you, sides: 6 })}>d6</button>
              <button onClick={() => once({ type: 'manual.roll', seat: you, sides: 20 })}>d20</button>
              <button onClick={() => once({ type: 'manual.roll', seat: you, sides: 2 })}>Moeda</button>
            </div>
          </Section>

          <Section title="Emblema">
            <div className="manual__row manual__emblem">
              <input placeholder="nome" value={emblem.name} onChange={(e) => setEmblem({ ...emblem, name: e.target.value })} />
              <input placeholder="texto" value={emblem.text} onChange={(e) => setEmblem({ ...emblem, text: e.target.value })} />
              <button
                disabled={!emblem.name.trim()}
                onClick={() => once({ type: 'manual.createEmblem', seat: you, name: emblem.name, text: emblem.text })}
              >
                Criar
              </button>
            </div>
          </Section>

          <Section title="Vida" wide>
            <div className="manual__row">
              <label className="manual__num" title="quanto">
                <input type="number" min={1} max={99} value={life} onChange={(e) => setLife(Number(e.target.value))} />
              </label>
              <button onClick={() => drain(amount)} title="cada oponente perde, você ganha o total">
                Drenar {amount}
              </button>
            </div>
            <div className="manual__players">
              {alive.map((p) => (
                <span key={p.seat} className="manual__group">
                  <b>{p.name}</b>
                  <em>{p.life}</em>
                  <button onClick={() => act({ type: 'manual.adjustLife', seat: you, player: p.seat, delta: -amount })}>−{amount}</button>
                  <button onClick={() => act({ type: 'manual.adjustLife', seat: you, player: p.seat, delta: amount })}>+{amount}</button>
                </span>
              ))}
            </div>
          </Section>

          <Section title="Marcadores" wide>
            <div className="manual__markers">
              {alive.map((p) => (
                <div key={p.seat} className="manual__marker-row">
                  <b className="manual__marker-who">{p.name}</b>
                  {PLAYER_COUNTERS.map((c) => (
                    <span key={c} className="manual__counter" title={COUNTER_LABEL[c]}>
                      <button onClick={() => bumpCounter(p.seat, c, -1)} disabled={!(p.counters[c] ?? 0)}>
                        −
                      </button>
                      <span>
                        {COUNTER_LABEL[c]} {p.counters[c] ?? 0}
                      </span>
                      <button onClick={() => bumpCounter(p.seat, c, 1)}>+</button>
                    </span>
                  ))}
                  <button
                    className={view.designations.monarch === p.seat ? 'btn--picked' : ''}
                    title="monarca"
                    onClick={() => setDesignation('monarch', p.seat)}
                  >
                    <Icon icon={Crown} size={13} /> monarca
                  </button>
                  <button
                    className={view.designations.initiative === p.seat ? 'btn--picked' : ''}
                    title="iniciativa"
                    onClick={() => setDesignation('initiative', p.seat)}
                  >
                    iniciativa
                  </button>
                </div>
              ))}
            </div>
          </Section>
        </fieldset>
      </div>
    </div>
  );
}

function Section({ title, wide, children }: { title: string; wide?: boolean; children: ReactNode }) {
  return (
    <section className={`manual__section ${wide ? 'manual__section--wide' : ''}`.trim()}>
      <h3 className="manual__title">{title}</h3>
      {children}
    </section>
  );
}
