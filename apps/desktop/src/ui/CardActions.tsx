/**
 * Small manual-kit pieces shared across the table. Every button is a `manual.*`
 * action through the engine (ADR-004/027) — never a free client move. The
 * gestures on one card live in its right-click menu (CardMenu.tsx).
 */
import { expandAssist, type ObjectView, type PlayerView, type Seat } from '@mtg-runner/engine';
import type { Table } from '../game/useTable';

/** The card's own shortcuts (ADR-034), each one a batch of `manual.*` actions. */
export function AssistButtons({ card, view, table }: { card: ObjectView; view: PlayerView; table: Table }) {
  const assists = view.defs[card.oracleId]?.faces[card.faceIndex]?.script?.assists ?? [];
  if (!assists.length || !view.players[table.youSeat]?.manualAllowed) return null;
  return (
    <div className="assists">
      <span className="assists__label">Atalhos</span>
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
