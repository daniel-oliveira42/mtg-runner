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
 * clicked in runs — life, player counters — keep it open. Tokens have their
 * own window (TokenDialog.tsx), which "Nova ficha…" opens in place of this one.
 *
 * At the table your macros (game/keyPrefs.ts) come first: one click runs one,
 * and the editor (MacroEditor.tsx) opens in place of the kit.
 */
import { useState, type ReactNode } from 'react';
import type { Action, EmblemSpec, PlayerView, Seat, TokenSpec } from '@mtg-runner/engine';
import type { Table } from '../game/useTable';
import { choosingTargets } from './CardActions';
import { COUNTER_LABEL } from './format';
import { Castle, Crown, Pencil, Sparkles } from 'lucide-react';
import { PLAYER_COUNTERS, PLAYER_COUNTER_ICON } from './playerCounters';
import { Icon } from './Icon';
import { Dialog } from './Dialog';
import { EmblemChip } from './EmblemArt';
import { LibraryControls } from './LibraryControls';
import { EditableNumber } from './EditableNumber';
import { useLifePreview } from './lifePreviewStore';
import { expandMacro, newMacroId, useKeyPrefs, type Macro } from '../game/keyPrefs';
import { MacroEditor, stepText } from './MacroEditor';
import { formatChord } from './tableKeymap';

export function ManualPanel({ table, view, deckTokens = [], deckEmblems = [], editMacro, onClose, onNewToken }: {
  table: Table;
  view: PlayerView;
  deckTokens?: readonly TokenSpec[];
  deckEmblems?: readonly EmblemSpec[];
  /** opens straight into the editor with this macro (the token window's "Guardar como macro") */
  editMacro?: Macro;
  onClose: () => void;
  onNewToken: () => void;
}) {
  const you = table.youSeat;
  const { macros } = useKeyPrefs();
  const [editing, setEditing] = useState<Macro | null>(editMacro ?? null);
  // At the table your own library session locks only the library section (LibraryControls); nobody else's locks anything (R12).
  const ownLook = (view.pending?.kind === 'librarySearch' || view.pending?.kind === 'arrangeTop') && view.pending.seat === you;
  const locked = choosingTargets(table) || (ownLook && view.play !== 'table');
  const act = table.act;
  const [life, setLife] = useState(1);
  const [emblem, setEmblem] = useState({ name: '', text: '' });
  const [sides, setSides] = useState(4);
  const [marker, setMarker] = useState({ name: '', player: you });
  const alive = view.players.filter((p) => !p.lost);
  const opponents = alive.filter((p) => p.seat !== you);
  const amount = Math.max(1, Math.floor(life) || 1);
  // the listed counters, then any other one a player has (named by hand); the pool's `mana:*` lives with the mana
  const counterNames = [
    ...PLAYER_COUNTERS,
    ...[...new Set(alive.flatMap((p) => Object.keys(p.counters)))].filter((c) => !c.startsWith('mana:') && !(PLAYER_COUNTERS as readonly string[]).includes(c)).sort(),
  ];
  const markerName = marker.name.trim().toLowerCase().slice(0, 40);

  const once = (...actions: Action[]) => {
    for (const a of actions) act(a);
    onClose();
  };
  const drain = (delta: number) => {
    for (const p of opponents) act({ type: 'manual.adjustLife', seat: you, player: p.seat, delta: -delta });
    act({ type: 'manual.adjustLife', seat: you, player: you, delta: delta * opponents.length });
  };
  const bumpCounter = (player: Seat, counter: string, delta: number) =>
    act({ type: 'manual.adjustPlayerCounter', seat: you, player, counter, delta });
  const setDesignation = (designation: 'monarch' | 'initiative', player: Seat) =>
    act({ type: 'manual.setDesignation', seat: you, designation, player: view.designations[designation] === player ? null : player });
  const runMacro = (macro: Macro) => {
    const action = expandMacro(view, you, macro);
    if (action) once(action);
  };

  if (editing) {
    // the editor opened from the token window closes back to the table; from the kit, back to the kit
    return <MacroEditor table={table} view={view} deckTokens={deckTokens} initial={editing} onDone={editMacro ? onClose : () => setEditing(null)} />;
  }

  return (
    <Dialog title={tr("Kit manual")} eyebrow={tr("Atalhos da mesa · Z")} width="wide" className="manual-modal" onClose={onClose}>
      {locked && <div className="manual__warn">{tr("Indisponível enquanto você escolhe — termine a decisão primeiro")}</div>}

      <fieldset className="manual" disabled={locked}>
        {view.play === 'table' && (
          <Section title={tr("Macros")} wide>
            <div className="manual__row manual__macros">
              {macros.map((m) => (
                <span key={m.id} className="manual__macro">
                  <button onClick={() => runMacro(m)} title={m.steps.map(stepText).join(' · ')}>
                    {m.label}{m.chord && <>{' '}<kbd>{formatChord(m.chord)}</kbd></>}
                  </button>
                  <button className="manual__macro-edit" aria-label={tr("Editar {0}", [m.label])} title={tr("Editar")} onClick={() => setEditing(m)}>
                    <Icon icon={Pencil} size={13} />
                  </button>
                </span>
              ))}
              <button onClick={() => setEditing({ id: newMacroId(), label: '', steps: [] })} title={tr("vários gestos numa tecla ou num clique, desfeitos de uma vez")}>
                {tr("Nova macro…")}
              </button>
            </div>
          </Section>
        )}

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
            <button data-tutorial="token-new" onClick={onNewToken} title={tr("sugestões do seu deck, recentes e ficha livre")}>
              {tr("Nova ficha…")} <kbd>N</kbd>
            </button>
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
            <span className="manual__dn">
              <span>d</span>
              <EditableNumber value={sides} min={2} label={tr("lados do dado")} onCommit={(n) => setSides(Math.min(1000, Math.max(2, n)))} />
              <button onClick={() => once({ type: 'manual.roll', seat: you, sides })} title={tr("dado de 2 a 1000 lados")}>{tr("Rolar")}</button>
            </span>
          </div>
        </Section>

        <Section title={tr("Emblema")}>
          {deckEmblems.length > 0 && <div className="tokens__chips" aria-label={tr("Emblemas do seu deck")}>
            {deckEmblems.map((e, index) => <EmblemChip key={e.artId ?? `${e.name}-${index}`} spec={e} onPick={() => once({ type: 'manual.createEmblem', seat: you, ...e })} />)}
          </div>}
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
            <Stepper label={tr("de vida")} value={amount} min={1} max={Number.MAX_SAFE_INTEGER} onChange={setLife} />
            <button onClick={() => drain(amount)} title={tr("cada oponente perde, você ganha o total")}>{tr("Drenar")}{' '}{amount}
            </button>
          </div>
          <div className="manual__players">
            {alive.map((p) => (
              <span key={p.seat} className="manual__group" data-hue={p.seat}>
                <b>{p.name}</b>
                <PanelLife table={table} seat={p.seat} name={p.name} life={p.life} />
                <button onClick={() => table.adjustLife(p.seat, -amount)} data-tutorial={`life-loss-${p.seat}`}>−{amount}</button>
                <button onClick={() => table.adjustLife(p.seat, amount)}>+{amount}</button>
              </span>
            ))}
          </div>
        </Section>

        <Section title={tr("Marcadores")} wide>
          {/* one column per counter, one row per player: every −/value/+ lines up under its icon */}
          <div className="manual__markers-scroll">
            <div className="manual__markers" style={{ gridTemplateColumns: `minmax(64px, 1fr) repeat(${counterNames.length + 2}, auto)` }}>
              <span />
              {counterNames.map((c) => (
                <span key={c} className={`manual__marker-head manual__marker-head--${c}`} title={COUNTER_LABEL[c] ?? c}>
                  <Icon icon={PLAYER_COUNTER_ICON[c] ?? Sparkles} size={13} /><span className="manual__marker-name">{COUNTER_LABEL[c] ?? c}</span>
                </span>
              ))}
              <span className="manual__marker-head" title={tr("monarca")}><Icon icon={Crown} size={13} /></span>
              <span className="manual__marker-head" title={tr("iniciativa")}><Icon icon={Castle} size={13} /></span>
              {alive.map((p) => (
                <div key={p.seat} className="manual__marker-row" data-hue={p.seat}>
                  <b className="manual__marker-who" title={p.name}>{p.name}</b>
                  {counterNames.map((c) => {
                    const n = p.counters[c] ?? 0;
                    const label = tr("{0} de {1}", [COUNTER_LABEL[c] ?? c, p.name]);
                    return (
                      <span key={c} className={`manual__counter${n ? '' : ' is-zero'}`}>
                        <button aria-label={tr("menos {0}", [label])} onClick={() => bumpCounter(p.seat, c, -1)} disabled={!n}>−</button>
                        <EditableNumber className="editable-number manual__count" value={n} min={0} label={label}
                          onCommit={(count) => act({ type: 'manual.setPlayerCounter', seat: you, player: p.seat, counter: c, count })} />
                        <button aria-label={tr("mais {0}", [label])} onClick={() => bumpCounter(p.seat, c, 1)}>+</button>
                      </span>
                    );
                  })}
                  <button
                    className={`manual__designation${view.designations.monarch === p.seat ? ' is-on' : ''}`}
                    title={tr("monarca")}
                    aria-label={tr("{0} de {1}", [tr("monarca"), p.name])}
                    aria-pressed={view.designations.monarch === p.seat}
                    onClick={() => setDesignation('monarch', p.seat)}
                  ><Icon icon={Crown} size={13} /></button>
                  <button
                    className={`manual__designation${view.designations.initiative === p.seat ? ' is-on' : ''}`}
                    title={tr("iniciativa")}
                    aria-label={tr("{0} de {1}", [tr("iniciativa"), p.name])}
                    aria-pressed={view.designations.initiative === p.seat}
                    onClick={() => setDesignation('initiative', p.seat)}
                  ><Icon icon={Castle} size={13} /></button>
                </div>
              ))}
            </div>
          </div>
          <form
            className="manual__row manual__emblem manual__new-marker"
            onSubmit={(e) => {
              e.preventDefault();
              if (!markerName) return;
              bumpCounter(marker.player, markerName, 1);
              setMarker({ ...marker, name: '' });
            }}
          >
            <input placeholder={tr("outro marcador (nome)")} aria-label={tr("nome do marcador")} maxLength={40}
              value={marker.name} onChange={(e) => setMarker({ ...marker, name: e.target.value })} />
            <select aria-label={tr("jogador do marcador")} value={marker.player} onChange={(e) => setMarker({ ...marker, player: Number(e.target.value) as Seat })}>
              {alive.map((p) => <option key={p.seat} value={p.seat}>{p.name}</option>)}
            </select>
            <button type="submit" disabled={!markerName} title={tr("cria o marcador com 1; depois ele ganha a própria coluna")}>{tr("Criar")}</button>
          </form>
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
/** The score with this seat's pending presses, the same one the player bar shows. */
function PanelLife({ table, seat, name, life }: { table: Table; seat: Seat; name: string; life: number }) {
  const preview = useLifePreview(table.lifePreviewStore, seat);
  return <EditableNumber value={preview ?? life} label={tr("vida de {0}", [name])} onCommit={(n) => table.setLife(seat, n)} />;
}

function Stepper({ label, value, min, max, onChange }: { label: string; value: number; min: number; max: number; onChange: (n: number) => void }) {
  return (
    <span className="manual__stepper">
      <button type="button" aria-label={tr("menos {0}", [label])} disabled={value <= min} onClick={() => onChange(Math.max(min, value - 1))}>
        −
      </button>
      <EditableNumber value={value} min={min} label={label} onCommit={(n) => onChange(Math.min(max, n))} />
      <button type="button" aria-label={tr("mais {0}", [label])} disabled={value >= max} onClick={() => onChange(Math.min(max, value + 1))}>
        +
      </button>
      <span>{label}</span>
    </span>
  );
}
