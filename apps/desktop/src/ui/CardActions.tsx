import { tr } from '../i18n';
/**
 * Small manual-kit pieces shared across the table. Every button is a `manual.*`
 * action through the engine (ADR-004/027) — never a free client move. The
 * gestures on one card live in its right-click menu (CardMenu.tsx).
 */
import { expandAssist, MANA_TYPES, type ManaSource, type ObjectView, type PlayerView, type Seat } from '@mtg-runner/engine';
import type { Table } from '../game/useTable';
import { fixedProducePips, manaPoolOf, pipClass, pipGlyph } from './format';

/** The card's own shortcuts (ADR-034), each one a batch of `manual.*` actions. */
export function AssistButtons({ card, view, table }: { card: ObjectView; view: PlayerView; table: Table }) {
  const assists = view.defs[card.oracleId]?.faces[card.faceIndex]?.script?.assists ?? [];
  if (!assists.length || !view.players[table.youSeat]?.manualAllowed) return null;
  return (
    <div className="assists">
      <span className="assists__label">{tr("Atalhos")}</span>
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
      <button disabled={locked} onClick={(e) => (e.stopPropagation(), bump(5))}>
        +5
      </button>
    </span>
  );
}

export function manaButtons(table: Table, view: PlayerView, player: Seat) {
  const you = table.youSeat;
  const locked = choosingTargets(table);
  const pool = manaPoolOf(view, player);
  // the hand-played table has no payment pool: the same buttons move its `mana:*` counters
  const tableMode = view.play === 'table';
  const bump = (pip: (typeof MANA_TYPES)[number], delta: 1 | -1) =>
    table.act(
      tableMode
        ? { type: 'manual.setPlayerCounter', seat: you, player, counter: `mana:${pip}`, count: Math.max(0, (pool[pip] ?? 0) + delta) }
        : { type: 'manual.addMana', seat: you, player, pip, delta },
    );
  const sources = player === you && !tableMode ? (view.players[you]?.manaSources ?? []).filter((s) => !s.debt) : [];
  const nameOf = (src: ManaSource) => view.battlefield.find((c) => c.objectId === src.objectId)?.name ?? `#${src.objectId}`;
  return (
    <span className="mana-btns">
      <span className="mana-btns__pips">
        {MANA_TYPES.map((pip) => (
          <span key={pip} className="mana-btns__row">
            <button
              type="button"
              disabled={locked || !(pool[pip] ?? 0)}
              aria-label={tr("tirar {0}", [pip])}
              onClick={(e) => (e.stopPropagation(), bump(pip, -1))}
            >
              −
            </button>
            <b className={pipClass(pip)} title={pip}>
              {pipGlyph(pip)}
            </b>
            <button type="button" disabled={locked} aria-label={tr("pôr {0}", [pip])} onClick={(e) => (e.stopPropagation(), bump(pip, 1))}>
              +
            </button>
          </span>
        ))}
      </span>
      {sources.length > 0 && (
        <span className="mana-btns__produce">
          {sources.map((src) => {
            const pips = fixedProducePips(src);
            if (!pips) return null;
            return (
              <button
                key={src.objectId}
                type="button"
                disabled={locked}
                title={tr("Produzir de {0}", [nameOf(src)])}
                onClick={(e) => (
                  e.stopPropagation(),
                  table.act({ type: 'manual.produceMana', seat: you, objectId: src.objectId, pips: pips as (typeof MANA_TYPES)[number][] })
                )}
              >
                {nameOf(src)}
              </button>
            );
          })}
        </span>
      )}
    </span>
  );
}
