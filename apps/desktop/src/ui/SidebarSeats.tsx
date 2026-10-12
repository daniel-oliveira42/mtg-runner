/**
 * The seats in the sidebar, kept small so the inspector above keeps the room.
 *
 * Yours is the one whole card: your commander with its art (castable from
 * here, like any card on the table), its tax with −/+ (CR 903.8) and the
 * commander damage it has dealt. Every opponent is one compact row: who, their
 * commander's name (hover it for the card in the inspector), its current tax
 * and damage dealt, and chips for library, graveyard, exile and what they
 * revealed.
 *
 * The library chip opens your private manual look when available, and stays
 * a count for opponents. It is also where a card put into a library flies
 * (ImpactLayer.tsx); it wiggles while that library is shuffled. Graveyard and exile open the whole pile
 * (ZoneOverlay.tsx). A chip lights up
 * when a card inside is a choice right now — casting from the graveyard, a
 * card someone may play from exile — since nothing of those piles stays on
 * screen to light up itself. "Rev" unfolds the revealed cards right under the
 * row: a floating panel would be clipped by the sidebar's scroll.
 *
 * All of it folds into one accordion ("Zonas") so the inspector can have the
 * sidebar when you are reading a card. Folded, its header still carries what
 * must not be missed: your tax, how many cards were revealed, and a glow when
 * something inside is a choice right now. The choice sticks in localStorage.
 * At its foot, "Revelações" opens the archive of everything shown this
 * session (RevealSheet.tsx); a reveal's cards gather there (ImpactLayer.tsx).
 */
import { useState, type ReactNode } from 'react';
import type { CardId, ObjectView, PlayerView, Seat } from '@mtg-runner/engine';
import { ChevronDown, Eye, Minus, Plus } from 'lucide-react';
import { artOf } from '../game/setup';
import { CardBox } from './CardBox';
import { cardProps, type InspectedCard, type ZoneProps } from './Board';
import { commanderSlots, revealedCards, WHERE_LABEL, type CommanderSlot } from './commandZone';
import { Icon } from './Icon';
import type { Interaction } from './interaction';

type SeatProps = Omit<ZoneProps, 'hiddenLayoutId'> & {
  /** this seat's library is being shuffled right now: the event being animated */
  shuffling?: boolean;
};

function inspect(view: PlayerView, card: ObjectView, onHoverCard?: (info: InspectedCard) => void) {
  return onHoverCard ? () => onHoverCard({ card, def: view.defs[card.oracleId], art: artOf(card.oracleId, card.faceIndex, card.printId) }) : undefined;
}

function PileChips({
  view,
  seat,
  interaction,
  onOpenZone,
  shuffling,
  revealed,
  onToggleRevealed,
  onDraw,
  onLookLibrary,
}: SeatProps & { revealed?: number; onToggleRevealed?: () => void; onDraw?: () => void; onLookLibrary?: () => void }) {
  const z = view.zones[seat]!;
  const library = view.players[seat]?.librarySize ?? 0;
  const chip = (zone: 'graveyard' | 'exile', label: string, title: string) => {
    const pile = z[zone];
    const live = pile.some((c) => interaction.choosable.has(c.objectId));
    return (
      <button
        type="button"
        className={`seatchip${pile.length === 0 ? ' is-empty' : ''}${live ? ' is-live' : ''}`}
        title={live ? `${title} — tem carta que você pode usar agora` : title}
        data-zone={zone}
        data-zone-seat={seat}
        onClick={() => onOpenZone?.(seat, zone)}
      >
        {label} <b>{pile.length}</b>
      </button>
    );
  };
  return (
    <span className="seatchips">
      {onLookLibrary ? <button
        type="button"
        className={`seatchip${library === 0 ? ' is-empty' : ''}${shuffling ? ' is-shuffling' : ''}`}
        title={`Olhar seu grimório: ${library} carta(s)`}
        data-zone="library"
        data-zone-seat={seat}
        onClick={onLookLibrary}
      >
        Grim <b>{library}</b>
      </button> : <span
        className={`seatchip is-static${library === 0 ? ' is-empty' : ''}${shuffling ? ' is-shuffling' : ''}`}
        title={`grimório: ${library} carta(s)`}
        data-zone="library"
        data-zone-seat={seat}
      >
        Grim <b>{library}</b>
      </span>}
      {onDraw && (
        <button type="button" className="seatchip seatchip--draw" title="Comprar 1 carta do grimório" disabled={library === 0} onClick={onDraw}>
          Comprar 1
        </button>
      )}
      {chip('graveyard', 'Cem', 'cemitério')}
      {chip('exile', 'Exí', 'exílio')}
      {!!revealed && (
        <button type="button" className="seatchip is-reveal" title="cartas reveladas" data-reveal-seat={seat} onClick={onToggleRevealed}>
          Rev <b>{revealed}</b>
        </button>
      )}
    </span>
  );
}

function Dealt({ slot }: { slot: CommanderSlot }) {
  if (slot.dealt.length === 0) return null;
  return (
    <span className="cmd-dealt" title="dano de comandante causado (21 é letal — CR 903.10a)">
      {slot.dealt.map((d) => (
        <b key={d.seat} data-hue={d.seat} className={d.lethal ? 'is-lethal' : undefined} title={`${d.damage} de ${slot.name} em ${d.name}`}>
          {d.name.split(' ')[0]} {d.damage}
        </b>
      ))}
    </span>
  );
}

function RevealedList({ view, seat, onHoverCard, onCardMenu }: SeatProps) {
  const cards = revealedCards(view, seat);
  if (cards.length === 0) return null;
  return (
    <ul className="seat-revealed">
      {cards.map(({ card, where }) => (
        <li
          key={card.objectId}
          onMouseEnter={inspect(view, card, onHoverCard)}
          onContextMenu={
            onCardMenu
              ? (e) => {
                  e.preventDefault();
                  onCardMenu(card, e);
                }
              : undefined
          }
        >
          <span>{card.name}</span>
          <em>{where}</em>
        </li>
      ))}
    </ul>
  );
}

export function YourCommand({
  onSetCasts,
  onDraw,
  onLookLibrary,
  fallbackArt,
  ...props
}: SeatProps & {
  /** your remembered commander art, for a commander out of sight */
  fallbackArt?: string;
  /** set when manual actions are on */
  onSetCasts?: (cardId: CardId, count: number) => void;
  /** the hand-played table: draw one card, next to the library */
  onDraw?: () => void;
  onLookLibrary?: () => void;
}) {
  const { view, seat, interaction, layoutIdFor, onHoverCard, blockDrag, attackDrag, onCardMenu, batchSelect, onToggleBatch } = props;
  const p = view.players[seat];
  const [showRevealed, setShowRevealed] = useState(false);
  if (!p || !view.zones[seat]) return null;
  const revealed = revealedCards(view, seat).length;

  return (
    <section className="cmdzone" data-hue={seat} data-zone="command" data-zone-seat={seat} aria-label="sua zona de comando">
      <header className="cmdzone__head">
        <span className="cmdzone__who">{p.name}</span>
        <PileChips {...props} revealed={revealed} onToggleRevealed={() => setShowRevealed((v) => !v)} onDraw={onDraw} onLookLibrary={onLookLibrary} />
      </header>
      {showRevealed && <RevealedList {...props} />}

      {commanderSlots(view, seat).map((slot) => {
        const o = slot.object;
        const art = o ? artOf(o.oracleId, o.faceIndex, o.printId) : fallbackArt;
        return (
          <div key={slot.cardId} className="cmdzone__slot">
            {o && slot.where === 'command' ? (
              <div className="cmdzone__card">
                <CardBox {...cardProps(o, view, interaction, layoutIdFor(o), onHoverCard, blockDrag, attackDrag, onCardMenu, batchSelect, onToggleBatch)} />
              </div>
            ) : (
              <div
                className="cmdzone__away"
                style={art ? { backgroundImage: `url("${art}")` } : undefined}
                onMouseEnter={o ? inspect(view, o, onHoverCard) : undefined}
                onContextMenu={
                  o && onCardMenu
                    ? (e) => {
                        e.preventDefault();
                        onCardMenu(o, e);
                      }
                    : undefined
                }
              />
            )}
            <div className="cmdzone__info">
              <span className="cmdzone__name" title={slot.name}>{slot.name}</span>
              <span className="cmdzone__where">{slot.where ? WHERE_LABEL[slot.where] : 'fora de vista'}</span>
              <span
                className={`cmdzone__tax${slot.tax === 0 ? ' is-zero' : ''}`}
                title={`taxa de comandante: custa ${slot.tax} a mais vindo da zona de comando — conjurado ${slot.casts}× de lá (CR 903.8)`}
              >
                <span className="cmdzone__tax-label">Taxa</span>
                <b>+{slot.tax}</b>
                {onSetCasts && (
                  <span className="cmdzone__tax-step">
                    <button type="button" aria-label="diminuir a taxa" disabled={slot.casts === 0} onClick={() => onSetCasts(slot.cardId, slot.casts - 1)}>
                      <Icon icon={Minus} size={11} />
                    </button>
                    <button type="button" aria-label="aumentar a taxa" onClick={() => onSetCasts(slot.cardId, slot.casts + 1)}>
                      <Icon icon={Plus} size={11} />
                    </button>
                  </span>
                )}
              </span>
              <Dealt slot={slot} />
            </div>
          </div>
        );
      })}
    </section>
  );
}

export function OpponentRow(props: SeatProps) {
  const { view, seat, onHoverCard } = props;
  const p = view.players[seat];
  const [showRevealed, setShowRevealed] = useState(false);
  if (!p || !view.zones[seat]) return null;
  const slots = commanderSlots(view, seat);
  const revealed = revealedCards(view, seat).length;

  return (
    <section className={`seatrow${p.lost ? ' is-out' : ''}`} data-hue={seat} data-zone="command" data-zone-seat={seat} aria-label={`zonas de ${p.name}`}>
      <div className="seatrow__line">
        <i className="seatrow__dot" />
        <span className="seatrow__who">{p.name}</span>
        <PileChips {...props} revealed={revealed} onToggleRevealed={() => setShowRevealed((v) => !v)} />
      </div>
      {slots.map((slot) => (
        <div key={slot.cardId} className="seatrow__cmd">
          <span
            className="seatrow__cmd-name"
            title={`${slot.name} — ${slot.where ? WHERE_LABEL[slot.where] : 'fora de vista'}`}
            onMouseEnter={slot.object ? inspect(view, slot.object, onHoverCard) : undefined}
          >
            {slot.object ? slot.name : 'comandante'}
          </span>
          <b className={`seatrow__tax${slot.tax === 0 ? ' is-zero' : ''}`} title={`taxa de comandante: +${slot.tax} (conjurado ${slot.casts}×)`}>
            +{slot.tax}
          </b>
          <Dealt slot={slot} />
        </div>
      ))}
      {showRevealed && <RevealedList {...props} />}
    </section>
  );
}

const ZONES_OPEN_KEY = 'mesao.sidebarZones';

function zonesOpenStored(): boolean {
  try {
    return localStorage.getItem(ZONES_OPEN_KEY) !== '0';
  } catch {
    return true;
  }
}

function storeZonesOpen(open: boolean): void {
  try {
    localStorage.setItem(ZONES_OPEN_KEY, open ? '1' : '0');
  } catch {
    /* private mode */
  }
}

/** Something in these seats' command zones, graveyards or exiles is a choice right now. */
function seatsLive(view: PlayerView, seats: Seat[], interaction: Interaction): boolean {
  return seats.some((seat) => {
    const z = view.zones[seat];
    return !!z && [...z.command, ...z.graveyard, ...z.exile].some((c) => interaction.choosable.has(c.objectId));
  });
}

export function SeatsAccordion({
  view,
  youSeat,
  seats,
  interaction,
  children,
  revealHistory = 0,
  onOpenReveals,
}: {
  view: PlayerView;
  youSeat: Seat;
  /** every seat listed inside, yours first */
  seats: Seat[];
  interaction: Interaction;
  children: ReactNode;
  /** cards revealed to this seat this session (RevealSheet) — the archive button's badge */
  revealHistory?: number;
  onOpenReveals?: () => void;
}) {
  const [open, setOpen] = useState(zonesOpenStored);
  const toggle = () =>
    setOpen((was) => {
      storeZonesOpen(!was);
      return !was;
    });
  const tax = commanderSlots(view, youSeat).map((s) => `+${s.tax}`).join(' / ');
  const revealed = seats.reduce((n, seat) => n + revealedCards(view, seat).length, 0);
  const live = seatsLive(view, seats, interaction);

  return (
    <section className={`zones-acc${open ? ' is-open' : ''}`}>
      <button
        type="button"
        className={`zones-acc__head${live ? ' is-live' : ''}`}
        aria-expanded={open}
        onClick={toggle}
        title={open ? 'recolher as zonas' : live ? 'mostrar as zonas — tem carta que você pode usar agora' : 'mostrar as zonas'}
      >
        <span className="zones-acc__title">Zonas</span>
        {!open && tax && (
          <span className="zones-acc__pill" title="sua taxa de comandante">
            Taxa <b>{tax}</b>
          </span>
        )}
        {!open && revealed > 0 && (
          <span className="zones-acc__pill" title="cartas reveladas na mesa">
            Rev <b>{revealed}</b>
          </span>
        )}
        {!open && live && <i className="zones-acc__live" aria-label="tem carta que você pode usar agora" />}
        <Icon icon={ChevronDown} size={13} />
      </button>
      {open && (
        <div className="cmdzones">
          {children}
          {onOpenReveals && (
            <button
              type="button"
              className={`zones-acc__reveals${revealHistory > 0 ? ' has-some' : ''}`}
              onClick={onOpenReveals}
              title="cartas reveladas nesta sessão, quem as mostrou e para quem"
              data-reveal-archive
            >
              <Icon icon={Eye} size={13} />
              <span>Revelações</span>
              {revealHistory > 0 && <b key={revealHistory}>{revealHistory}</b>}
            </button>
          )}
        </div>
      )}
    </section>
  );
}
