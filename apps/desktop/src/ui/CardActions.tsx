import { tr } from '../i18n';
/**
 * Small manual-kit pieces shared across the table. Every button is a `manual.*`
 * action through the engine (ADR-004/027) — never a free client move. The
 * gestures on one card live in its right-click menu (CardMenu.tsx).
 */
import { expandAssist, MANA_TYPES, type ManaSource, type ObjectView, type PlayerView, type Seat } from '@mtg-runner/engine';
import type { Table } from '../game/useTable';
import { fixedProducePips, manaPoolOf, pipClass, pipGlyph } from './format';
import { useEffect, useRef, useState } from 'react';
import { EditableNumber } from './EditableNumber';
import { useLifePreview } from './lifePreviewStore';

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
  return <LifeButtons key={player} table={table} value={view.players[player]!.life} player={player} />;
}

function LifeButtons({ table, value, player }: { table: Table; value: number; player: Seat }) {
  const locked = choosingTargets(table);
  const preview = useLifePreview(table.lifePreviewStore, player);
  const bump = (delta: number) => table.adjustLife(player, delta);
  return (
    <span className="life-btns">
      <EditableNumber value={preview ?? value} label={tr("vida de {0}", [player])} disabled={locked}
        onCommit={(life) => table.setLife(player, life)} />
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
        ? { type: 'manual.adjustPlayerCounter', seat: you, player, counter: `mana:${pip}`, delta }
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
            <span className={pipClass(pip)} title={pip}>{pipGlyph(pip)}
              <EditableNumber value={pool[pip] ?? 0} min={0} label={tr("mana {0}", [pip])} disabled={locked}
                onCommit={(count) => table.act({ type: 'manual.setMana', seat: you, player, pip, count })} />
            </span>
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
