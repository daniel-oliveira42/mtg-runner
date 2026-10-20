import { tr } from '../i18n';
import { useLanguage } from '../i18n';
/** History renders archived text; card links use oracle ids frozen into the fact. */
import { Fragment, useEffect, useLayoutEffect, useRef, useState } from 'react';
import type { CardDefinition } from '@mtg-runner/engine';
import type { Fact, FactCard, FactTurn, NarrativeSnapshot } from '../game/narrative';
import { artOf } from '../game/setup';
import type { InspectedCard } from './Board';
import { CardSheet, SheetFilter } from './CardSheet';
import { CardDetail } from './frontdoor/CardDetail';

export function inspectedFromFact(
  card: FactCard,
  defs: Record<string, CardDefinition | undefined>,
): InspectedCard {
  const def = defs[card.oracleId];
  const face = def?.faces[card.faceIndex] ?? def?.faces[0];
  return {
    archived: true,
    def,
    art: artOf(card.oracleId, card.faceIndex, card.printId),
    card: {
      objectId: -1,
      cardId: -1,
      oracleId: card.oracleId,
      ...(card.printId ? { printId: card.printId } : {}),
      name: face?.name ?? card.name,
      owner: 0,
      controller: 0,
      zone: 'exile',
      tapped: false,
      summoningSick: false,
      damage: 0,
      counters: {},
      modifiers: [],
      types: face?.types ?? [],
      subtypes: face?.subtypes ?? [],
      keywords: face?.keywords ?? [],
      power: face?.power ?? null,
      toughness: face?.toughness ?? null,
      manaValue: 0,
      isToken: false,
      scripted: !!face?.script && !face.script.manualOnly,
      attacking: null,
      blocking: [],
      attachedTo: null,
      faceIndex: card.faceIndex,
    },
  };
}

function FactText({
  fact,
  onHoverCard,
}: {
  fact: Fact;
  onHoverCard?: (card: FactCard) => void;
}) {
  const language = useLanguage();
  const localized = fact.translations?.[language] ?? fact;
  const spans = localized.spans?.length ? localized.spans : [{ kind: 'text' as const, text: localized.text }];
  return (
    <>
      {fact.undone && <span className="fact__status">{tr("Desfeito ·")}{' '}</span>}
      {spans.map((span, i) =>
        span.kind === 'card' && onHoverCard ? (
          <button
            key={i}
            type="button"
            className="history__card"
            data-zoom
            onMouseEnter={() => onHoverCard(span.card)}
            onFocus={() => onHoverCard(span.card)}
          >
            {span.text}
          </button>
        ) : (
          <span key={i}>{span.text}</span>
        ),
      )}
      {!!fact.cards?.length && <FactCards cards={fact.cards} onHoverCard={onHoverCard} />}
    </>
  );
}

/** A grouped line's cards ("Ana compra 12 cartas [ver]"), folded until asked for. */
function FactCards({ cards, onHoverCard }: { cards: readonly FactCard[]; onHoverCard?: (card: FactCard) => void }) {
  const [open, setOpen] = useState(false);
  return (
    <>
      {' '}
      <button type="button" className="history__more" aria-expanded={open} onClick={() => setOpen(!open)}>
        [{open ? tr("esconder") : tr("ver")}]
      </button>
      {open && (
        <span className="history__cards" role="list" aria-label={tr("Cartas da linha")}>
          {cards.map((card, i) => (
            <Fragment key={i}>
              {i ? ', ' : ''}
              {onHoverCard ? (
                <button type="button" role="listitem" className="history__card" data-zoom
                  onMouseEnter={() => onHoverCard(card)} onFocus={() => onHoverCard(card)}>
                  {card.name}
                </button>
              ) : <span role="listitem">{card.name}</span>}
            </Fragment>
          ))}
        </span>
      )}
    </>
  );
}

export function FactLines({
  facts,
  onHoverCard,
}: {
  facts: readonly Fact[];
  onHoverCard?: (card: FactCard) => void;
}) {
  return (
    <ol className="history__lines">
      {facts.map((f) => (
        <li
          key={f.id}
          className={`history__line${f.undone ? ' is-undone' : ''}${f.kind === 'playerLost' ? ' is-fall' : ''}${f.kind === 'gameEnded' ? ' is-end' : ''}`}
          data-hue={f.seat ?? undefined}
        >
          <span className="history__dot" aria-hidden />
          <span>
            <FactText fact={f} onHoverCard={onHoverCard} />
          </span>
        </li>
      ))}
    </ol>
  );
}

/** The archived card in the sheet's right pane — a frozen def, never today's board. */
export function FactCardDetail({
  card,
  defs,
  empty = tr("passe o mouse no nome de uma carta"),
}: {
  card: FactCard | null;
  defs: Record<string, CardDefinition>;
  empty?: string;
}) {
  if (!card) {
    return (
      <aside className="deckviewer__detail sheet__detail sheet__detail--empty history__detail">
        <span>{empty}</span>
      </aside>
    );
  }
  const def = defs[card.oracleId];
  const face = def?.faces[card.faceIndex] ?? def?.faces[0];
  return (
    <CardDetail
      className="sheet__detail history__detail"
      def={def}
      name={card.name}
      art={artOf(card.oracleId, card.faceIndex, card.printId)}
      faceIndex={card.faceIndex}
      manual={!!face && !face.types.includes('Land') && (!face.script || !!face.script.manualOnly)}
    />
  );
}

export function turnLabel(t: FactTurn): string {
  return t.number === 0 ? tr("Antes do primeiro turno") : tr("Turno {0}{1}", [t.number, t.name ? ` · ${t.name}` : '']);
}

export function HistorySheet({
  narrative,
  onClose,
  onHoverCard,
}: {
  narrative: NarrativeSnapshot;
  onClose: () => void;
  onHoverCard?: (card: FactCard) => void;
}) {
  const language = useLanguage();
  const [query, setQuery] = useState('');
  const [count, setCount] = useState(20);
  const [focus, setFocus] = useState<FactCard | null>(null);
  const box = useRef<HTMLDivElement>(null);
  const follow = useRef(true);
  const oldHeight = useRef<number | null>(null);
  const q = query.trim().toLocaleLowerCase(language);
  const turns = narrative.turns
    .map((t) => ({
      ...t,
      facts:
        !q || turnLabel(t).toLocaleLowerCase(language).includes(q)
          ? t.facts
          : t.facts.filter((f) => (f.translations?.[language]?.text ?? f.text).toLocaleLowerCase(language).includes(q)),
    }))
    .filter((t) => t.facts.length > 0 || !q);
  const shown = turns.slice(-count);
  useEffect(() => {
    setCount(20);
    follow.current = true;
  }, [query]);
  useLayoutEffect(() => {
    const el = box.current;
    if (!el) return;
    if (oldHeight.current !== null) {
      el.scrollTop += el.scrollHeight - oldHeight.current;
      oldHeight.current = null;
    } else if (follow.current) el.scrollTop = el.scrollHeight;
  }, [narrative, count, query]);

  const hover = (card: FactCard) => {
    setFocus(card);
    onHoverCard?.(card);
  };

  return (
    <CardSheet className="history-sheet" eyebrow={tr("Partida")} title={tr("Histórico da partida")} size="log" onClose={onClose}>
      <div className="history">
        <div className="history__main">
          <div className="history__toolbar">
            <SheetFilter query={query} onQuery={setQuery} placeholder={tr("Procurar no histórico…")} />
          </div>
          <div
            className="history__scroll"
            ref={box}
            onScroll={() => {
              const el = box.current;
              if (el) follow.current = el.scrollHeight - el.scrollTop - el.clientHeight < 24;
            }}
          >
            {turns.length > count && (
              <button
                type="button"
                className="btn-ghost history__earlier"
                onClick={() => {
                  oldHeight.current = box.current?.scrollHeight ?? null;
                  setCount((n) => n + 20);
                }}
              >{tr("Carregar turnos anteriores")}</button>
            )}
            {shown.map((t) => (
              <section key={t.id} className="history__turn" data-hue={t.active ?? undefined}>
                <h3 className="history__head">{turnLabel(t)}</h3>
                <FactLines facts={t.facts} onHoverCard={hover} />
              </section>
            ))}
            {!turns.length && (
              <p className="sheet__empty sheet__empty--big">{q ? tr("Nada com essa busca") : tr("Sem fatos ainda")}</p>
            )}
          </div>
        </div>
        <FactCardDetail card={focus} defs={narrative.defs} />
      </div>
    </CardSheet>
  );
}
