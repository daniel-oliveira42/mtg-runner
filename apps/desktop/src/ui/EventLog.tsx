import { useEffect, useRef } from 'react';
import type { GameEvent, ObjectView, PlayerView, Seat, Target } from '@mtg-runner/engine';
import { describeEvent } from './format';

function objectName(view: PlayerView | null, objectId: number): string {
  if (!view) return `#${objectId}`;
  const visible = (o: ObjectView | { hidden: true } | null | undefined): o is ObjectView => !!o && !('hidden' in o);
  const everywhere = [
    ...view.battlefield,
    ...view.stack.map((s) => s.spell),
    ...view.zones.flatMap((z) => [...z.graveyard, ...z.command, ...z.exile, ...z.hand]),
  ];
  const hit = everywhere.find((o) => visible(o) && o.objectId === objectId);
  return visible(hit) ? hit.name : `#${objectId}`;
}

export function EventLog({ log, view }: { log: GameEvent[]; view: PlayerView | null }) {
  const box = useRef<HTMLDivElement>(null);
  useEffect(() => {
    box.current?.scrollTo({ top: box.current.scrollHeight });
  }, [log.length]);

  const nameOf = (seat: Seat) => view?.players[seat]?.name ?? `assento ${seat}`;
  const targetName = (t: Target) => (t.kind === 'player' ? nameOf(t.seat) : objectName(view, t.objectId));

  const lines = log.map((e, i) => ({ i, text: describeEvent(e, nameOf, targetName) })).filter((l) => l.text !== null);

  return (
    <div className="log" ref={box}>
      {lines.map((l) => (
        <div key={l.i} className={l.text!.startsWith('—') || l.text!.startsWith('===') ? 'log__mark' : 'log__line'}>
          {l.text}
        </div>
      ))}
      {lines.length === 0 && <div className="log__line log__line--muted">sem eventos ainda</div>}
    </div>
  );
}
