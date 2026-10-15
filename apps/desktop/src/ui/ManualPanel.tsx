import { tr } from '../i18n';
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
import { useState, type ReactNode } from 'react';
import type { Action, PlayerView, Seat } from '@mtg-runner/engine';
import { BEAR_TOKEN, INSECT_TOKEN, TREASURE_TOKEN, ZOMBIE_DRUID_TOKEN } from '@mtg-runner/engine';
import type { Table } from '../game/useTable';
import { choosingTargets } from './CardActions';
import { COUNTER_LABEL } from './format';
import { Crown } from 'lucide-react';
import { Icon } from './Icon';
import { Dialog } from './Dialog';
import { LibraryControls } from './LibraryControls';

const TOKENS = [
  { spec: TREASURE_TOKEN, get label() { return tr("Treasure"); } },
  { spec: INSECT_TOKEN, get label() { return tr("Inseto 1/1"); } },
  { spec: ZOMBIE_DRUID_TOKEN, get label() { return tr("Zumbi 2/2"); } },
  { spec: BEAR_TOKEN, get label() { return tr("Urso 2/2"); } },
];

const PLAYER_COUNTERS = ['poison', 'energy', 'experience'] as const;

export function ManualPanel({ table, view, onClose }: { table: Table; view: PlayerView; onClose: () => void }) {
  const you = table.youSeat;
  // At the table your own library session locks only the library section (LibraryControls); nobody else's locks anything (R12).
  const ownLook = (view.pending?.kind === 'librarySearch' || view.pending?.kind === 'arrangeTop') && view.pending.seat === you;
  const locked = choosingTargets(table) || (ownLook && view.play !== 'table');
  const act = table.act;
  const [life, setLife] = useState(1);
  const [emblem, setEmblem] = useState({ name: '', text: '' });
  const alive = view.players.filter((p) => !p.lost);
  const opponents = alive.filter((p) => p.seat !== you);
  const amount = Math.max(1, Math.floor(life) || 1);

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
    <Dialog title={tr("Kit manual")} eyebrow={tr("Atalhos da mesa · Z")} width="wide" className="manual-modal" onClose={onClose}>
      {locked && <div className="manual__warn">{tr("Indisponível enquanto você escolhe — termine a decisão primeiro")}</div>}

      <fieldset className="manual" disabled={locked}>
        <Section title={tr("Grimório")}>
          <LibraryControls table={table} view={view} onClose={onClose} />
        </Section>

        <Section title={tr("Mão")}>
          <div className="manual__row">
            <button onClick={() => once({ type: 'manual.revealHand', seat: you, to: 'all' })}>{tr("Revelar a mão para a mesa")}</button>
          </div>
        </Section>

        <Section title={tr("Fichas")}>
          <div className="manual__row">
            {TOKENS.map((t) => (
              <button data-tutorial={t.spec === BEAR_TOKEN ? 'token-bear' : undefined} key={t.spec.name} onClick={() => act({ type: 'manual.createToken', seat: you, token: t.spec })}>
                {t.label}
              </button>
            ))}
          </div>
        </Section>

        <Section title={tr("Mesa")}>
          <div className="manual__row">
            <button onClick={() => once({ type: 'manual.untapAll', seat: you, player: you })}>{tr("Desvirar tudo")}</button>
            {view.play !== 'table' && (
              <button onClick={() => once({ type: 'manual.addCombat', seat: you })} title={tr("mais uma fase de combate depois desta")}>{tr("Combate extra")}</button>
            )}
          </div>
          <div className="manual__row">
            <button onClick={() => once({ type: 'manual.roll', seat: you, sides: 6 })}>d6</button>
            <button onClick={() => once({ type: 'manual.roll', seat: you, sides: 20 })}>d20</button>
            <button onClick={() => once({ type: 'manual.roll', seat: you, sides: 2 })}>{tr("Moeda")}</button>
          </div>
        </Section>

        <Section title={tr("Emblema")}>
          <div className="manual__row manual__emblem">
            <input placeholder={tr("nome")} value={emblem.name} onChange={(e) => setEmblem({ ...emblem, name: e.target.value })} />
            <input placeholder={tr("texto")} value={emblem.text} onChange={(e) => setEmblem({ ...emblem, text: e.target.value })} />
            <button
              disabled={!emblem.name.trim()}
              onClick={() => once({ type: 'manual.createEmblem', seat: you, name: emblem.name, text: emblem.text })}
            >{tr("Criar")}</button>
          </div>
        </Section>

        <Section title={tr("Vida")} wide>
          <div className="manual__row">
            <Stepper label={tr("de vida")} value={amount} min={1} max={99} onChange={setLife} />
            <button onClick={() => drain(amount)} title={tr("cada oponente perde, você ganha o total")}>{tr("Drenar")}{amount}
            </button>
          </div>
          <div className="manual__players">
            {alive.map((p) => (
              <span key={p.seat} className="manual__group" data-hue={p.seat}>
                <b>{p.name}</b>
                <em>{p.life}</em>
                <button onClick={() => act({ type: 'manual.adjustLife', seat: you, player: p.seat, delta: -amount })}>−{amount}</button>
                <button onClick={() => act({ type: 'manual.adjustLife', seat: you, player: p.seat, delta: amount })}>+{amount}</button>
              </span>
            ))}
          </div>
        </Section>

        <Section title={tr("Marcadores")} wide>
          <div className="manual__markers">
            {alive.map((p) => (
              <div key={p.seat} className="manual__marker-row" data-hue={p.seat}>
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
                  className={view.designations.monarch === p.seat ? 'is-on' : ''}
                  title={tr("monarca")}
                  onClick={() => setDesignation('monarch', p.seat)}
                >
                  <Icon icon={Crown} size={13} />{tr("monarca")}</button>
                <button
                  className={view.designations.initiative === p.seat ? 'is-on' : ''}
                  title={tr("iniciativa")}
                  onClick={() => setDesignation('initiative', p.seat)}
                >{tr("iniciativa")}</button>
              </div>
            ))}
          </div>
        </Section>
      </fieldset>
    </Dialog>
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

/** a small count picked with − / + instead of a number field */
function Stepper({ label, value, min, max, onChange }: { label: string; value: number; min: number; max: number; onChange: (n: number) => void }) {
  return (
    <span className="manual__stepper">
      <button type="button" aria-label={tr("menos {0}", [label])} disabled={value <= min} onClick={() => onChange(Math.max(min, value - 1))}>
        −
      </button>
      <b>{value}</b>
      <button type="button" aria-label={tr("mais {0}", [label])} disabled={value >= max} onClick={() => onChange(Math.min(max, value + 1))}>
        +
      </button>
      <span>{label}</span>
    </span>
  );
}
