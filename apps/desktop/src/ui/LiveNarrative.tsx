import { tr } from '../i18n';
import { HorizontalScroll } from './HorizontalScroll';
import { Fragment, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { BookOpen, ChevronDown, ChevronRight, Eye, ScrollText, X } from 'lucide-react';
import type { Seat } from '@mtg-runner/engine';
import type { AwaySummary, FactCard, NarrativeSnapshot } from '../game/narrative';
import { FactLines, turnLabel } from './EventLog';
import { PopoverPanel, usePopover } from './Popover';

export function LiveNarrative({ narrative, youSeat, onHistory, onReveals, onHoverCard, onDismissAway }: {
  narrative: NarrativeSnapshot; youSeat: Seat; onHistory: () => void;
  onReveals?: () => void;
  onHoverCard?: (card: FactCard) => void;
  onDismissAway?: () => void;
}) {
  const pop = usePopover();
  const awayId = narrative.away?.id;
  // back at the tab after a while: the relato opens on what happened meanwhile
  useEffect(() => { if (awayId !== undefined) pop.setOpen(true); }, [awayId]); // eslint-disable-line react-hooks/exhaustive-deps
  const current = narrative.turns.at(-1);
  const summaries = narrative.turns.filter((t) => t.complete && t.number > 0 && t.active !== youSeat).slice(-3);
  const [selected, setSelected] = useState<number | null>(null);
  // A selected recap stays visible when it leaves the three recent tabs.
  const recap = selected === null ? undefined : narrative.turns.find((t) => t.id === selected);
  const showing = recap ?? current;
  const scroll = useRef<HTMLDivElement>(null);
  const follow = useRef(true);
  useLayoutEffect(() => {
    if (scroll.current && follow.current && !recap) scroll.current.scrollTop = scroll.current.scrollHeight;
  }, [current, recap, pop.open]);

  return <div className="live-narrative popover-anchor" ref={pop.ref} data-hue={showing?.active ?? undefined}>
    <button type="button" className="btn-ghost live-narrative__trigger" aria-label={tr("Relato da partida")}
      aria-haspopup="dialog" aria-expanded={pop.open} title={tr("Relato da partida e resumos dos turnos")}
      onClick={pop.toggle}>
      <BookOpen size={16} aria-hidden="true" /><span>{tr("Relato")}</span>
      <ChevronDown size={12} aria-hidden="true" className="live-narrative__caret" />
    </button>
    <PopoverPanel pop={pop} className="live-narrative__panel" label={tr("Relato da partida")}>
      <div className="live-narrative__head">
        <strong>{tr("Relato da partida")}</strong>
        <button type="button" className="btn-ghost" aria-label={tr("Fechar relato")} title={tr("Fechar (Esc)")}
          onClick={() => pop.setOpen(false)}><X size={16} aria-hidden="true" /></button>
      </div>
      {narrative.away && <AwayBlock away={narrative.away} onHoverCard={onHoverCard} onDismiss={onDismissAway} />}
      <div className="live-narrative__turn">{showing ? turnLabel(showing) : tr("Aguardando a partida")}</div>
      {recap ? <button type="button" className="btn-ghost live-narrative__return" onClick={() => {
        setSelected(null); follow.current = true;
      }}>{tr("Voltar ao relato ao vivo")}</button> : <span className="live-narrative__mode">{tr("Ao vivo")}</span>}
      <div className="live-narrative__scroll" ref={scroll} onScroll={() => {
        const el = scroll.current;
        if (el) follow.current = el.scrollHeight - el.scrollTop - el.clientHeight < 24;
      }}>
        {showing?.facts.length ? <FactLines facts={showing.facts} onHoverCard={onHoverCard} /> :
          <p className="live-narrative__empty">{tr("Sem fatos neste turno")}</p>}
      </div>
      {!!summaries.length && <HorizontalScroll label={tr("Resumos dos turnos alheios")}><div className="live-narrative__summaries" aria-label={tr("Resumos dos turnos alheios")}>
        <span>{tr("Resumo do turno")}</span>
        {summaries.map((t) => <button type="button" key={t.id} className="btn-ghost" data-hue={t.active ?? undefined}
          aria-pressed={recap?.id === t.id} onClick={() => { setSelected(t.id); follow.current = false; }}>
          {turnLabel(t)}
        </button>)}
      </div></HorizontalScroll>}
      <button className="live-narrative__history" type="button" onClick={() => {
        pop.setOpen(false); onHistory();
      }}>
        <ScrollText size={18} aria-hidden="true" className="live-narrative__history-icon" />
        <span className="live-narrative__history-text">
          <strong>{tr("Histórico da partida")}</strong>
          <small>{tr("todos os turnos, desde o começo")}</small>
        </span>
        <ChevronRight size={16} aria-hidden="true" />
      </button>
      {onReveals && (
        <button className="live-narrative__history" type="button" onClick={() => {
          pop.setOpen(false); onReveals();
        }}>
          <Eye size={18} aria-hidden="true" className="live-narrative__history-icon" />
          <span className="live-narrative__history-text">
            <strong>{tr("Revelações")}</strong>
            <small>{tr("cartas reveladas e quem as mostrou")}</small>
          </span>
          <ChevronRight size={16} aria-hidden="true" />
        </button>
      )}
    </PopoverPanel>
  </div>;
}

function AwayBlock({ away, onHoverCard, onDismiss }: {
  away: AwaySummary; onHoverCard?: (card: FactCard) => void; onDismiss?: () => void;
}) {
  const card = (c: FactCard, i: number) => <Fragment key={i}>{i ? ', ' : ''}{onHoverCard
    ? <button type="button" className="history__card" data-zoom onMouseEnter={() => onHoverCard(c)} onFocus={() => onHoverCard(c)}>{c.name}</button>
    : c.name}</Fragment>;
  return <section className="live-narrative__away" aria-label={tr("Enquanto você estava fora")}>
    <div className="live-narrative__away-head">
      <strong>{tr("Enquanto você estava fora")}</strong>
      {onDismiss && <button type="button" className="btn-ghost" aria-label={tr("Fechar resumo")} title={tr("Fechar resumo")}
        onClick={onDismiss}><X size={14} aria-hidden="true" /></button>}
    </div>
    {!!away.turns.length && <p>{tr("Turnos: {0}", [away.turns.map((t) => `${t.number} · ${t.name}`).join(', ')])}</p>}
    <ul>
      {away.seats.map((s) => <li key={s.seat} data-hue={s.seat}>
        <b>{s.name}</b>
        {s.lifeBefore !== s.lifeAfter && <span>{' — '}{tr("vida {0} → {1}", [s.lifeBefore, s.lifeAfter])}</span>}
        {(s.played.length > 0 || s.hidden > 0) && <span>
          {s.lifeBefore !== s.lifeAfter ? '; ' : ' — '}{tr("pôs no campo: ")}{s.played.map(card)}
          {s.hidden > 0 && `${s.played.length ? ', ' : ''}${tr("{0} sem nome visível", [s.hidden])}`}
        </span>}
      </li>)}
    </ul>
  </section>;
}
