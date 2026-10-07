/** History renders archived text, never resolves names against today's view. */
import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import type { Fact, FactTurn, NarrativeSnapshot } from '../game/narrative';
import { CardSheet, SheetFilter } from './CardSheet';

export function FactLines({ facts }: { facts: readonly Fact[] }) {
  return <ol className="history__lines">
    {facts.map((f) => <li key={f.id}
      className={`history__line${f.undone ? ' is-undone' : ''}${f.kind === 'playerLost' ? ' is-fall' : ''}${f.kind === 'gameEnded' ? ' is-end' : ''}`}
      data-hue={f.seat ?? undefined}>
      <span className="history__dot" aria-hidden />
      <span>{f.undone && <span className="fact__status">Desfeito · </span>}{f.text}</span>
    </li>)}
  </ol>;
}

export function turnLabel(t: FactTurn): string {
  return t.number === 0 ? 'Antes do primeiro turno' : `Turno ${t.number}${t.name ? ` · ${t.name}` : ''}`;
}

export function HistorySheet({ narrative, onClose }: { narrative: NarrativeSnapshot; onClose: () => void }) {
  const [query, setQuery] = useState('');
  const [count, setCount] = useState(20);
  const box = useRef<HTMLDivElement>(null);
  const follow = useRef(true);
  const oldHeight = useRef<number | null>(null);
  const q = query.trim().toLocaleLowerCase('pt-BR');
  const turns = narrative.turns.map((t) => ({ ...t,
    facts: !q || turnLabel(t).toLocaleLowerCase('pt-BR').includes(q) ? t.facts :
      t.facts.filter((f) => f.text.toLocaleLowerCase('pt-BR').includes(q)),
  })).filter((t) => t.facts.length > 0 || !q);
  const shown = turns.slice(-count);
  useEffect(() => { setCount(20); follow.current = true; }, [query]);
  useLayoutEffect(() => {
    const el = box.current;
    if (!el) return;
    if (oldHeight.current !== null) {
      el.scrollTop += el.scrollHeight - oldHeight.current;
      oldHeight.current = null;
    } else if (follow.current) el.scrollTop = el.scrollHeight;
  }, [narrative, count, query]);

  return <CardSheet className="history-sheet" eyebrow="Partida" title="Histórico da partida" size="log" onClose={onClose}>
    <div className="history">
      <div className="history__toolbar"><SheetFilter query={query} onQuery={setQuery} placeholder="Procurar no histórico…" /></div>
      <div className="history__scroll" ref={box} onScroll={() => {
        const el = box.current;
        if (el) follow.current = el.scrollHeight - el.scrollTop - el.clientHeight < 24;
      }}>
        {turns.length > count && <button type="button" className="btn-ghost history__earlier" onClick={() => {
          oldHeight.current = box.current?.scrollHeight ?? null;
          setCount((n) => n + 20);
        }}>Carregar turnos anteriores</button>}
        {shown.map((t) => <section key={t.id} className="history__turn" data-hue={t.active ?? undefined}>
          <h3 className="history__head">{turnLabel(t)}</h3>
          <FactLines facts={t.facts} />
        </section>)}
        {!turns.length && <p className="sheet__empty sheet__empty--big">{q ? 'Nada com essa busca' : 'Sem fatos ainda'}</p>}
      </div>
    </div>
  </CardSheet>;
}
