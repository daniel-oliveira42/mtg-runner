/**
 * The history sheet: the log read one turn at a time (logTurns.ts), each turn
 * headed by whose it was, each line tinted with the seat that acted, the falls
 * and the end of the game set apart. `describeEvent` stays the only source of
 * the words; this only lays them out.
 */
import { useEffect, useRef, useState } from 'react';
import type { GameEvent, ObjectView, PlayerView, Seat, Target } from '@mtg-runner/engine';
import { CardSheet, SheetFilter } from './CardSheet';
import { describeEvent } from './format';
import { eventSeat, logTurns } from './logTurns';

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

function lineKind(e: GameEvent): string {
  if (e.type === 'playerLost') return ' is-fall';
  if (e.type === 'gameEnded') return ' is-end';
  return '';
}

export function HistorySheet({ log, view, onClose }: { log: GameEvent[]; view: PlayerView; onClose: () => void }) {
  const [query, setQuery] = useState('');
  const box = useRef<HTMLDivElement>(null);
  useEffect(() => {
    box.current?.scrollTo({ top: box.current.scrollHeight });
  }, [log.length]);

  const nameOf = (seat: Seat) => view.players[seat]?.name ?? `assento ${seat}`;
  const targetName = (t: Target) => (t.kind === 'player' ? nameOf(t.seat) : objectName(view, t.objectId));
  const q = query.trim().toLowerCase();

  const turns = logTurns(log)
    .map((t) => ({
      ...t,
      lines: t.entries
        .filter(({ event }) => event.type !== 'turnBegan')
        .map(({ i, event }) => ({ i, event, text: describeEvent(event, nameOf, targetName)?.replace(/^=== /, '') ?? null }))
        .filter((l): l is typeof l & { text: string } => l.text !== null && (!q || l.text.toLowerCase().includes(q))),
    }))
    .filter((t) => t.lines.length > 0 || (!q && !!t.turn));

  return (
    <CardSheet className="history-sheet" eyebrow="Partida" title="Histórico" size="log" onClose={onClose}>
      <div className="history">
        <div className="history__toolbar">
          <SheetFilter query={query} onQuery={setQuery} placeholder="Procurar no histórico…" />
        </div>
        <div className="history__scroll" ref={box}>
          {turns.map((t) => (
            <section key={t.entries[0]!.i} className="history__turn" data-hue={t.active ?? undefined}>
              <h3 className="history__head">
                {t.turn === 0 ? (
                  'Antes do primeiro turno'
                ) : t.turn === null ? (
                  'Mais cedo'
                ) : (
                  <>
                    <span className="history__turn-n">Turno {t.turn}</span>
                    {t.active !== null && <span className="history__who">{nameOf(t.active)}</span>}
                  </>
                )}
              </h3>
              <ol className="history__lines">
                {t.lines.map((l) => {
                  const seat = eventSeat(l.event);
                  return (
                    <li key={l.i} className={`history__line${lineKind(l.event)}`} data-hue={seat ?? undefined}>
                      <span className="history__dot" aria-hidden />
                      {l.text}
                    </li>
                  );
                })}
              </ol>
            </section>
          ))}
          {turns.length === 0 && <p className="sheet__empty sheet__empty--big">{q ? 'Nada com essa busca' : 'Sem eventos ainda'}</p>}
        </div>
      </div>
    </CardSheet>
  );
}
