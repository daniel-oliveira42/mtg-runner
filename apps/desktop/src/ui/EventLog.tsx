import { useEffect, useRef } from 'react';
import type { GameEvent, PlayerView, Seat, Target } from '@mtg-runner/engine';
import { describeEvent } from './format';

export function EventLog({ log, view }: { log: GameEvent[]; view: PlayerView | null }) {
  const box = useRef<HTMLDivElement>(null);
  useEffect(() => {
    box.current?.scrollTo({ top: box.current.scrollHeight });
  }, [log.length]);

  const nameOf = (seat: Seat) => view?.players[seat]?.name ?? `assento ${seat}`;
  const targetName = (t: Target) =>
    t.kind === 'player'
      ? nameOf(t.seat)
      : (view?.battlefield.find((o) => o.objectId === t.objectId)?.name ?? `#${t.objectId}`);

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
