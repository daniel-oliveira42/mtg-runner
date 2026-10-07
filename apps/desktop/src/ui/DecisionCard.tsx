/**
 * The one surface every in-game decision renders in, wherever it is placed
 * (promptPlacement.ts: next to its card, in the "Sua vez" dock, or as a
 * centered modal): what kind of decision it is, the card it is about (name
 * and art), how far along you are, the options, then the actions — secondary
 * ones on the left, the single primary (Enter) on the right. Table chrome,
 * not the ornate frame: a gold hairline and your seat's hue, light enough to
 * sit over the board.
 */
import type { ReactNode } from 'react';
import type { ObjectId, ObjectView, PlayerView, Seat } from '@mtg-runner/engine';
import { artOf } from '../game/setup';
import { usePromptPrimary } from './promptShortcuts';

export function DecisionCard({
  eyebrow,
  title,
  art,
  hue,
  progress,
  compact,
  note,
  actions,
  primary,
  children,
}: {
  eyebrow: ReactNode;
  title: ReactNode;
  /** the source card's illustration */
  art?: string;
  hue?: Seat;
  progress?: ReactNode;
  /** the dock's variant: tighter, no art */
  compact?: boolean;
  /** a quiet line in the footer (keyboard legend, what the default would do) */
  note?: ReactNode;
  /** secondary buttons (cancel, clear) */
  actions?: ReactNode;
  primary?: ReactNode;
  children?: ReactNode;
}) {
  return (
    <div className={`decision${compact ? ' decision--compact' : ''}`} data-hue={hue}>
      <header className="decision__head">
        {art && !compact && <span className="decision__art" style={{ backgroundImage: `url("${art}")` }} aria-hidden />}
        <div className="decision__heading">
          <span className="decision__eyebrow">{eyebrow}</span>
          <h3 className="decision__title">{title}</h3>
        </div>
        {progress !== undefined && <span className="decision__progress">{progress}</span>}
      </header>
      {children && <div className="decision__body">{children}</div>}
      {(note || actions || primary) && (
        <footer className="decision__foot">
          {note && <span className="decision__note">{note}</span>}
          <div className="decision__actions">
            {actions}
            {primary}
          </div>
        </footer>
      )}
    </div>
  );
}

/** The decision's one primary button: gold, labelled with Enter, and Enter runs it. */
export function PrimaryButton({
  onClick,
  disabled = false,
  children,
}: {
  onClick: () => void;
  disabled?: boolean;
  children: ReactNode;
}) {
  usePromptPrimary(onClick, !disabled);
  return (
    <button type="button" className="btn-hero btn-hero--sm" disabled={disabled} onClick={onClick}>
      {children} <kbd>Enter</kbd>
    </button>
  );
}

/** "2/3" with a diamond per pick when the count is small enough to draw. */
export function Progress({ done, total }: { done: number; total: number }) {
  return (
    <>
      {total <= 8 && (
        <span className="sheet__pips" aria-hidden>
          {Array.from({ length: total }, (_, i) => (
            <i key={i} className={i < done ? 'is-on' : ''} />
          ))}
        </span>
      )}
      <span>
        {done}/{total}
      </span>
    </>
  );
}

/** Every card the view lets you see right now, by object id. */
export function findObject(view: PlayerView, id: ObjectId | null | undefined): ObjectView | null {
  if (id === null || id === undefined) return null;
  const hit =
    view.battlefield.find((o) => o.objectId === id) ??
    view.stack.find((s) => s.spell?.objectId === id)?.spell ??
    view.zones
      .flatMap((z) => [...z.hand, ...z.command, ...z.graveyard, ...z.exile])
      .find((o): o is ObjectView => !('hidden' in o) && o.objectId === id);
  return hit ?? null;
}

export function objectArt(view: PlayerView, id: ObjectId | null | undefined): string | undefined {
  const o = findObject(view, id);
  return o ? artOf(o.oracleId, o.faceIndex, o.printId) : undefined;
}
