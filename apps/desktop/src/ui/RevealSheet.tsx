import { tr } from '../i18n';
/**
 * Every reveal this seat saw, one moment at a time, newest first: who showed
 * what, from where, to whom and when — with the cards themselves, so a hand
 * shown three turns ago can still be read after its end-of-turn grant expired.
 * Built from the seat's own narrative (revealLog.ts): never more than this
 * observer was shown. A reveal to another seat keeps its card backs.
 */
import { useMemo, useState, type CSSProperties } from 'react';
import { Eye } from 'lucide-react';
import type { Seat } from '@mtg-runner/engine';
import type { FactCard, FactReveal, NarrativeSnapshot } from '../game/narrative';
import { artOf } from '../game/setup';
import { CardSheet, SheetFilter } from './CardSheet';
import { FactCardDetail } from './EventLog';
import { Icon } from './Icon';
import { filterMoments, revealCardCount, revealMoments, revealSeats, revealZoneLabel, type RevealMoment } from './revealLog';

/** Thumbnails a moment shows before the rest fold into "+N". */
const MAX_BACKS = 10;

function toLabel(reveal: FactReveal, youSeat: Seat, nameOf: (seat: Seat) => string): string {
  if (reveal.to === 'all') return tr("para a mesa");
  return tr("para {0}", [reveal.to.map((s) => (s === youSeat ? tr("você") : nameOf(s))).join(', ')]);
}

function Moment({
  moment,
  index,
  current,
  youSeat,
  nameOf,
  focus,
  match,
  onFocus,
}: {
  moment: RevealMoment;
  index: number;
  current: number | null;
  youSeat: Seat;
  nameOf: (seat: Seat) => string;
  focus: FactCard | null;
  /** the search, folded: cards it does not name step back */
  match: string;
  onFocus: (card: FactCard) => void;
}) {
  const { reveal, turn } = moment;
  const named = !!match && reveal.cards.some((c) => c.name.toLocaleLowerCase('pt-BR').includes(match));
  const zone = revealZoneLabel(reveal);
  const live = reveal.until === 'endOfTurn' && turn.number === current;
  const backs = Math.min(reveal.hidden, MAX_BACKS);
  return (
    <article className="reveal-moment" data-hue={reveal.by} style={{ '--i': Math.min(index, 8) } as CSSProperties}>
      <header className="reveal-moment__head">
        <span className="reveal-moment__who">{reveal.by === youSeat ? tr("Você") : nameOf(reveal.by)}</span>
        <span className="reveal-moment__verb">{reveal.wholeHand ? tr("revelou a mão") : tr("revelou")}</span>
        {live && (
          <span className="reveal-moment__live" title={tr("a revelação vale até o fim deste turno")}>{tr("à mostra")}</span>
        )}
        <span className="reveal-moment__turn">{turn.number === 0 ? tr("Antes do 1º turno") : tr("Turno {0}", [turn.number])}</span>
      </header>
      <div className="reveal-moment__meta">
        {zone && <span>{zone}</span>}
        <span>{toLabel(reveal, youSeat, nameOf)}</span>
        <span>{reveal.cards.length + reveal.hidden === 1 ? tr("1 carta") : tr("{0} cartas", [reveal.cards.length + reveal.hidden])}</span>
      </div>
      <ul className="reveal-moment__cards">
        {reveal.cards.map((card, j) => {
          const art = artOf(card.oracleId, card.faceIndex, card.printId);
          const on = focus === card;
          return (
            <li key={j} style={{ '--j': j } as CSSProperties}>
              <button
                type="button"
                className={`reveal-card${on ? ' is-on' : ''}${named && !card.name.toLocaleLowerCase('pt-BR').includes(match) ? ' is-dim' : ''}`}
                title={card.name}
                aria-label={card.name}
                data-zoom
                onMouseEnter={() => onFocus(card)}
                onFocus={() => onFocus(card)}
                onClick={() => onFocus(card)}
              >
                {art ? <img src={art} alt="" draggable={false} loading="lazy" /> : <span className="reveal-card__name">{card.name}</span>}
              </button>
            </li>
          );
        })}
        {Array.from({ length: backs }, (_, j) => (
          <li key={`h${j}`} style={{ '--j': reveal.cards.length + j } as CSSProperties}>
            <span className="reveal-card is-hidden" title={tr("você não viu esta carta")}>
              <img src="/card-back.jpg" alt="" draggable={false} />
            </span>
          </li>
        ))}
        {reveal.hidden > backs && <li className="reveal-moment__more">+{reveal.hidden - backs}</li>}
      </ul>
    </article>
  );
}

export function RevealSheet({
  narrative,
  youSeat,
  nameOf,
  initialSeat = null,
  onClose,
  onHoverCard,
}: {
  narrative: NarrativeSnapshot;
  youSeat: Seat;
  nameOf: (seat: Seat) => string;
  /** open already filtered to one seat's reveals */
  initialSeat?: Seat | null;
  onClose: () => void;
  onHoverCard?: (card: FactCard) => void;
}) {
  const [query, setQuery] = useState('');
  const [seat, setSeat] = useState<Seat | null>(initialSeat);
  const [focus, setFocus] = useState<FactCard | null>(null);
  const moments = useMemo(() => revealMoments(narrative), [narrative]);
  const seats = useMemo(() => revealSeats(moments), [moments]);
  const shown = filterMoments(moments, { seat, query });
  const current = narrative.turns.at(-1)?.number ?? null;
  const match = query.trim().toLocaleLowerCase('pt-BR');
  // the newest card (or the newest one the search names) speaks first until the pointer picks another
  const named = match ? shown.flatMap((m) => m.reveal.cards).find((c) => c.name.toLocaleLowerCase('pt-BR').includes(match)) : undefined;
  const detail = focus ?? named ?? shown[0]?.reveal.cards[0] ?? null;

  const pick = (card: FactCard) => {
    setFocus(card);
    onHoverCard?.(card);
  };

  return (
    <CardSheet
      className="history-sheet reveal-sheet"
      eyebrow={tr("Partida")}
      title={tr("Revelações")}
      count={revealCardCount(moments) || undefined}
      size="log"
      onClose={onClose}
    >
      <div className="history">
        <div className="history__main">
          <div className="history__toolbar reveal-sheet__toolbar">
            {seats.length > 1 && (
              <div className="sheet__chips" role="group" aria-label={tr("quem revelou")}>
                <button type="button" className={`sheet__chip${seat === null ? ' is-on' : ''}`} onClick={() => setSeat(null)}>{tr("Todos")}<span>{revealCardCount(moments)}</span>
                </button>
                {seats.map((s) => (
                  <button
                    key={s.seat}
                    type="button"
                    data-hue={s.seat}
                    className={`sheet__chip reveal-sheet__seat${seat === s.seat ? ' is-on' : ''}`}
                    onClick={() => setSeat((was) => (was === s.seat ? null : s.seat))}
                  >
                    {s.seat === youSeat ? tr("Você") : nameOf(s.seat)} <span>{s.cards}</span>
                  </button>
                ))}
              </div>
            )}
            <SheetFilter query={query} onQuery={setQuery} placeholder={tr("Procurar carta revelada…")} />
          </div>
          <div className="history__scroll reveal-sheet__scroll">
            {shown.map((m, i) => (
              <Moment
                key={m.id}
                moment={m}
                index={i}
                current={current}
                youSeat={youSeat}
                nameOf={nameOf}
                focus={detail}
                match={match}
                onFocus={pick}
              />
            ))}
            {!shown.length && (
              <div className="reveal-sheet__empty">
                <Icon icon={Eye} size={28} />
                <p>{moments.length ? tr("Nada com essa busca") : tr("Nenhuma carta revelada ainda")}</p>
                {!moments.length && <small>{tr("o que alguém mostrar à mesa fica guardado aqui até o fim da sessão")}</small>}
              </div>
            )}
          </div>
        </div>
        <FactCardDetail card={detail} defs={narrative.defs} empty={tr("passe o mouse numa carta")} />
      </div>
    </CardSheet>
  );
}
