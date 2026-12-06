import { tr } from '../i18n';
/**
 * Prompts are built ONLY from the options the engine enumerated (ADR-003): this
 * file never decides what is legal, it just renders `pending` and sends back a
 * Choice. It also publishes an `Interaction` so the board can highlight the same
 * options and accept clicks on the cards themselves.
 *
 * Every decision renders in the same DecisionCard.tsx — kind, source card,
 * progress, options, then actions with the one primary on the right (Enter).
 */
import { useEffect, useState, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import { X } from 'lucide-react';
import {
  floatingPoolSources,
  isFullDecision,
  parseManaCost,
  paysCostWithPool,
  sameTarget,
  type Action,
  type Choice,
  type DecisionRequest,
  type ObjectId,
  type CardDefinition,
  type ObjectView,
  type PlayerView,
  type Seat,
  type Target,
} from '@mtg-runner/engine';
import type { Table } from '../game/useTable';
import { artOf } from '../game/setup';
import { attackPairs, type AttackTarget } from './attackAssign';
import type { InspectedCard } from './Board';
import { NO_INTERACTION, type Interaction } from './interaction';
import { manaSourceSymbols, manaSymbols, pipClass, pipGlyph, STEP_LABEL } from './format';
import { ArrangeTopOverlay, LibrarySearchOverlay } from './LibraryOverlays';
import { AssistButtons } from './CardActions';
import { DecisionCard, findObject, objectArt, PrimaryButton, Progress } from './DecisionCard';
import { Frame } from './frontdoor/Frame';
import { Icon } from './Icon';
import { CardZoom, type ZoomSide } from './CardZoom';
import { groupTargets, targetObject } from './targetGroups';

/** Past this many options in the current slot the targets prompt offers a name filter. */
const FILTER_FROM = 10;

const objectIdOf = (t: Target): ObjectId | null => (t.kind === 'object' ? t.objectId : null);

export const KIND_LABEL: Record<DecisionRequest['kind'], string> = {
  get startingRoll() { return tr("quem começa"); },
  get priority() { return tr("prioridade"); },
  get targets() { return tr("alvos"); },
  get chooseModes() { return tr("escolher modos"); },
  get chooseX() { return tr("escolher X"); },
  get payment() { return tr("pagamento"); },
  get attackers() { return tr("atacantes"); },
  get blockers() { return tr("bloqueadores"); },
  mulligan: 'mulligan',
  get bottom() { return tr("fundo"); },
  get order() { return tr("ordem"); },
  get discard() { return tr("descarte"); },
  get enterUntapped() { return tr("entrar desvirado"); },
  get chooseObjects() { return tr("escolher"); },
  get optional() { return tr("opcional"); },
  get librarySearch() { return tr("biblioteca"); },
  get arrangeTop() { return tr("topo"); },
  get resolveUnscripted() { return tr("papelão"); },
  loopBreak: 'loop',
};

export function usePrompt(table: Table, onHoverCard: (info: InspectedCard) => void): {
  node: ReactNode;
  interaction: Interaction;
  yourMove: boolean;
  /** PromptDock auto-opens only when the board click is not the whole answer. */
  dockStartsOpen: boolean;
} {
  const { snapshot, act, youSeat, awaySeats } = table;
  const pending = snapshot.pending;
  const view = snapshot.view;

  const [lastId, setLastId] = useState<number | null>(null);
  const [targets, setTargets] = useState<(Target | null)[]>([]);
  /** attacker → defending seat: with more than one opponent the pair is the choice (ADR-023) */
  const [attackers, setAttackers] = useState<Map<ObjectId, Seat>>(new Map());
  /** attacker → the planeswalker it attacks (ADR-033) */
  const [attackWalkers, setAttackWalkers] = useState<Map<ObjectId, ObjectId>>(new Map());
  const [armedAttacker, setArmedAttacker] = useState<ObjectId | null>(null);
  const [blocks, setBlocks] = useState<Map<ObjectId, ObjectId>>(new Map());
  const [armedBlocker, setArmedBlocker] = useState<ObjectId | null>(null);
  /** trigger order picked so far, in click order (item ids, not objectIds) */
  const [orderPicks, setOrderPicks] = useState<number[]>([]);
  const [discardPicks, setDiscardPicks] = useState<Set<ObjectId>>(new Set());
  /** a modal spell's modes picked so far, by index (ADR-042) */
  const [modePicks, setModePicks] = useState<Set<number>>(new Set());
  /** mana sources reserved at the priority prompt, in click order (ADR-015) */
  const [reserved, setReserved] = useState<ObjectId[]>([]);
  const [paymentPicks, setPaymentPicks] = useState<Set<ObjectId>>(new Set());
  /** the targets prompt's name filter, for long lists */
  const [targetFilter, setTargetFilter] = useState('');

  // React's "reset state when the input changes" pattern: a new decision id is a
  // new question, so nothing from the previous answer may survive.
  if (pending && pending.id !== lastId) {
    setLastId(pending.id);
    setTargets([]);
    setAttackers(new Map());
    setAttackWalkers(new Map());
    setArmedAttacker(null);
    setBlocks(new Map());
    setArmedBlocker(null);
    setOrderPicks([]);
    setDiscardPicks(new Set());
    setModePicks(new Set());
    setTargetFilter('');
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
      // Shift+Space is F6: advance to the next turn and let the host auto-pass.
      // Sending a pass here races that resume (`stale decision`).
      if (e.shiftKey) {
        table.startPassTurn();
        return;
      }
      decide({ kind: 'pass' });
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [pending, youSeat, decide, table.startPassTurn]);

  if (!view) return { node: null, interaction: NO_INTERACTION, yourMove: false, dockStartsOpen: false };

  // At the table another seat's library session blocks nobody (R12): the topbar chip shows it, not a "wait".
  const othersLook = view.play === 'table' && !!pending && pending.seat !== youSeat && (pending.kind === 'librarySearch' || pending.kind === 'arrangeTop');
  if (!pending || othersLook) {
    // the hand-played table asks nothing between gestures: say whose turn it is, not "wait"
    const tableTurn = view.play === 'table' && view.turn.number > 0 && !view.over;
    const turnOf = view.players[view.turn.active]?.name ?? tr("assento {0}", [view.turn.active]);
    return {
      get node() { return (
        <span className="prompt__idle">
          {snapshot.queued > 0 ? (
            tr("Animando…")
          ) : tableTurn ? (
            view.turn.active === youSeat ? (
              tr("Seu turno — jogue à mão; Espaço passa a etapa, F6 o turno")
            ) : (
              <>{tr("Turno de")}{' '}<b data-hue={view.turn.active}>{turnOf}</b>
                {awaySeats.has(view.turn.active) ? tr(" (ausente)") : ''}
              </>
            )
          ) : (
            tr("Aguarde…")
          )}
        </span>
      ); },
      interaction: NO_INTERACTION,
      yourMove: false,
      dockStartsOpen: false,
    };
  }

  if (!isFullDecision(pending) || pending.seat !== youSeat) {
    const who = view.players[pending.seat]?.name ?? tr("assento {0}", [pending.seat]);
    const away = awaySeats.has(pending.seat);
    if (pending.kind === 'loopBreak') {
      return {
        get node() { return (
          <div className="loop-modal" role="dialog" aria-modal="true">
            <Frame width="narrow" title={tr("Loop atingiu o limite")} subtitle={tr("Aguardando {0} declarar o resultado", [who])}>
              {null}
            </Frame>
          </div>
        ); },
        interaction: NO_INTERACTION,
        yourMove: false,
        dockStartsOpen: false,
      };
    }
    return {
      get node() { return (
        <span className="prompt__idle">{tr("Aguardando")}{' '}<b data-hue={pending.seat}>{who}</b>
          {away ? tr(" (ausente)") : ''}: {KIND_LABEL[pending.kind]}
        </span>
      ); },
      interaction: NO_INTERACTION,
      yourMove: false,
      dockStartsOpen: false,
    };
  }

  const ctx: Ctx = { view, decide, youSeat, inspect: onHoverCard };

  switch (pending.kind) {
    // ADR-051: the "quem começa?" panel (Table.tsx) IS the prompt for this one — nothing to render here.
    case 'startingRoll':
      return { node: null, interaction: NO_INTERACTION, yourMove: true, dockStartsOpen: false };
    case 'priority':
      return {
        ...priorityPrompt(pending, ctx, reserved, setReserved),
        yourMove: true,
      };
    case 'targets':
      return { ...targetsPrompt(pending, ctx, targets, setTargets, targetFilter, setTargetFilter), yourMove: true, dockStartsOpen: false };
    case 'chooseModes':
      return { ...chooseModesPrompt(pending, ctx, modePicks, setModePicks), yourMove: true, dockStartsOpen: false };
    case 'chooseX':
      return { ...chooseXPrompt(pending, ctx), yourMove: true, dockStartsOpen: false };
    case 'payment':
      return { ...paymentPrompt(pending, ctx, paymentPicks, setPaymentPicks), yourMove: true, dockStartsOpen: false };
    case 'attackers':
      return {
        ...attackersPrompt(pending, ctx, attackers, setAttackers, attackWalkers, setAttackWalkers, armedAttacker, setArmedAttacker),
        yourMove: true,
        dockStartsOpen: true,
      };
    case 'blockers':
      return { ...blockersPrompt(pending, ctx, blocks, setBlocks, armedBlocker, setArmedBlocker), yourMove: true, dockStartsOpen: true };
    case 'mulligan':
    case 'bottom':
      // the opening-hand stage (OpeningHand.tsx) owns these outright
      return { node: null, interaction: NO_INTERACTION, yourMove: true, dockStartsOpen: false };
    case 'order':
      return { ...orderPrompt(pending, ctx, orderPicks, setOrderPicks), yourMove: true, dockStartsOpen: false };
    case 'discard':
      return { ...discardPrompt(pending, ctx, discardPicks, setDiscardPicks), yourMove: true, dockStartsOpen: false };
    case 'enterUntapped':
      return { ...enterUntappedPrompt(pending, ctx), yourMove: true, dockStartsOpen: false };
    case 'chooseObjects':
      return { ...chooseObjectsPrompt(pending, ctx, discardPicks, setDiscardPicks), yourMove: true, dockStartsOpen: false };
    case 'optional':
      return {
        get node() { return (
          <DecisionCard
            eyebrow={tr("Opcional")}
            title={pending.prompt}
            hue={youSeat}
            progress={pending.cost ? <Cost cost={pending.cost} /> : undefined}
            actions={
              <button type="button" className="btn-ghost" onClick={() => decide({ kind: 'optional', accept: false })}>{tr("Não")}</button>
            }
            primary={
              <PrimaryButton onClick={() => decide({ kind: 'optional', accept: true })}>
                {pending.cost ? tr("Sim, pagar") : tr("Sim")}
              </PrimaryButton>
            }
          />
        ); },
        interaction: NO_INTERACTION,
        yourMove: true,
        dockStartsOpen: false,
      };
    // full-screen sheets of their own (CardSheet.tsx) — placement 'sheet', no wrapper
    case 'librarySearch':
      return {
        node: (
          <LibrarySearchOverlay
            p={pending}
            view={view}
            decide={decide}
            onHover={(card) => onHoverCard({ card, def: view.defs[card.oracleId], art: artOf(card.oracleId, 0, card.printId) })}
          />
        ),
        interaction: NO_INTERACTION,
        yourMove: true,
        dockStartsOpen: false,
      };
    case 'arrangeTop':
      return {
        node: (
          <ArrangeTopOverlay
            p={pending}
            view={view}
            decide={decide}
            onHover={(card) => onHoverCard({ card, def: view.defs[card.oracleId], art: artOf(card.oracleId, 0, card.printId) })}
          />
        ),
        interaction: NO_INTERACTION,
        yourMove: true,
        dockStartsOpen: false,
      };
    case 'resolveUnscripted':
      return { ...resolveUnscriptedPrompt(pending, ctx, act, table), yourMove: true, dockStartsOpen: false };
    case 'loopBreak':
      return { node: loopBreakPrompt(pending, ctx), interaction: NO_INTERACTION, yourMove: true, dockStartsOpen: false };
  }
}

interface Ctx {
  view: PlayerView;
  decide: (c: Choice) => void;
  youSeat: Seat;
  /** reports a card to the sidebar inspector, like hovering it on the board */
  inspect: (info: InspectedCard) => void;
}

function loopBreakPrompt(p: Extract<DecisionRequest, { kind: 'loopBreak' }>, { view, decide }: Ctx): ReactNode {
  return (
    <div className="loop-modal" role="dialog" aria-modal="true">
      <Frame width="narrow" title={tr("Loop atingiu o limite")} subtitle={tr("A partida não pode continuar crescendo. Empate, ou indique quem venceu.")}>
        <div className="loop-modal__actions">
          <button type="button" className="btn-hero btn-hero--sm" onClick={() => decide({ kind: 'loopBreak', result: { kind: 'draw' } })}>{tr("Empate")}</button>
          {p.alive.map((seat) => (
            <button
              key={seat}
              type="button"
              className="btn-chip"
              onClick={() => decide({ kind: 'loopBreak', result: { kind: 'winner', seat } })}
            >
              <i className="chip__dot" data-hue={seat} />
              {view.players[seat]?.name ?? tr("assento {0}", [seat])}{tr("venceu")}</button>
          ))}
        </div>
      </Frame>
    </div>
  );
}

// ---------------------------------------------------------------- shared bits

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

function CancelButton({ decide, label = tr("Cancelar") }: { decide: (c: Choice) => void; label?: string }) {
  return (
    <button type="button" className="btn-ghost" onClick={() => decide({ kind: 'cancel' })}>
      {label}
    </button>
  );
}

/**
 * A card as an option: its art, its name, picked = gold ring. Board clicks pick the same thing.
 * Hovering it shows the whole card with its rules text (CardZoom) without holding Alt —
 * the art alone is not enough to weigh one card against another. The chip carries no
 * `data-object-id`/`data-zoom`, so the table's Alt zoom never opens on top of this one.
 */
function CardChip({
  card,
  name,
  def,
  inspect,
  on,
  disabled,
  onClick,
  children,
}: {
  card: ObjectView | null;
  name: string;
  def?: CardDefinition;
  inspect?: (info: InspectedCard) => void;
  on?: boolean;
  disabled?: boolean;
  onClick: () => void;
  children?: ReactNode;
}) {
  const [zoom, setZoom] = useState<ZoomSide | null>(null);
  const art = card ? artOf(card.oracleId, card.faceIndex, card.printId) : undefined;
  return (
    <button
      type="button"
      className={`cardchip${on ? ' is-on' : ''}`}
      aria-pressed={on}
      disabled={disabled}
      onClick={onClick}
      onPointerEnter={(e) => {
        if (!card) return;
        // opposite the pointer, like the Alt zoom
        setZoom(e.clientX > window.innerWidth / 2 ? 'left' : 'right');
        inspect?.({ card, def, art });
      }}
      onPointerLeave={() => setZoom(null)}
    >
      <span className="cardchip__art" style={art ? { backgroundImage: `url("${art}")` } : undefined} aria-hidden>
        {!art && name}
      </span>
      <span className="cardchip__name">{children ?? name}</span>
      {/* portaled: the chip's hover transform would otherwise trap the fixed-position zoom */}
      {zoom && card && createPortal(<CardZoom inspected={{ card, def, art }} side={zoom} />, document.body)}
    </button>
  );
}

// ---------------------------------------------------------------- priority

function priorityPrompt(
  p: Extract<DecisionRequest, { kind: 'priority' }>,
  { view, decide, youSeat }: Ctx,
  reserved: ObjectId[],
  setReserved: (ids: ObjectId[]) => void,
): { node: ReactNode; interaction: Interaction; dockStartsOpen: boolean } {
  const playable = p.options.filter((o) => o.kind !== 'pass');

  // playLand/cast and a permanent with exactly one activated ability are
  // click-the-card. Two or more activates on the same object stay as buttons:
  // highlighting a card that does nothing on click would be worse than no
  // highlight. A modal DFC offers both faces — click casts, the land face
  // keeps its button (the only way to pick it).
  const clickable = playable.filter((o): o is Exclude<typeof o, { kind: 'activate' }> => o.kind !== 'activate');
  const activatesByObject = new Map<ObjectId, Extract<(typeof playable)[number], { kind: 'activate' }>[]>();
  for (const o of playable) {
    if (o.kind !== 'activate') continue;
    const list = activatesByObject.get(o.objectId) ?? [];
    list.push(o);
    activatesByObject.set(o.objectId, list);
  }
  const singleActivate = new Set([...activatesByObject.entries()].filter(([, list]) => list.length === 1).map(([id]) => id));
  const clickOf = (objectId: ObjectId) =>
    clickable.find((x) => x.objectId === objectId && x.kind === 'cast') ?? clickable.find((x) => x.objectId === objectId);

  // Buttons the board click does not already cover — these are why the dock
  // exists at priority. Everything else (play the highlighted land, pass)
  // lives on the cards and on Space.
  const extras = playable.filter((o) => {
    if (o.kind === 'cast') return false;
    if (o.kind === 'activate') return (activatesByObject.get(o.objectId)?.length ?? 0) > 1;
    const click = clickOf(o.objectId);
    return !(click?.kind === 'playLand' && (click.faceIndex ?? 0) === (o.faceIndex ?? 0));
  });

  // Untapped mana sources (lands and dorks alike, ADR-015) are clickable too —
  // not a decision of their own, just a reservation for whatever gets cast or
  // activated next. The engine still decides whether the reservation is legal;
  // this is only ever a hint (`pay.prefer`).
  const sources = view.players[youSeat]?.manaSources ?? [];
  const reservable = new Set(sources.map((s) => s.objectId));
  const toggleReserve = (objectId: ObjectId) =>
    setReserved(reserved.includes(objectId) ? reserved.filter((id) => id !== objectId) : [...reserved, objectId]);
  const pay = { prefer: reserved, confirmCreatures: true };

  // Priority is asked at every step, but the client only surfaces it on an
  // opponent's stack object, your empty main, a phase stop, or hold priority
  // (autoPass.ts). Naming the top of the stack is what turns "sua vez" into
  // "Responder?".
  const top = view.stack.at(-1);

  return {
    dockStartsOpen: extras.length > 0,
    interaction: {
      choosable: new Set([...clickable.map((o) => o.objectId), ...singleActivate]),
      selected: new Set(reserved),
      reservable,
      dim: true,
      onCard: (objectId) => {
        const o = clickOf(objectId);
        if (o) {
          decide(o.kind === 'playLand' ? { kind: 'playLand', objectId, ...(o.faceIndex ? { faceIndex: o.faceIndex } : {}) } : { kind: 'cast', objectId, pay });
          return;
        }
        const acts = activatesByObject.get(objectId);
        if (acts?.length === 1) {
          decide({ kind: 'activate', objectId, abilityIndex: acts[0].abilityIndex, pay });
          return;
        }
        if (reservable.has(objectId)) toggleReserve(objectId);
      },
    },
    get node() { return (
      <DecisionCard
        compact
        hue={youSeat}
        eyebrow={top ? tr("Responder") : tr("Sua vez")}
        title={
          top ? (
            <>
              {top.name} <span className="decision__by" data-hue={top.controller}>{tr("de")}{' '}{view.players[top.controller]?.name ?? tr("assento {0}", [top.controller])}</span>
            </>
          ) : (
            STEP_LABEL[p.step]
          )
        }
        note={
          <>
            <kbd className="prompt-kbd">{tr("Espaço")}</kbd>{' '}{tr("passar")}{' '}<span title={tr("Passar o restante do turno atual até o início do próximo turno")}>
              <kbd className="prompt-kbd">{tr("Shift+Espaço")}</kbd>{' '}{tr("passar o turno")}</span>
          </>
        }
      >
        {extras.length > 0 && (
          <div className="decision__options">
            {extras.map((o) =>
              o.kind === 'playLand' ? (
                <button
                  key={`l${o.objectId}-${o.faceIndex ?? 0}`}
                  type="button"
                  className="btn-chip"
                  onClick={() => decide({ kind: 'playLand', objectId: o.objectId, ...(o.faceIndex ? { faceIndex: o.faceIndex } : {}) })}
                >{tr("Jogar")}{' '}{o.name}
                </button>
              ) : o.kind === 'cast' ? (
                <button key={`c${o.objectId}`} type="button" className="btn-chip" onClick={() => decide({ kind: 'cast', objectId: o.objectId, pay })}>{tr("Conjurar")}{' '}{o.name}
                  {o.needsTargets && <em className="prompt__hint">{tr("alvo")}</em>}
                  {!o.scripted && <em className="prompt__hint">{tr("papelão")}</em>}
                </button>
              ) : (
                <button
                  key={`a${o.objectId}-${o.abilityIndex}`}
                  type="button"
                  className="btn-chip"
                  onClick={() => decide({ kind: 'activate', objectId: o.objectId, abilityIndex: o.abilityIndex, pay })}
                >
                  {o.loyalty !== undefined && (
                    <b className={`prompt__loyalty ${o.loyalty > 0 ? 'is-up' : o.loyalty < 0 ? 'is-down' : ''}`}>
                      {o.loyalty > 0 ? `+${o.loyalty}` : o.loyalty === 0 ? '0' : `−${-o.loyalty}`}
                    </b>
                  )}{tr("Ativar")}{' '}{o.name}
                  <Cost cost={o.manaCost} />
                  {o.needsTargets && <em className="prompt__hint">{tr("alvo")}</em>}
                </button>
              ),
            )}
          </div>
        )}
        {reserved.length > 0 && (
          <div className="decision__reserve">
            <span className="decision__reserve-label">{tr("Reservado")}</span>
            {reserved.map((id) => {
              const src = sources.find((s) => s.objectId === id);
              return <Pips key={id} symbols={src ? manaSourceSymbols(src) : []} />;
            })}
            <em className="prompt__hint">{tr("clique de novo na fonte para soltar")}</em>
            <button type="button" className="btn-ghost btn--sm" onClick={() => setReserved([])}>{tr("Limpar")}</button>
          </div>
        )}
      </DecisionCard>
    ); },
  };
}

// ---------------------------------------------------------------- targets

function targetsPrompt(
  p: Extract<DecisionRequest, { kind: 'targets' }>,
  { view, decide, youSeat, inspect }: Ctx,
  chosen: (Target | null)[],
  setChosen: (t: (Target | null)[]) => void,
  filter: string,
  setFilter: (f: string) => void,
): { node: ReactNode; interaction: Interaction } {
  const unfilled = p.legal.findIndex((_, i) => !chosen[i]);
  const current = unfilled === -1 ? p.legal.length - 1 : unfilled;
  const complete = p.legal.every((_, i) => !!chosen[i]);
  const legalNow = p.legal[current] ?? [];
  const done = p.legal.filter((_, i) => !!chosen[i]).length;

  const label = (t: Target) =>
    t.kind === 'player' ? (view.players[t.seat]?.name ?? tr("assento {0}", [t.seat])) : (targetObject(view, t.objectId)?.name ?? `#${t.objectId}`);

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
  const confirm = () => decide({ kind: 'targets', targets: chosen.filter((t): t is Target => !!t) });
  const showFilter = legalNow.length > FILTER_FROM;
  const needle = filter.trim().toLocaleLowerCase('pt-BR');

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
    get node() { return (
      <DecisionCard
        eyebrow={p.legal.length === 1 ? tr("Escolha o alvo") : tr("Escolha {0} alvos", [p.legal.length])}
        title={p.context.name}
        art={objectArt(view, p.context.objectId)}
        hue={youSeat}
        progress={p.legal.length > 1 ? <Progress done={done} total={p.legal.length} /> : undefined}
        note={tr("ou clique no alvo na mesa")}
        actions={p.context.kind !== 'trigger' && <CancelButton decide={decide} />}
        primary={
          <PrimaryButton onClick={confirm} disabled={!complete}>{tr("Confirmar")}</PrimaryButton>
        }
      >
        {showFilter && (
          <input
            type="search"
            className="decision__filter"
            placeholder={tr("Filtrar {0} alvos pelo nome", [legalNow.length])}
            value={filter}
            onChange={(e) => setFilter(e.target.value)}
          />
        )}
        {p.legal.map((legal, i) => {
          const isOn = (t: Target) => !!chosen[i] && sameTarget(chosen[i]!, t);
          // the filter narrows the slot being filled; a picked target always stays visible
          const shown = needle && i === current ? legal.filter((t) => isOn(t) || label(t).toLocaleLowerCase('pt-BR').includes(needle)) : legal;
          const groups = groupTargets(view, shown, youSeat);
          return (
            <div key={i} className={`decision__slot${i === current ? ' is-current' : ''}`}>
              {p.legal.length > 1 && <span className="decision__slot-label">{tr("Alvo")}{' '}{i + 1}</span>}
              {groups.length === 0 && <em className="prompt__hint">{tr("nenhum alvo com esse nome")}</em>}
              {groups.map((g) => (
                <div key={g.key} className="decision__group">
                  {(groups.length > 1 || g.key !== 'players') && (
                    <span className="decision__group-label">
                      {g.hue !== undefined && <i className="chip__dot" data-hue={g.hue} />}
                      {g.label}
                      <em>{g.targets.length}</em>
                    </span>
                  )}
                  {g.key === 'players' ? (
                    <div className="decision__options">
                      {g.targets.map((t, j) => (
                        <button key={j} type="button" className={`btn-chip${isOn(t) ? ' is-on' : ''}`} onClick={() => pick(i, t)}>
                          {t.kind === 'player' && <i className="chip__dot" data-hue={t.seat} />}
                          {label(t)}
                        </button>
                      ))}
                    </div>
                  ) : (
                    <div className="decision__cards">
                      {g.targets.map((t, j) => {
                        const card = t.kind === 'object' ? targetObject(view, t.objectId) : null;
                        return (
                          <CardChip
                            key={j}
                            card={card}
                            name={label(t)}
                            def={card ? view.defs[card.oracleId] : undefined}
                            inspect={inspect}
                            on={isOn(t)}
                            onClick={() => pick(i, t)}
                          />
                        );
                      })}
                    </div>
                  )}
                </div>
              ))}
            </div>
          );
        })}
      </DecisionCard>
    ); },
  };
}

// ---------------------------------------------------------------- chooseModes

/**
 * CR 601.2b/700.2: a modal spell's modes are announced first, before X and
 * targets (ADR-042). One row per mode the card prints, disabled when the
 * engine said it has no legal target right now. "Choose one" decides on the
 * click; anything wider toggles modes and confirms once the count is within
 * `min..max` — sent in printed order, which is the order they resolve in.
 */
function chooseModesPrompt(
  p: Extract<DecisionRequest, { kind: 'chooseModes' }>,
  { view, decide, youSeat }: Ctx,
  picked: Set<number>,
  setPicked: (s: Set<number>) => void,
): { node: ReactNode; interaction: Interaction } {
  const single = p.max === 1;
  const toggle = (i: number) => {
    if (single) return decide({ kind: 'chooseModes', modes: [i] });
    const next = new Set(picked);
    if (next.has(i)) next.delete(i);
    else if (next.size < p.max) next.add(i);
    setPicked(next);
  };
  const count = p.min !== p.max ? tr("de {0} a {1} modos", [p.min, p.max]) : p.min === 1 ? tr("um modo") : tr("{0} modos", [p.min]);
  const confirm = () => decide({ kind: 'chooseModes', modes: [...picked].sort((a, b) => a - b) });
  return {
    interaction: NO_INTERACTION,
    get node() { return (
      <DecisionCard
        eyebrow={tr("Escolha {0}", [count])}
        title={p.context.name}
        art={objectArt(view, p.context.objectId)}
        hue={youSeat}
        progress={single ? undefined : <Progress done={picked.size} total={p.max} />}
        actions={<CancelButton decide={decide} />}
        primary={
          !single && (
            <PrimaryButton onClick={confirm} disabled={picked.size < p.min || picked.size > p.max}>{tr("Confirmar")}</PrimaryButton>
          )
        }
      >
        <div className="decision__rows">
          {p.modes.map((m, i) => (
            <button
              key={m.label}
              type="button"
              className={`btn-chip decision__row${picked.has(i) ? ' is-on' : ''}`}
              disabled={!m.legal || (!single && !picked.has(i) && picked.size >= p.max)}
              title={m.legal ? undefined : tr("sem alvo legal agora")}
              onClick={() => toggle(i)}
            >
              <span className={`decision__check${single ? ' is-radio' : ''}`} aria-hidden />
              <span className="decision__row-text">{m.label}</span>
              {!m.legal && <em className="prompt__hint">{tr("sem alvo legal")}</em>}
            </button>
          ))}
        </div>
      </DecisionCard>
    ); },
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
function chooseXPrompt(p: Extract<DecisionRequest, { kind: 'chooseX' }>, { view, decide, youSeat }: Ctx): { node: ReactNode; interaction: Interaction } {
  return {
    interaction: NO_INTERACTION,
    get node() { return (
      <DecisionCard
        eyebrow={tr("Escolha X")}
        title={p.context.name}
        art={objectArt(view, p.context.objectId)}
        hue={youSeat}
        progress={<Cost cost={p.cost} />}
        note={tr("só aparecem os valores que você consegue pagar")}
        actions={<CancelButton decide={decide} />}
      >
        <div className="decision__options">
          {p.options.map((x) => (
            <button key={x} type="button" className="btn-chip decision__x" onClick={() => decide({ kind: 'chooseX', x })}>
              X = {x}
            </button>
          ))}
        </div>
      </DecisionCard>
    ); },
  };
}

// ---------------------------------------------------------------- payment

/**
 * The plan (`p.suggested`) would tap a mana source you didn't reserve — asked
 * only because the priority prompt always sends `confirmCreatures: true`
 * (ADR-015). `paysCostWithPool` is the SAME check `settlePayment` runs against
 * an exact answer (`payment.ts`), floating pool (ADR-049) included, so
 * "Confirmar" only lights up on a set that is actually legal — no rule is
 * restated here.
 */
function paymentPrompt(
  p: Extract<DecisionRequest, { kind: 'payment' }>,
  { view, decide, youSeat }: Ctx,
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
  const pool = floatingPoolSources(view.players[p.seat]?.mana);
  const complete = paysCostWithPool(parseManaCost(p.cost), chosen, pool);
  const confirm = () => decide({ kind: 'payment', sources: [...picked] });

  return {
    interaction: {
      choosable: new Set(p.sources.map((s) => s.objectId)),
      selected: picked,
      dim: true,
      onCard: toggle,
    },
    get node() { return (
      <DecisionCard
        eyebrow={tr("Pagamento")}
        title={p.context.name}
        art={objectArt(view, p.context.objectId)}
        hue={youSeat}
        progress={<Cost cost={p.cost} />}
        note={
          <span className={complete ? 'decision__ok' : 'decision__short'}>
            {complete ? tr("Paga o custo") : tr("Ainda não paga o custo")}{' '}{tr("· o automático usaria")}{' '}{p.suggested.map(nameOf).join(', ')}
          </span>
        }
        actions={<CancelButton decide={decide} />}
        primary={
          <PrimaryButton onClick={confirm} disabled={!complete}>
            {tr('Pagar')}
          </PrimaryButton>
        }
      >
        <div className="decision__options">
          {p.sources.map((s) => (
            <button
              key={s.objectId}
              type="button"
              className={`btn-chip${picked.has(s.objectId) ? ' is-on' : ''}`}
              onClick={() => toggle(s.objectId)}
            >
              {nameOf(s.objectId)} <Pips symbols={manaSourceSymbols(s)} />
              {s.creature && <em className="prompt__hint">{tr("criatura")}</em>}
            </button>
          ))}
        </div>
      </DecisionCard>
    ); },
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
  { view, decide, youSeat }: Ctx,
  picked: Map<ObjectId, Seat>,
  setPicked: (s: Map<ObjectId, Seat>) => void,
  walkers: Map<ObjectId, ObjectId>,
  setWalkers: (m: Map<ObjectId, ObjectId>) => void,
  armed: ObjectId | null,
  setArmed: (id: ObjectId | null) => void,
): { node: ReactNode; interaction: Interaction } {
  const pwList = p.planeswalkers ?? [];
  const planeswalkers = new Map(pwList.map((w) => [w.objectId, w.controller]));
  const canAttack = new Map(p.candidates.map((c) => [c.objectId, c.defenders]));

  const assign = (attacker: ObjectId, target: AttackTarget | null) => {
    const next = new Map(picked);
    const nextWalkers = new Map(walkers);
    if (target === null) {
      next.delete(attacker);
      nextWalkers.delete(attacker);
    } else if (target.kind === 'player') {
      next.set(attacker, target.seat);
      nextWalkers.delete(attacker);
    } else {
      next.set(attacker, target.controller);
      nextWalkers.set(attacker, target.objectId);
    }
    setPicked(next);
    setWalkers(nextWalkers);
    setArmed(null);
  };

  const nameOf = (objectId: ObjectId) => p.candidates.find((c) => c.objectId === objectId)?.name ?? `#${objectId}`;
  const whoIs = (seat: Seat) => view.players[seat]?.name ?? tr("assento {0}", [seat]);
  const walkerName = (id: ObjectId) => pwList.find((w) => w.objectId === id)?.name ?? `#${id}`;
  const send = () =>
    decide({
      kind: 'attackers',
      attackers: attackPairs(picked).map((a) => (walkers.has(a.objectId) ? { ...a, planeswalker: walkers.get(a.objectId)! } : a)),
    });

  return {
    interaction: {
      choosable: new Set(p.candidates.map((c) => c.objectId)),
      selected: new Set(picked.keys()),
      spotlight: new Set(pwList.map((w) => w.objectId)),
      dim: true,
      onCard: undefined,
      attack: {
        assignments: picked,
        walkers,
        canAttack,
        planeswalkers,
        armed,
        onArm: setArmed,
        onAssign: assign,
      },
    },
    get node() { return (
      <DecisionCard
        compact
        hue={youSeat}
        eyebrow={tr("Combate")}
        title={p.candidates.length === 0 ? tr("Nenhum atacante possível") : armed ? tr("Atacar com {0}", [nameOf(armed)]) : tr("Declare atacantes")}
        note={
          p.candidates.length === 0
            ? undefined
            : armed
              ? tr("clique ou solte no oponente")
              : tr("arraste uma criatura até a barra do oponente")
        }
        actions={
          picked.size > 0 && (
            <button
              type="button"
              className="btn-ghost"
              onClick={() => {
                setPicked(new Map());
                setWalkers(new Map());
                setArmed(null);
              }}
            >{tr("Limpar")}</button>
          )
        }
        primary={<PrimaryButton onClick={send}>{picked.size ? tr("Atacar com {0}", [picked.size]) : tr("Não atacar")}</PrimaryButton>}
      >
        {picked.size > 0 && (
          <div className="decision__options">
            {[...picked.entries()].map(([objectId, defender]) => (
              <button key={objectId} type="button" className="btn-chip decision__pair" data-hue={defender} title={tr("Remover este atacante")} onClick={() => assign(objectId, null)}>
                {nameOf(objectId)} <span className="decision__arrow">→</span>{' '}
                <b>{walkers.has(objectId) ? `⛨ ${walkerName(walkers.get(objectId)!)}` : whoIs(defender)}</b>
                <Icon icon={X} size={12} />
              </button>
            ))}
          </div>
        )}
      </DecisionCard>
    ); },
  };
}

// ---------------------------------------------------------------- blockers

function blockersPrompt(
  p: Extract<DecisionRequest, { kind: 'blockers' }>,
  { view, decide, youSeat }: Ctx,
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
  const controllerOf = (objectId: ObjectId) => view.battlefield.find((o) => o.objectId === objectId)?.controller;
  const canBlock = new Map(p.candidates.map((c) => [c.objectId, c.canBlock]));
  const send = () =>
    decide({
      kind: 'blockers',
      blockers: [...blocks.entries()].map(([blocker, attacker]) => ({ blocker, attacker })),
    });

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
    get node() { return (
      <DecisionCard
        compact
        hue={youSeat}
        eyebrow={tr("Combate")}
        title={p.candidates.length === 0 ? tr("Nenhum bloqueador possível") : armed ? tr("Bloquear com {0}", [nameOf(armed)]) : tr("Declare bloqueadores")}
        note={p.candidates.length === 0 ? undefined : armed ? tr("clique ou solte no atacante") : tr("arraste uma criatura até um atacante")}
        actions={
          blocks.size > 0 && (
            <button
              type="button"
              className="btn-ghost"
              onClick={() => {
                setBlocks(new Map());
                setArmed(null);
              }}
            >{tr("Limpar")}</button>
          )
        }
        primary={
          <PrimaryButton onClick={send}>
            {blocks.size ? tr("Confirmar {0} bloqueio{1}", [blocks.size, blocks.size > 1 ? 's' : '']) : tr("Não bloquear")}
          </PrimaryButton>
        }
      >
        {p.attackers.length > 0 && (
          <div className="decision__incoming">
            <span className="decision__slot-label">{tr("Chegando")}</span>
            {p.attackers.map((a) => (
              <span key={a.objectId} className="decision__tag" data-hue={controllerOf(a.objectId)}>
                {a.name}
              </span>
            ))}
          </div>
        )}
        {blocks.size > 0 && (
          <div className="decision__options">
            {[...blocks.entries()].map(([blocker, attacker]) => (
              <button
                key={blocker}
                type="button"
                className="btn-chip decision__pair"
                data-hue={controllerOf(attacker)}
                title={tr("Remover este bloqueio")}
                onClick={() => assign(blocker, null)}
              >
                {nameOf(blocker)} <span className="decision__arrow">→</span> <b>{nameOf(attacker)}</b>
                <Icon icon={X} size={12} />
              </button>
            ))}
          </div>
        )}
      </DecisionCard>
    ); },
  };
}

// ---------------------------------------------------------------- order

/** Two or more of your own triggers fired at once (CR 603.3b) — click them in the order they should resolve. Mandatory: no cancel. */
function orderPrompt(
  p: Extract<DecisionRequest, { kind: 'order' }>,
  { decide, youSeat }: Ctx,
  picked: number[],
  setPicked: (ids: number[]) => void,
): { node: ReactNode; interaction: Interaction } {
  const toggle = (id: number) => setPicked(picked.includes(id) ? picked.filter((x) => x !== id) : [...picked, id]);
  const complete = picked.length === p.items.length;

  return {
    interaction: NO_INTERACTION,
    get node() { return (
      <DecisionCard
        eyebrow={tr("Ordem dos gatilhos")}
        title={tr("Suas habilidades dispararam juntas")}
        hue={youSeat}
        progress={<Progress done={picked.length} total={p.items.length} />}
        note={tr("clique na ordem em que devem resolver")}
        actions={
          picked.length > 0 && (
            <button type="button" className="btn-ghost" onClick={() => setPicked([])}>{tr("Limpar")}</button>
          )
        }
        primary={
          <PrimaryButton onClick={() => decide({ kind: 'order', order: picked })} disabled={!complete}>{tr("Confirmar")}</PrimaryButton>
        }
      >
        <div className="decision__rows">
          {p.items.map((it) => {
            const pos = picked.indexOf(it.id);
            return (
              <button key={it.id} type="button" className={`btn-chip decision__row${pos !== -1 ? ' is-on' : ''}`} onClick={() => toggle(it.id)}>
                <span className="decision__num">{pos !== -1 ? pos + 1 : ''}</span>
                <span className="decision__row-text">{it.label}</span>
                {pos === 0 && <em className="prompt__hint">{tr("resolve primeiro")}</em>}
              </button>
            );
          })}
        </div>
      </DecisionCard>
    ); },
  };
}

// ---------------------------------------------------------------- discard

/** Cleanup hand-size limit (CR 514.1): pick exactly `p.count` cards to discard. Mandatory: no cancel. */
function discardPrompt(
  p: Extract<DecisionRequest, { kind: 'discard' }>,
  { view, decide, youSeat, inspect }: Ctx,
  picked: Set<ObjectId>,
  setPicked: (s: Set<ObjectId>) => void,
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
    get node() { return (
      <DecisionCard
        eyebrow={tr("Descarte")}
        title={tr("Mão acima do limite — descarte {0} carta{1}", [p.count, p.count > 1 ? 's' : ''])}
        hue={youSeat}
        progress={<Progress done={picked.size} total={p.count} />}
        primary={
          <PrimaryButton onClick={() => decide({ kind: 'discard', objectIds: [...picked] })} disabled={picked.size !== p.count}>
            {tr('Descartar')}
          </PrimaryButton>
        }
      >
        <div className="decision__cards">
          {p.candidates.map((id) => {
            const card = findObject(view, id);
            return (
              <CardChip
                key={id}
                card={card}
                name={card?.name ?? `#${id}`}
                def={card ? view.defs[card.oracleId] : undefined}
                inspect={inspect}
                on={picked.has(id)}
                disabled={!picked.has(id) && picked.size >= p.count}
                onClick={() => toggle(id)}
              />
            );
          })}
        </div>
      </DecisionCard>
    ); },
  };
}

// ---------------------------------------------------------------- choose objects

const PURPOSE_LABEL: Record<Extract<DecisionRequest, { kind: 'chooseObjects' }>['purpose'], string> = {
  get sacrifice() { return tr("Sacrifique"); },
  get tap() { return tr("Vire"); },
  get move() { return tr("Escolha"); },
  get discard() { return tr("Descarte"); },
};

/** A resolving effect asks for cards to discard or permanents to sacrifice (ADR-030): click them on the table. */
function chooseObjectsPrompt(
  p: Extract<DecisionRequest, { kind: 'chooseObjects' }>,
  { view, decide, youSeat, inspect }: Ctx,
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
  const ok = picked.size >= p.min && picked.size <= p.max;
  return {
    interaction: { choosable: new Set(p.candidates), selected: picked, dim: true, onCard: toggle },
    get node() { return (
      <DecisionCard
        eyebrow={PURPOSE_LABEL[p.purpose]}
        title={p.label}
        art={p.forCost ? objectArt(view, p.forCost.objectId) : undefined}
        hue={youSeat}
        progress={<Progress done={picked.size} total={p.max} />}
        note={p.min !== p.max ? tr("de {0} a {1}", [p.min, p.max]) : undefined}
        actions={p.forCost && <CancelButton decide={decide} />}
        primary={
          <PrimaryButton onClick={() => decide({ kind: 'chooseObjects', objectIds: [...picked] })} disabled={!ok}>{tr("Confirmar")}</PrimaryButton>
        }
      >
        <div className="decision__cards">
          {p.candidates.map((id) => {
            const card = findObject(view, id);
            return (
              <CardChip
                key={id}
                card={card}
                name={card?.name ?? `#${id}`}
                def={card ? view.defs[card.oracleId] : undefined}
                inspect={inspect}
                on={picked.has(id)}
                disabled={!picked.has(id) && picked.size >= p.max}
                onClick={() => toggle(id)}
              />
            );
          })}
        </div>
      </DecisionCard>
    ); },
  };
}

// ---------------------------------------------------------------- enter untapped

/** Shock land / snarl (ADR-028): it entered tapped; pay life or reveal a card (click it in hand) to untap it. */
function enterUntappedPrompt(p: Extract<DecisionRequest, { kind: 'enterUntapped' }>, { view, decide, youSeat, inspect }: Ctx): { node: ReactNode; interaction: Interaction } {
  const reveal = p.reveal ?? [];
  return {
    interaction: {
      choosable: new Set(reveal),
      selected: new Set(),
      dim: reveal.length > 0,
      onCard: (id) => {
        if (reveal.includes(id)) decide({ kind: 'enterUntapped', with: { reveal: id } });
      },
    },
    get node() { return (
      <DecisionCard
        eyebrow={tr("Entrou virado")}
        title={p.name}
        art={objectArt(view, p.objectId)}
        hue={youSeat}
        note={reveal.length > 0 ? tr("revele uma carta da mão para desvirar") : 'quer que ele entre desvirado?'}
        actions={
          <button type="button" className="btn-ghost" onClick={() => decide({ kind: 'enterUntapped', with: 'decline' })}>
            {tr('Deixar virado')}
          </button>
        }
        primary={
          p.payLife !== undefined && (
            <PrimaryButton onClick={() => decide({ kind: 'enterUntapped', with: 'payLife' })}>{tr('Pagar')} {p.payLife}{' '}{tr("de vida")}</PrimaryButton>
          )
        }
      >
        {reveal.length > 0 && (
          <div className="decision__cards">
            {reveal.map((id) => {
              const card = findObject(view, id);
              return (
                <CardChip
                  key={id}
                  card={card}
                  name={card?.name ?? `#${id}`}
                  def={card ? view.defs[card.oracleId] : undefined}
                  inspect={inspect}
                  onClick={() => decide({ kind: 'enterUntapped', with: { reveal: id } })}>{tr("Revelar")}</CardChip>
              );
            })}
          </div>
        )}
      </DecisionCard>
    ); },
  };
}

function resolveUnscriptedPrompt(
  p: Extract<DecisionRequest, { kind: 'resolveUnscripted' }>,
  { view, decide, youSeat }: Ctx,
  act: (a: Action) => void,
  table: Table,
): { node: ReactNode; interaction: Interaction } {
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
    get node() { return (
      <DecisionCard
        eyebrow={tr("Papelão — resolva à mão")}
        title={
          <>
            {p.name}
            {p.permanent && <span className="decision__by">{' '}{tr("entrou no campo")}</span>}
          </>
        }
        art={objectArt(view, p.objectId)}
        hue={youSeat}
        note={tr("faça o que a carta diz com o kit (⚡) e o botão direito")}
        actions={
          top && (
            <button type="button" className="btn-ghost" onClick={() => act({ type: 'manual.counter', seat: youSeat, stackId: top.stackId })}>
              {tr('Anular')} {top.name}
            </button>
          )
        }
        primary={<PrimaryButton onClick={() => decide({ kind: 'done' })}>{tr("Feito")}</PrimaryButton>}
      >
        {p.oracleText && <p className="decision__oracle">{p.oracleText}</p>}
        {/* the card's own how-to and shortcuts, never a generic row that could pass for its options (ADR-034/ADR-042) */}
        {!!p.manualText?.length && (
          <ul className="inspector__manual">
            {p.manualText.map((t) => (
              <li key={t}>{t}</li>
            ))}
          </ul>
        )}
        {resolvedCard && <AssistButtons card={resolvedCard} view={view} table={table} />}
      </DecisionCard>
    ); },
  };
}
