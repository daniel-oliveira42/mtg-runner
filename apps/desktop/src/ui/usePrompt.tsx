/**
 * Prompts are built ONLY from the options the engine enumerated (ADR-003): this
 * file never decides what is legal, it just renders `pending` and sends back a
 * Choice. It also publishes an `Interaction` so the board can highlight the same
 * options and accept clicks on the cards themselves.
 */
import { useState, type ReactNode } from 'react';
import {
  isFullDecision,
  sameTarget,
  type Choice,
  type DecisionRequest,
  type ObjectId,
  type PlayerView,
  type Target,
} from '@mtg-runner/engine';
import type { Table } from '../game/useTable';
import { HUMAN_SEAT } from '../game/setup';
import { NO_INTERACTION, type Interaction } from './interaction';
import { manaSymbols, STEP_LABEL } from './format';

const objectIdOf = (t: Target): ObjectId | null => (t.kind === 'object' ? t.objectId : null);

export function usePrompt(table: Table): { node: ReactNode; interaction: Interaction; yourMove: boolean } {
  const { snapshot, act } = table;
  const pending = snapshot.pending;
  const view = snapshot.view;

  const [lastId, setLastId] = useState<number | null>(null);
  const [targets, setTargets] = useState<(Target | null)[]>([]);
  const [attackers, setAttackers] = useState<Set<ObjectId>>(new Set());
  const [blocks, setBlocks] = useState<Map<ObjectId, ObjectId>>(new Map());
  const [bottomPicks, setBottomPicks] = useState<Set<ObjectId>>(new Set());

  // React's "reset state when the input changes" pattern: a new decision id is a
  // new question, so nothing from the previous answer may survive.
  if (pending && pending.id !== lastId) {
    setLastId(pending.id);
    setTargets([]);
    setAttackers(new Set());
    setBlocks(new Map());
    setBottomPicks(new Set());
  }

  const decide = (choice: Choice) => {
    if (!pending) return;
    act({ type: 'decide', seat: HUMAN_SEAT, decisionId: pending.id, choice });
  };

  if (!view) return { node: null, interaction: NO_INTERACTION, yourMove: false };

  if (!pending) {
    return {
      node: <span className="prompt__idle">{snapshot.queued > 0 ? 'animando…' : 'aguarde…'}</span>,
      interaction: NO_INTERACTION,
      yourMove: false,
    };
  }

  if (!isFullDecision(pending) || pending.seat !== HUMAN_SEAT) {
    const who = view.players[pending.seat]?.name ?? `assento ${pending.seat}`;
    return {
      node: <span className="prompt__idle">aguardando {who} — {pending.kind}</span>,
      interaction: NO_INTERACTION,
      yourMove: false,
    };
  }

  switch (pending.kind) {
    case 'priority':
      return { ...priorityPrompt(pending, view, decide), yourMove: true };
    case 'targets':
      return { ...targetsPrompt(pending, view, decide, targets, setTargets), yourMove: true };
    case 'attackers':
      return { ...attackersPrompt(pending, decide, attackers, setAttackers), yourMove: true };
    case 'blockers':
      return { ...blockersPrompt(pending, view, decide, blocks, setBlocks), yourMove: true };
    case 'mulligan':
      return { ...mulliganPrompt(pending, decide), yourMove: true };
    case 'bottom':
      return { ...bottomPrompt(pending, view, decide, bottomPicks, setBottomPicks), yourMove: true };
  }
}

// ---------------------------------------------------------------- priority

function Cost({ cost }: { cost: string | undefined }) {
  const pips = manaSymbols(cost);
  if (!pips.length) return null;
  return (
    <span className="card__cost">
      {pips.map((s, i) => (
        <i key={i} className={`pip pip--${s}`}>
          {s}
        </i>
      ))}
    </span>
  );
}

function priorityPrompt(
  p: Extract<DecisionRequest, { kind: 'priority' }>,
  view: PlayerView,
  decide: (c: Choice) => void,
): { node: ReactNode; interaction: Interaction } {
  const playable = p.options.filter((o) => o.kind !== 'pass');

  const costOf = (objectId: ObjectId) => {
    const card = view.zones[HUMAN_SEAT]?.hand.find((c) => !('hidden' in c) && c.objectId === objectId);
    if (!card || 'hidden' in card) return undefined;
    return view.defs[card.oracleId]?.faces[0]?.manaCost;
  };

  // Only playLand/cast are click-the-card actions: a permanent can carry more
  // than one activated ability, so those are only offered as their own buttons
  // below — a card that's merely highlighted but does nothing on click would
  // be worse than one that isn't highlighted at all.
  const clickable = playable.filter((o): o is Exclude<typeof o, { kind: 'activate' }> => o.kind !== 'activate');

  return {
    interaction: {
      choosable: new Set(clickable.map((o) => o.objectId)),
      selected: new Set(),
      dim: true,
      onCard: (objectId) => {
        const o = clickable.find((x) => x.objectId === objectId);
        if (o) decide(o.kind === 'playLand' ? { kind: 'playLand', objectId } : { kind: 'cast', objectId });
      },
    },
    node: (
      <div className="prompt">
        <span className="prompt__label">{STEP_LABEL[p.step]} — sua vez</span>
        <div className="prompt__actions">
          {playable.map((o) =>
            o.kind === 'playLand' ? (
              <button key={`l${o.objectId}`} onClick={() => decide({ kind: 'playLand', objectId: o.objectId })}>
                Jogar {o.name}
              </button>
            ) : o.kind === 'cast' ? (
              <button key={`c${o.objectId}`} onClick={() => decide({ kind: 'cast', objectId: o.objectId })}>
                Conjurar {o.name} <Cost cost={costOf(o.objectId)} />
                {o.needsTargets && <em className="prompt__hint"> (alvo)</em>}
                {!o.scripted && <em className="prompt__hint"> (papelão)</em>}
              </button>
            ) : (
              <button
                key={`a${o.objectId}-${o.abilityIndex}`}
                onClick={() => decide({ kind: 'activate', objectId: o.objectId, abilityIndex: o.abilityIndex })}
              >
                Ativar {o.name} <Cost cost={o.manaCost} />
                {o.needsTargets && <em className="prompt__hint"> (alvo)</em>}
              </button>
            ),
          )}
          <button className="btn--primary" onClick={() => decide({ kind: 'pass' })}>
            Passar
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
          <button onClick={() => decide({ kind: 'cancel' })}>Cancelar</button>
        </div>
      </div>
    ),
  };
}

// ---------------------------------------------------------------- attackers

function attackersPrompt(
  p: Extract<DecisionRequest, { kind: 'attackers' }>,
  decide: (c: Choice) => void,
  picked: Set<ObjectId>,
  setPicked: (s: Set<ObjectId>) => void,
): { node: ReactNode; interaction: Interaction } {
  const toggle = (objectId: ObjectId) => {
    const next = new Set(picked);
    if (!next.delete(objectId)) next.add(objectId);
    setPicked(next);
  };

  // Two seats: `defenders` always has exactly one entry. Choosing among several
  // defenders is the 4-seat table (see CLAUDE.md, próximas tarefas).
  const send = () =>
    decide({
      kind: 'attackers',
      attackers: [...picked].flatMap((objectId) => {
        const defender = p.candidates.find((c) => c.objectId === objectId)?.defenders[0];
        return defender === undefined ? [] : [{ objectId, defender }];
      }),
    });

  return {
    interaction: {
      choosable: new Set(p.candidates.map((c) => c.objectId)),
      selected: picked,
      dim: true,
      onCard: toggle,
    },
    node: (
      <div className="prompt">
        <span className="prompt__label">Declare atacantes</span>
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
  setBlocks: (m: Map<ObjectId, ObjectId>) => void,
): { node: ReactNode; interaction: Interaction } {
  // One blocker blocks at most one attacker (turn.ts refuses a repeat), but
  // several blockers may gang up on the same attacker — the engine assigns damage
  // in declaration order, so the UI must not forbid what the engine accepts.
  const assign = (blocker: ObjectId, attacker: ObjectId | null) => {
    const next = new Map(blocks);
    if (attacker === null) next.delete(blocker);
    else next.set(blocker, attacker);
    setBlocks(next);
  };
  const nameOf = (objectId: ObjectId) => view.battlefield.find((o) => o.objectId === objectId)?.name ?? `#${objectId}`;

  return {
    interaction: {
      choosable: new Set(p.candidates.map((c) => c.objectId)),
      selected: new Set(blocks.keys()),
      dim: true,
      onCard: undefined,
    },
    node: (
      <div className="prompt">
        <span className="prompt__label">Bloqueadores — chegando: {p.attackers.map((a) => a.name).join(', ')}</span>
        <div className="prompt__slots">
          {p.candidates.map((c) => (
            <div key={c.objectId} className="prompt__slot">
              <span className="prompt__slotnum">{c.name}</span>
              {c.canBlock.map((a) => (
                <button
                  key={a}
                  className={blocks.get(c.objectId) === a ? 'btn--picked' : ''}
                  onClick={() => assign(c.objectId, blocks.get(c.objectId) === a ? null : a)}
                >
                  {nameOf(a)}
                </button>
              ))}
            </div>
          ))}
          {p.candidates.length === 0 && <span className="prompt__idle">nenhum bloqueador possível</span>}
        </div>
        <div className="prompt__actions">
          <button
            className="btn--primary"
            onClick={() =>
              decide({
                kind: 'blockers',
                blockers: [...blocks.entries()].map(([blocker, attacker]) => ({ blocker, attacker })),
              })
            }
          >
            {blocks.size ? `Bloquear com ${blocks.size}` : 'Não bloquear'}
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
            const card = view.zones[HUMAN_SEAT]?.hand.find((c) => !('hidden' in c) && c.objectId === id);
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
