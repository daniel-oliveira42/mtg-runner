/**
 * Prompts are built ONLY from the options the engine enumerated (ADR-003): this
 * file never decides what is legal, it just renders `pending` and sends back a
 * Choice. It also publishes an `Interaction` so the board can highlight the same
 * options and accept clicks on the cards themselves.
 */
import { useEffect, useState, type ReactNode } from 'react';
import {
  INSECT_TOKEN,
  TREASURE_TOKEN,
  ZOMBIE_DRUID_TOKEN,
  isFullDecision,
  parseManaCost,
  paysCost,
  sameTarget,
  type Action,
  type Choice,
  type DecisionRequest,
  type ObjectId,
  type ObjectView,
  type PlayerView,
  type Seat,
  type Target,
} from '@mtg-runner/engine';
import type { Table } from '../game/useTable';
import { attackPairs, possibleDefenders, toggleAttacker } from './attackAssign';
import { NO_INTERACTION, type Interaction } from './interaction';
import { manaSourceSymbols, manaSymbols, pipClass, pipGlyph, STEP_LABEL } from './format';
import { ArrangeTopOverlay, LibrarySearchOverlay } from './LibraryOverlays';
import { AssistButtons } from './CardActions';

const objectIdOf = (t: Target): ObjectId | null => (t.kind === 'object' ? t.objectId : null);

export function usePrompt(table: Table): { node: ReactNode; interaction: Interaction; yourMove: boolean } {
  const { snapshot, act, youSeat } = table;
  const pending = snapshot.pending;
  const view = snapshot.view;

  const [lastId, setLastId] = useState<number | null>(null);
  const [targets, setTargets] = useState<(Target | null)[]>([]);
  /** attacker → defending seat: with more than one opponent the pair is the choice (ADR-023) */
  const [attackers, setAttackers] = useState<Map<ObjectId, Seat>>(new Map());
  const [attackFocus, setAttackFocus] = useState<Seat | null>(null);
  /** attacker → the planeswalker it attacks, and the planeswalker new attackers go at (ADR-033) */
  const [attackWalkers, setAttackWalkers] = useState<Map<ObjectId, ObjectId>>(new Map());
  const [walkerFocus, setWalkerFocus] = useState<ObjectId | null>(null);
  const [blocks, setBlocks] = useState<Map<ObjectId, ObjectId>>(new Map());
  const [armedBlocker, setArmedBlocker] = useState<ObjectId | null>(null);
  const [bottomPicks, setBottomPicks] = useState<Set<ObjectId>>(new Set());
  /** trigger order picked so far, in click order (item ids, not objectIds) */
  const [orderPicks, setOrderPicks] = useState<number[]>([]);
  const [discardPicks, setDiscardPicks] = useState<Set<ObjectId>>(new Set());
  /** mana sources reserved at the priority prompt, in click order (ADR-015) */
  const [reserved, setReserved] = useState<ObjectId[]>([]);
  const [paymentPicks, setPaymentPicks] = useState<Set<ObjectId>>(new Set());

  // React's "reset state when the input changes" pattern: a new decision id is a
  // new question, so nothing from the previous answer may survive.
  if (pending && pending.id !== lastId) {
    setLastId(pending.id);
    setTargets([]);
    setAttackers(new Map());
    setAttackWalkers(new Map());
    setWalkerFocus(null);
    setAttackFocus(null);
    setBlocks(new Map());
    setArmedBlocker(null);
    setBottomPicks(new Set());
    setOrderPicks([]);
    setDiscardPicks(new Set());
    // a fresh priority prompt clears the reservation too — it belonged to the
    // cast/activation that just finished (or was cancelled back to priority)
    if (pending.kind === 'priority') setReserved([]);
    setPaymentPicks(isFullDecision(pending) && pending.kind === 'payment' ? new Set(pending.suggested) : new Set());
  }

  const decide = (choice: Choice) => {
    if (!pending) return;
    act({ type: 'decide', seat: youSeat, decisionId: pending.id, choice });
  };

  useEffect(() => {
    if (!pending || !isFullDecision(pending) || pending.seat !== youSeat || pending.kind !== 'priority') return;
    const onKey = (e: KeyboardEvent) => {
      if (e.code !== 'Space') return;
      if (e.repeat) return;
      const el = e.target;
      if (el instanceof HTMLElement && (el.tagName === 'INPUT' || el.tagName === 'TEXTAREA' || el.tagName === 'SELECT')) return;
      e.preventDefault();
      decide({ kind: 'pass' });
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [pending, youSeat, decide]);

  if (!view) return { node: null, interaction: NO_INTERACTION, yourMove: false };

  if (!pending) {
    return {
      node: <span className="prompt__idle">{snapshot.queued > 0 ? 'animando…' : 'aguarde…'}</span>,
      interaction: NO_INTERACTION,
      yourMove: false,
    };
  }

  if (!isFullDecision(pending) || pending.seat !== youSeat) {
    const who = view.players[pending.seat]?.name ?? `assento ${pending.seat}`;
    if (pending.kind === 'loopBreak') {
      return {
        node: (
          <div className="loop-modal" role="dialog" aria-modal="true">
            <div className="loop-modal__card">
              <h2 className="loop-modal__title">Loop atingiu o limite</h2>
              <p className="loop-modal__copy">aguardando {who} declarar o resultado</p>
            </div>
          </div>
        ),
        interaction: NO_INTERACTION,
        yourMove: false,
      };
    }
    return {
      node: <span className="prompt__idle">aguardando {who} — {pending.kind}</span>,
      interaction: NO_INTERACTION,
      yourMove: false,
    };
  }

  switch (pending.kind) {
    case 'priority':
      return {
        ...priorityPrompt(pending, view, decide, reserved, setReserved, youSeat, table.setPassTurn),
        yourMove: true,
      };
    case 'targets':
      return { ...targetsPrompt(pending, view, decide, targets, setTargets), yourMove: true };
    case 'chooseX':
      return { ...chooseXPrompt(pending, decide), yourMove: true };
    case 'payment':
      return { ...paymentPrompt(pending, view, decide, paymentPicks, setPaymentPicks), yourMove: true };
    case 'attackers':
      return {
        ...attackersPrompt(pending, view, decide, attackers, setAttackers, attackFocus, setAttackFocus, {
          walkers: attackWalkers,
          setWalkers: setAttackWalkers,
          focus: walkerFocus,
          setFocus: setWalkerFocus,
        }),
        yourMove: true,
      };
    case 'blockers':
      return { ...blockersPrompt(pending, view, decide, blocks, setBlocks, armedBlocker, setArmedBlocker), yourMove: true };
    case 'mulligan':
      return { ...mulliganPrompt(pending, decide), yourMove: true };
    case 'bottom':
      return { ...bottomPrompt(pending, view, decide, bottomPicks, setBottomPicks, youSeat), yourMove: true };
    case 'order':
      return { ...orderPrompt(pending, decide, orderPicks, setOrderPicks), yourMove: true };
    case 'discard':
      return { ...discardPrompt(pending, view, decide, discardPicks, setDiscardPicks, youSeat), yourMove: true };
    case 'enterUntapped':
      return { ...enterUntappedPrompt(pending, view, decide, youSeat), yourMove: true };
    case 'chooseObjects':
      return { ...chooseObjectsPrompt(pending, view, decide, discardPicks, setDiscardPicks), yourMove: true };
    case 'optional':
      return {
        node: (
          <div className="prompt">
            <span className="prompt__label">{pending.prompt}</span>
            <div className="prompt__actions">
              <button className="btn--primary" onClick={() => decide({ kind: 'optional', accept: true })}>
                Sim{pending.cost ? <> — pagar <Cost cost={pending.cost} /></> : ''}
              </button>
              <button onClick={() => decide({ kind: 'optional', accept: false })}>Não</button>
            </div>
          </div>
        ),
        interaction: NO_INTERACTION,
        yourMove: true,
      };
    case 'librarySearch':
      return {
        node: (
          <>
            <span className="prompt__label">procurando na biblioteca…</span>
            <LibrarySearchOverlay p={pending} view={view} decide={decide} />
          </>
        ),
        interaction: NO_INTERACTION,
        yourMove: true,
      };
    case 'arrangeTop':
      return {
        node: (
          <>
            <span className="prompt__label">olhando o topo da biblioteca…</span>
            <ArrangeTopOverlay p={pending} view={view} decide={decide} />
          </>
        ),
        interaction: NO_INTERACTION,
        yourMove: true,
      };
    case 'resolveUnscripted':
      return { ...resolveUnscriptedPrompt(pending, view, decide, act, youSeat, table), yourMove: true };
    case 'loopBreak':
      return { node: loopBreakPrompt(pending, view, decide), interaction: NO_INTERACTION, yourMove: true };
  }
}

function loopBreakPrompt(
  p: Extract<DecisionRequest, { kind: 'loopBreak' }>,
  view: PlayerView,
  decide: (c: Choice) => void,
): ReactNode {
  return (
    <div className="loop-modal" role="dialog" aria-modal="true">
      <div className="loop-modal__card">
        <h2 className="loop-modal__title">Loop atingiu o limite</h2>
        <p className="loop-modal__copy">A partida não pode continuar crescendo. Empate, ou indique quem venceu.</p>
        <div className="loop-modal__actions">
          <button className="btn--primary" onClick={() => decide({ kind: 'loopBreak', result: { kind: 'draw' } })}>
            Empate
          </button>
          {p.alive.map((seat) => (
            <button key={seat} onClick={() => decide({ kind: 'loopBreak', result: { kind: 'winner', seat } })}>
              {view.players[seat]?.name ?? `assento ${seat}`} venceu
            </button>
          ))}
        </div>
      </div>
    </div>
  );
}

// ---------------------------------------------------------------- priority

function Pips({ symbols }: { symbols: string[] }) {
  if (!symbols.length) return null;
  return (
    <span className="card__cost">
      {symbols.map((s, i) => (
        <i key={i} className={pipClass(s)}>
          {pipGlyph(s)}
        </i>
      ))}
    </span>
  );
}

function Cost({ cost }: { cost: string | undefined }) {
  return <Pips symbols={manaSymbols(cost)} />;
}

function priorityPrompt(
  p: Extract<DecisionRequest, { kind: 'priority' }>,
  view: PlayerView,
  decide: (c: Choice) => void,
  reserved: ObjectId[],
  setReserved: (ids: ObjectId[]) => void,
  youSeat: Seat,
  setPassTurn: (v: boolean) => void,
): { node: ReactNode; interaction: Interaction } {
  const playable = p.options.filter((o) => o.kind !== 'pass');

  const costOf = (objectId: ObjectId) => {
    const card = view.zones[youSeat]?.hand.find((c) => !('hidden' in c) && c.objectId === objectId);
    if (!card || 'hidden' in card) return undefined;
    return view.defs[card.oracleId]?.faces[0]?.manaCost;
  };

  // Only playLand/cast are click-the-card actions: a permanent can carry more
  // than one activated ability, so those are only offered as their own buttons
  // below — a card that's merely highlighted but does nothing on click would
  // be worse than one that isn't highlighted at all.
  const clickable = playable.filter((o): o is Exclude<typeof o, { kind: 'activate' }> => o.kind !== 'activate');

  // Untapped mana sources (lands and dorks alike, ADR-015) are clickable too —
  // not a decision of their own, just a reservation for whatever gets cast or
  // activated next. The engine still decides whether the reservation is legal;
  // this is only ever a hint (`pay.prefer`).
  const sources = view.players[youSeat]?.manaSources ?? [];
  const reservable = new Set(sources.map((s) => s.objectId));
  const toggleReserve = (objectId: ObjectId) =>
    setReserved(reserved.includes(objectId) ? reserved.filter((id) => id !== objectId) : [...reserved, objectId]);
  const pay = { prefer: reserved, confirmCreatures: true };

  // Priority is asked at every step, but the client only surfaces it on the
  // stack, your main, a phase stop, or full control (autoPass.ts). Naming the
  // top of the stack is what turns "sua vez" into "responder?".
  const top = view.stack.at(-1);
  const label = top
    ? `Responder — ${top.name} de ${view.players[top.controller]?.name ?? `assento ${top.controller}`}`
    : `${STEP_LABEL[p.step]} — sua vez`;

  return {
    interaction: {
      choosable: new Set(clickable.map((o) => o.objectId)),
      selected: new Set(reserved),
      reservable,
      dim: true,
      onCard: (objectId) => {
        // a modal double-faced card offers both: clicking it casts, its land face has its own button
        const o = clickable.find((x) => x.objectId === objectId && x.kind === 'cast') ?? clickable.find((x) => x.objectId === objectId);
        if (o) {
          decide(o.kind === 'playLand' ? { kind: 'playLand', objectId, ...(o.faceIndex ? { faceIndex: o.faceIndex } : {}) } : { kind: 'cast', objectId, pay });
          return;
        }
        if (reservable.has(objectId)) toggleReserve(objectId);
      },
    },
    node: (
      <div className="prompt">
        <span className="prompt__label">{label}</span>
        {sources.length > 0 && (
          <div className="prompt__reserve">
            {reserved.length > 0 ? (
              <>
                <span>
                  reservado:{' '}
                  {reserved.map((id) => {
                    const src = sources.find((s) => s.objectId === id);
                    return <Pips key={id} symbols={src ? manaSourceSymbols(src) : []} />;
                  })}
                </span>
                <em className="prompt__hint">clique de novo para soltar</em>
                <button onClick={() => setReserved([])}>limpar</button>
              </>
            ) : (
              <em className="prompt__hint">clique num terreno ou numa criatura de mana para reservá-lo</em>
            )}
          </div>
        )}
        <div className="prompt__actions">
          {playable.map((o) =>
            o.kind === 'playLand' ? (
              <button
                key={`l${o.objectId}-${o.faceIndex ?? 0}`}
                onClick={() => decide({ kind: 'playLand', objectId: o.objectId, ...(o.faceIndex ? { faceIndex: o.faceIndex } : {}) })}
              >
                Jogar {o.name}
              </button>
            ) : o.kind === 'cast' ? (
              <button key={`c${o.objectId}`} onClick={() => decide({ kind: 'cast', objectId: o.objectId, pay })}>
                Conjurar {o.name} <Cost cost={costOf(o.objectId)} />
                {o.needsTargets && <em className="prompt__hint"> (alvo)</em>}
                {!o.scripted && <em className="prompt__hint"> (papelão)</em>}
              </button>
            ) : (
              <button
                key={`a${o.objectId}-${o.abilityIndex}`}
                onClick={() => decide({ kind: 'activate', objectId: o.objectId, abilityIndex: o.abilityIndex, pay })}
              >
                Ativar {o.name}{' '}
                {o.loyalty !== undefined && (
                  <b className={`prompt__loyalty ${o.loyalty > 0 ? 'is-up' : o.loyalty < 0 ? 'is-down' : ''}`}>
                    {o.loyalty > 0 ? `+${o.loyalty}` : o.loyalty === 0 ? '0' : `−${-o.loyalty}`}
                  </b>
                )}
                <Cost cost={o.manaCost} />
                {o.needsTargets && <em className="prompt__hint"> (alvo)</em>}
              </button>
            ),
          )}
          <button className="btn--primary" onClick={() => decide({ kind: 'pass' })}>
            Passar
          </button>
          <button
            title="ceder até a sua próxima fase principal (F6 do Arena) — ainda para se algo for à pilha"
            onClick={() => {
              setPassTurn(true);
              decide({ kind: 'pass' });
            }}
          >
            Passar o turno
          </button>
        </div>
      </div>
    ),
  };
}

// ---------------------------------------------------------------- targets

function targetsPrompt(
  p: Extract<DecisionRequest, { kind: 'targets' }>,
  view: PlayerView,
  decide: (c: Choice) => void,
  chosen: (Target | null)[],
  setChosen: (t: (Target | null)[]) => void,
): { node: ReactNode; interaction: Interaction } {
  const unfilled = p.legal.findIndex((_, i) => !chosen[i]);
  const current = unfilled === -1 ? p.legal.length - 1 : unfilled;
  const complete = p.legal.every((_, i) => !!chosen[i]);
  const legalNow = p.legal[current] ?? [];

  const label = (t: Target) =>
    t.kind === 'player'
      ? (view.players[t.seat]?.name ?? `assento ${t.seat}`)
      : (view.battlefield.find((o) => o.objectId === t.objectId)?.name ?? `#${t.objectId}`);

  const pick = (i: number, t: Target) => {
    const next = [...chosen];
    next[i] = t;
    setChosen(next);
  };

  const choosable = new Set<ObjectId>();
  for (const t of legalNow) {
    const id = objectIdOf(t);
    if (id !== null) choosable.add(id);
  }
  const selected = new Set<ObjectId>();
  for (const t of chosen) {
    const id = t ? objectIdOf(t) : null;
    if (id !== null) selected.add(id);
  }

  return {
    interaction: {
      choosable,
      selected,
      dim: true,
      onCard: (objectId) => {
        const t = legalNow.find((x) => x.kind === 'object' && x.objectId === objectId);
        if (t) pick(current, t);
      },
    },
    node: (
      <div className="prompt">
        <span className="prompt__label">
          {p.context.name}: escolha {p.legal.length === 1 ? 'o alvo' : `${p.legal.length} alvos`}
        </span>
        <div className="prompt__slots">
          {p.legal.map((legal, i) => (
            <div key={i} className={`prompt__slot ${i === current ? 'is-current' : ''}`}>
              {p.legal.length > 1 && <span className="prompt__slotnum">{i + 1}.</span>}
              {legal.map((t, j) => (
                <button
                  key={j}
                  className={chosen[i] && sameTarget(chosen[i]!, t) ? 'btn--picked' : ''}
                  onClick={() => pick(i, t)}
                >
                  {label(t)}
                </button>
              ))}
            </div>
          ))}
        </div>
        <div className="prompt__actions">
          <button
            className="btn--primary"
            disabled={!complete}
            onClick={() => decide({ kind: 'targets', targets: chosen.filter((t): t is Target => !!t) })}
          >
            Confirmar
          </button>
          {p.context.kind !== 'trigger' && <button onClick={() => decide({ kind: 'cancel' })}>Cancelar</button>}
        </div>
      </div>
    ),
  };
}

// ---------------------------------------------------------------- chooseX

/**
 * CR 601.2b/602.2b: X is announced before targets and before the cost is
 * paid. `p.options` is every value the engine already confirmed payable
 * (ADR-025) — this renders one button per value and never a free-form number
 * input (ADR-003): even validated against the engine, a number field would be
 * the UI asserting a legality it never computed.
 */
function chooseXPrompt(
  p: Extract<DecisionRequest, { kind: 'chooseX' }>,
  decide: (c: Choice) => void,
): { node: ReactNode; interaction: Interaction } {
  return {
    interaction: NO_INTERACTION,
    node: (
      <div className="prompt">
        <span className="prompt__label">
          {p.context.name}: escolha X — <Cost cost={p.cost} />
        </span>
        <div className="prompt__actions">
          {p.options.map((x) => (
            <button key={x} onClick={() => decide({ kind: 'chooseX', x })}>
              X = {x}
            </button>
          ))}
          <button onClick={() => decide({ kind: 'cancel' })}>Cancelar</button>
        </div>
      </div>
    ),
  };
}

// ---------------------------------------------------------------- payment

/**
 * The plan (`p.suggested`) would tap a mana source you didn't reserve — asked
 * only because the priority prompt always sends `confirmCreatures: true`
 * (ADR-015). `paysCost` is the SAME check the engine runs, so "Confirmar" only
 * lights up on a set that is actually legal — no rule is restated here.
 */
function paymentPrompt(
  p: Extract<DecisionRequest, { kind: 'payment' }>,
  view: PlayerView,
  decide: (c: Choice) => void,
  picked: Set<ObjectId>,
  setPicked: (s: Set<ObjectId>) => void,
): { node: ReactNode; interaction: Interaction } {
  const toggle = (objectId: ObjectId) => {
    if (!p.sources.some((s) => s.objectId === objectId)) return;
    const next = new Set(picked);
    if (!next.delete(objectId)) next.add(objectId);
    setPicked(next);
  };
  const nameOf = (objectId: ObjectId) => view.battlefield.find((o) => o.objectId === objectId)?.name ?? `#${objectId}`;
  const chosen = p.sources.filter((s) => picked.has(s.objectId));
  const complete = paysCost(parseManaCost(p.cost), chosen);

  return {
    interaction: {
      choosable: new Set(p.sources.map((s) => s.objectId)),
      selected: picked,
      dim: true,
      onCard: toggle,
    },
    node: (
      <div className="prompt">
        <span className="prompt__label">
          {p.context.name}: pagar <Cost cost={p.cost} /> — o automático usaria {p.suggested.map(nameOf).join(', ')}
        </span>
        <div className="prompt__slots">
          {p.sources.map((s) => (
            <button
              key={s.objectId}
              className={picked.has(s.objectId) ? 'btn--picked' : ''}
              onClick={() => toggle(s.objectId)}
            >
              {nameOf(s.objectId)} <Pips symbols={manaSourceSymbols(s)} />
              {s.creature && <em className="prompt__hint"> (criatura)</em>}
            </button>
          ))}
        </div>
        <div className="prompt__actions">
          <button className="btn--primary" disabled={!complete} onClick={() => decide({ kind: 'payment', sources: [...picked] })}>
            Confirmar
          </button>
          <button onClick={() => decide({ kind: 'cancel' })}>Cancelar</button>
        </div>
      </div>
    ),
  };
}

// ---------------------------------------------------------------- attackers

/**
 * Each attacker attacks a player of its own (CR 508.1a), so the pick is a PAIR,
 * not a set of creatures: `picked` maps attacker → defending seat (ADR-023).
 *
 * The defender is chosen first and stays chosen — click an opponent's bar (or a
 * button here), then click creatures to send them at that player. With a single
 * possible defender the choice is made for you and the row disappears, which is
 * what a two-seat table always looked like.
 */
function attackersPrompt(
  p: Extract<DecisionRequest, { kind: 'attackers' }>,
  view: PlayerView,
  decide: (c: Choice) => void,
  picked: Map<ObjectId, Seat>,
  setPicked: (s: Map<ObjectId, Seat>) => void,
  focus: Seat | null,
  setFocus: (s: Seat | null) => void,
  pw: { walkers: Map<ObjectId, ObjectId>; setWalkers: (m: Map<ObjectId, ObjectId>) => void; focus: ObjectId | null; setFocus: (id: ObjectId | null) => void },
): { node: ReactNode; interaction: Interaction } {
  const defenders = possibleDefenders(p.candidates);
  const target = focus ?? defenders[0] ?? null;
  const walkers = p.planeswalkers ?? [];
  const walkerIds = new Set(walkers.map((w) => w.objectId));
  const focusedWalker = walkers.find((w) => w.objectId === pw.focus) ?? null;

  const toggle = (objectId: ObjectId) => {
    if (walkerIds.has(objectId)) {
      // clicking an opposing planeswalker aims the next attackers at it
      pw.setFocus(pw.focus === objectId ? null : objectId);
      return;
    }
    const aim = focusedWalker ? focusedWalker.controller : target;
    const next = toggleAttacker(picked, p.candidates, objectId, aim);
    const nextWalkers = new Map(pw.walkers);
    if (next.has(objectId) && focusedWalker && next.get(objectId) === focusedWalker.controller) nextWalkers.set(objectId, focusedWalker.objectId);
    else nextWalkers.delete(objectId);
    pw.setWalkers(nextWalkers);
    setPicked(next);
  };
  const nameOf = (objectId: ObjectId) => p.candidates.find((c) => c.objectId === objectId)?.name ?? `#${objectId}`;
  const whoIs = (seat: Seat) => view.players[seat]?.name ?? `assento ${seat}`;
  const walkerName = (id: ObjectId) => walkers.find((w) => w.objectId === id)?.name ?? `#${id}`;
  const send = () =>
    decide({
      kind: 'attackers',
      attackers: attackPairs(picked).map((a) => (pw.walkers.has(a.objectId) ? { ...a, planeswalker: pw.walkers.get(a.objectId)! } : a)),
    });

  return {
    interaction: {
      choosable: new Set([...p.candidates.map((c) => c.objectId), ...walkerIds]),
      selected: new Set([...picked.keys(), ...(pw.focus !== null ? [pw.focus] : [])]),
      dim: true,
      onCard: toggle,
      ...(defenders.length > 1
        ? { players: { choosable: new Set(defenders), focused: target, onPlayer: setFocus } }
        : {}),
    },
    node: (
      <div className="prompt">
        <span className="prompt__label">
          {focusedWalker
            ? `Declare atacantes — atacando o planeswalker ${focusedWalker.name}`
            : defenders.length > 1 && target !== null
              ? `Declare atacantes — atacando ${whoIs(target)}`
              : 'Declare atacantes'}
        </span>
        {walkers.length > 0 && (
          <div className="prompt__defenders">
            {walkers.map((w) => (
              <button
                key={w.objectId}
                className={pw.focus === w.objectId ? 'btn--picked' : ''}
                title="atacar este planeswalker"
                onClick={() => pw.setFocus(pw.focus === w.objectId ? null : w.objectId)}
              >
                ⛨ {w.name} · {view.battlefield.find((o) => o.objectId === w.objectId)?.counters.loyalty ?? '?'}
              </button>
            ))}
          </div>
        )}
        {defenders.length > 1 && (
          <div className="prompt__defenders">
            {defenders.map((seat) => (
              <button
                key={seat}
                className={seat === target ? 'btn--picked' : ''}
                title="atacar este jogador"
                onClick={() => setFocus(seat)}
              >
                {whoIs(seat)} · {view.players[seat]?.life ?? '?'}
              </button>
            ))}
          </div>
        )}
        {picked.size > 0 && (defenders.length > 1 || walkers.length > 0) && (
          <div className="prompt__pairs">
            {[...picked.entries()].map(([objectId, defender]) => (
              <button key={objectId} className="prompt__pair" title="remover este atacante" onClick={() => toggle(objectId)}>
                {nameOf(objectId)} → {pw.walkers.has(objectId) ? `⛨ ${walkerName(pw.walkers.get(objectId)!)}` : whoIs(defender)}
              </button>
            ))}
          </div>
        )}
        <div className="prompt__actions">
          {p.candidates.map((c) => (
            <button
              key={c.objectId}
              className={picked.has(c.objectId) ? 'btn--picked' : ''}
              onClick={() => toggle(c.objectId)}
            >
              {c.name}
            </button>
          ))}
          <button className="btn--primary" onClick={send}>
            {picked.size ? `Atacar com ${picked.size}` : 'Não atacar'}
          </button>
        </div>
      </div>
    ),
  };
}

// ---------------------------------------------------------------- blockers

function blockersPrompt(
  p: Extract<DecisionRequest, { kind: 'blockers' }>,
  view: PlayerView,
  decide: (c: Choice) => void,
  blocks: Map<ObjectId, ObjectId>,
  setBlocks: (s: Map<ObjectId, ObjectId>) => void,
  armed: ObjectId | null,
  setArmed: (id: ObjectId | null) => void,
): { node: ReactNode; interaction: Interaction } {
  // One blocker blocks at most one attacker (turn.ts refuses a repeat), but
  // several blockers may gang up on the same attacker — the engine assigns damage
  // in declaration order, so the UI must not forbid what the engine accepts.
  const assign = (blocker: ObjectId, attacker: ObjectId | null) => {
    const next = new Map(blocks);
    if (attacker === null) next.delete(blocker);
    else next.set(blocker, attacker);
    setBlocks(next);
    setArmed(null);
  };
  const nameOf = (objectId: ObjectId) => view.battlefield.find((o) => o.objectId === objectId)?.name ?? `#${objectId}`;
  const canBlock = new Map(p.candidates.map((c) => [c.objectId, c.canBlock]));

  return {
    interaction: {
      choosable: new Set(p.candidates.map((c) => c.objectId)),
      selected: new Set(blocks.keys()),
      spotlight: new Set(p.attackers.map((a) => a.objectId)),
      dim: true,
      onCard: undefined,
      block: {
        assignments: blocks,
        canBlock,
        attackers: new Set(p.attackers.map((a) => a.objectId)),
        armed,
        onArm: setArmed,
        onAssign: assign,
      },
    },
    node: (
      <div className="prompt">
        <span className="prompt__label">
          {p.candidates.length === 0
            ? 'Nenhum bloqueador possível'
            : armed
              ? `Bloquear com ${nameOf(armed)} — clique ou solte no atacante`
              : 'Bloqueie — arraste uma criatura até um atacante'}
        </span>
        {p.attackers.length > 0 && (
          <em className="prompt__hint">chegando: {p.attackers.map((a) => a.name).join(', ')}</em>
        )}
        {blocks.size > 0 && (
          <div className="prompt__pairs">
            {[...blocks.entries()].map(([blocker, attacker]) => (
              <button
                key={blocker}
                className="prompt__pair"
                title="remover este bloqueio"
                onClick={() => assign(blocker, null)}
              >
                {nameOf(blocker)} → {nameOf(attacker)}
              </button>
            ))}
          </div>
        )}
        <div className="prompt__actions">
          {blocks.size > 0 && (
            <button
              onClick={() => {
                setBlocks(new Map());
                setArmed(null);
              }}
            >
              Limpar
            </button>
          )}
          <button
            className="btn--primary"
            onClick={() =>
              decide({
                kind: 'blockers',
                blockers: [...blocks.entries()].map(([blocker, attacker]) => ({ blocker, attacker })),
              })
            }
          >
            {blocks.size ? `Confirmar ${blocks.size} bloqueio${blocks.size > 1 ? 's' : ''}` : 'Não bloquear'}
          </button>
        </div>
      </div>
    ),
  };
}

// ---------------------------------------------------------------- mulligan

function mulliganPrompt(
  p: Extract<DecisionRequest, { kind: 'mulligan' }>,
  decide: (c: Choice) => void,
): { node: ReactNode; interaction: Interaction } {
  return {
    interaction: NO_INTERACTION,
    node: (
      <div className="prompt">
        <span className="prompt__label">
          {p.mulligans === 0 ? 'Sua mão de abertura' : `Mão nova (mulligan ${p.mulligans}x)`} — ficar ou dar mulligan?
        </span>
        <div className="prompt__actions">
          <button className="btn--primary" onClick={() => decide({ kind: 'mulligan', keep: true })}>
            Ficar com a mão
          </button>
          <button onClick={() => decide({ kind: 'mulligan', keep: false })}>Mulligan (embaralhar e comprar 7)</button>
        </div>
      </div>
    ),
  };
}

// ---------------------------------------------------------------- bottom

function bottomPrompt(
  p: Extract<DecisionRequest, { kind: 'bottom' }>,
  view: PlayerView,
  decide: (c: Choice) => void,
  picked: Set<ObjectId>,
  setPicked: (s: Set<ObjectId>) => void,
  youSeat: Seat,
): { node: ReactNode; interaction: Interaction } {
  const toggle = (objectId: ObjectId) => {
    if (!p.candidates.includes(objectId)) return;
    const next = new Set(picked);
    if (!next.delete(objectId)) {
      if (next.size >= p.count) return; // already picked enough — clicking a new card does nothing until one is deselected
      next.add(objectId);
    }
    setPicked(next);
  };

  return {
    interaction: {
      choosable: new Set(p.candidates),
      selected: picked,
      dim: true,
      onCard: toggle,
    },
    node: (
      <div className="prompt">
        <span className="prompt__label">
          Escolha {p.count} carta{p.count > 1 ? 's' : ''} para o fundo da biblioteca ({picked.size}/{p.count})
        </span>
        <div className="prompt__slots">
          {p.candidates.map((id) => {
            const card = view.zones[youSeat]?.hand.find((c) => !('hidden' in c) && c.objectId === id);
            const name = card && !('hidden' in card) ? card.name : `#${id}`;
            return (
              <button key={id} className={picked.has(id) ? 'btn--picked' : ''} onClick={() => toggle(id)}>
                {name}
              </button>
            );
          })}
        </div>
        <div className="prompt__actions">
          <button
            className="btn--primary"
            disabled={picked.size !== p.count}
            onClick={() => decide({ kind: 'bottom', objectIds: [...picked] })}
          >
            Confirmar
          </button>
        </div>
      </div>
    ),
  };
}

// ---------------------------------------------------------------- order

/** Two or more of your own triggers fired at once (CR 603.3b) — click them in the order they should resolve. Mandatory: no cancel. */
function orderPrompt(
  p: Extract<DecisionRequest, { kind: 'order' }>,
  decide: (c: Choice) => void,
  picked: number[],
  setPicked: (ids: number[]) => void,
): { node: ReactNode; interaction: Interaction } {
  const toggle = (id: number) => setPicked(picked.includes(id) ? picked.filter((x) => x !== id) : [...picked, id]);
  const complete = picked.length === p.items.length;

  return {
    interaction: NO_INTERACTION,
    node: (
      <div className="prompt">
        <span className="prompt__label">Duas ou mais das suas habilidades dispararam juntas — clique na ordem em que devem resolver</span>
        <div className="prompt__slots">
          {p.items.map((it) => {
            const pos = picked.indexOf(it.id);
            return (
              <button key={it.id} className={pos !== -1 ? 'btn--picked' : ''} onClick={() => toggle(it.id)}>
                {pos !== -1 && <span className="prompt__slotnum">{pos + 1}.</span>} {it.label}
              </button>
            );
          })}
        </div>
        <div className="prompt__actions">
          <button className="btn--primary" disabled={!complete} onClick={() => decide({ kind: 'order', order: picked })}>
            Confirmar
          </button>
        </div>
      </div>
    ),
  };
}

// ---------------------------------------------------------------- discard

/** Cleanup hand-size limit (CR 514.1): pick exactly `p.count` cards to discard. Mandatory: no cancel. */
function discardPrompt(
  p: Extract<DecisionRequest, { kind: 'discard' }>,
  view: PlayerView,
  decide: (c: Choice) => void,
  picked: Set<ObjectId>,
  setPicked: (s: Set<ObjectId>) => void,
  youSeat: Seat,
): { node: ReactNode; interaction: Interaction } {
  const toggle = (objectId: ObjectId) => {
    if (!p.candidates.includes(objectId)) return;
    const next = new Set(picked);
    if (!next.delete(objectId)) {
      if (next.size >= p.count) return; // already picked enough — clicking a new card does nothing until one is deselected
      next.add(objectId);
    }
    setPicked(next);
  };

  return {
    interaction: {
      choosable: new Set(p.candidates),
      selected: picked,
      dim: true,
      onCard: toggle,
    },
    node: (
      <div className="prompt">
        <span className="prompt__label">
          Mão acima do limite — descarte {p.count} carta{p.count > 1 ? 's' : ''} ({picked.size}/{p.count})
        </span>
        <div className="prompt__slots">
          {p.candidates.map((id) => {
            const card = view.zones[youSeat]?.hand.find((c) => !('hidden' in c) && c.objectId === id);
            const name = card && !('hidden' in card) ? card.name : `#${id}`;
            return (
              <button key={id} className={picked.has(id) ? 'btn--picked' : ''} onClick={() => toggle(id)}>
                {name}
              </button>
            );
          })}
        </div>
        <div className="prompt__actions">
          <button
            className="btn--primary"
            disabled={picked.size !== p.count}
            onClick={() => decide({ kind: 'discard', objectIds: [...picked] })}
          >
            Confirmar
          </button>
        </div>
      </div>
    ),
  };
}

// ---------------------------------------------------------------- choose objects

/** A resolving effect asks for cards to discard or permanents to sacrifice (ADR-030): click them on the table. */
function chooseObjectsPrompt(
  p: Extract<DecisionRequest, { kind: 'chooseObjects' }>,
  view: PlayerView,
  decide: (c: Choice) => void,
  picked: Set<ObjectId>,
  setPicked: (s: Set<ObjectId>) => void,
): { node: ReactNode; interaction: Interaction } {
  const toggle = (objectId: ObjectId) => {
    if (!p.candidates.includes(objectId)) return;
    const next = new Set(picked);
    if (!next.delete(objectId)) {
      if (next.size >= p.max) return;
      next.add(objectId);
    }
    setPicked(next);
  };
  const everywhere = [...view.battlefield, ...view.zones.flatMap((z) => z.hand.filter((c): c is ObjectView => !('hidden' in c)))];
  const nameOf = (id: ObjectId) => everywhere.find((c) => c.objectId === id)?.name ?? `#${id}`;
  const ok = picked.size >= p.min && picked.size <= p.max;
  return {
    interaction: { choosable: new Set(p.candidates), selected: picked, dim: true, onCard: toggle },
    node: (
      <div className="prompt">
        <span className="prompt__label">
          {p.purpose === 'sacrifice' ? 'Sacrifique' : p.purpose === 'tap' ? 'Vire' : p.purpose === 'move' ? 'Escolha' : 'Descarte'} — {p.label} ({picked.size}/{p.max})
        </span>
        <div className="prompt__slots">
          {p.candidates.map((id) => (
            <button key={id} className={picked.has(id) ? 'btn--picked' : ''} onClick={() => toggle(id)}>
              {nameOf(id)}
            </button>
          ))}
        </div>
        <div className="prompt__actions">
          <button className="btn--primary" disabled={!ok} onClick={() => decide({ kind: 'chooseObjects', objectIds: [...picked] })}>
            Confirmar
          </button>
          {p.forCost && <button onClick={() => decide({ kind: 'cancel' })}>Cancelar</button>}
        </div>
      </div>
    ),
  };
}

// ---------------------------------------------------------------- enter untapped

/** Shock land / snarl (ADR-028): it entered tapped; pay life or reveal a card (click it in hand) to untap it. */
function enterUntappedPrompt(
  p: Extract<DecisionRequest, { kind: 'enterUntapped' }>,
  view: PlayerView,
  decide: (c: Choice) => void,
  youSeat: Seat,
): { node: ReactNode; interaction: Interaction } {
  const reveal = p.reveal ?? [];
  const nameOf = (id: ObjectId) => {
    const card = view.zones[youSeat]?.hand.find((c) => !('hidden' in c) && c.objectId === id);
    return card && !('hidden' in card) ? card.name : `#${id}`;
  };
  return {
    interaction: {
      choosable: new Set(reveal),
      selected: new Set(),
      dim: reveal.length > 0,
      onCard: (id) => {
        if (reveal.includes(id)) decide({ kind: 'enterUntapped', with: { reveal: id } });
      },
    },
    node: (
      <div className="prompt">
        <span className="prompt__label">{p.name} entrou virado — quer que ele entre desvirado?</span>
        <div className="prompt__slots">
          {reveal.map((id) => (
            <button key={id} onClick={() => decide({ kind: 'enterUntapped', with: { reveal: id } })}>
              revelar {nameOf(id)}
            </button>
          ))}
        </div>
        <div className="prompt__actions">
          {p.payLife !== undefined && (
            <button className="btn--primary" onClick={() => decide({ kind: 'enterUntapped', with: 'payLife' })}>
              pagar {p.payLife} de vida
            </button>
          )}
          <button onClick={() => decide({ kind: 'enterUntapped', with: 'decline' })}>deixar virado</button>
        </div>
      </div>
    ),
  };
}

function resolveUnscriptedPrompt(
  p: Extract<DecisionRequest, { kind: 'resolveUnscripted' }>,
  view: PlayerView,
  decide: (c: Choice) => void,
  act: (a: Action) => void,
  youSeat: Seat,
  table: Table,
): { node: ReactNode; interaction: Interaction } {
  const opponents = view.players.filter((pl) => !pl.lost && pl.seat !== youSeat);
  const top = view.stack.at(-1);
  // the card's own shortcuts right where its text is being resolved (ADR-034)
  const resolvedCard =
    p.objectId === null
      ? undefined
      : [...view.battlefield, ...view.zones.flatMap((z) => [...z.graveyard, ...z.exile.filter((c): c is ObjectView => !('hidden' in c))])].find(
          (c) => c.objectId === p.objectId,
        );
  return {
    interaction: NO_INTERACTION,
    node: (
      <div className="prompt">
        <span className="prompt__label">
          Resolver papelão — {p.name}
          {p.permanent ? ' entrou no campo' : ''}
        </span>
        {p.oracleText && <em className="prompt__hint">{p.oracleText}</em>}
        {resolvedCard && <AssistButtons card={resolvedCard} view={view} table={table} />}
        <div className="prompt__actions">
          {top && (
            <button onClick={() => act({ type: 'manual.counter', seat: youSeat, stackId: top.stackId })}>
              anular {top.name}
            </button>
          )}
          <button onClick={() => act({ type: 'manual.mill', seat: youSeat, player: youSeat, count: 3 })}>moer 3</button>
          <button onClick={() => act({ type: 'manual.createToken', seat: youSeat, token: TREASURE_TOKEN })}>Treasure</button>
          <button onClick={() => act({ type: 'manual.createToken', seat: youSeat, token: INSECT_TOKEN })}>Inseto</button>
          <button onClick={() => act({ type: 'manual.createToken', seat: youSeat, token: ZOMBIE_DRUID_TOKEN })}>Zumbi</button>
          {opponents.length > 0 && (
            <button
              onClick={() => {
                for (const pl of opponents) act({ type: 'manual.adjustLife', seat: youSeat, player: pl.seat, delta: -1 });
                act({ type: 'manual.adjustLife', seat: youSeat, player: youSeat, delta: opponents.length });
              }}
            >
              oponentes −1 / você +
            </button>
          )}
          <button className="btn--primary" onClick={() => decide({ kind: 'done' })}>
            Feito
          </button>
        </div>
      </div>
    ),
  };
}
