import { tr } from '../i18n';
/**
 * A whole graveyard or exile pile, as a card sheet: newest first, a filter and
 * type chips, the card under the pointer big at the side, and tabs to hop to
 * the other zone or another seat's pile without closing. A card that is a
 * choice right now (cast it from the graveyard, play it from exile) is
 * outlined and a click makes that choice and closes the sheet — the sidebar
 * no longer keeps the top of the graveyard on screen to click. Any other
 * click, and every right-click, opens the card's menu (CardMenu.tsx) — the
 * same one the card gets anywhere else on the table.
 */
import { useState, type MouseEvent } from 'react';
import type { ObjectView, PlayerView, Seat } from '@mtg-runner/engine';
import { CardBox, HiddenBox } from './CardBox';
import { CardSheet, SheetDetail, SheetFilter } from './CardSheet';
import { matchesQuery, matchesType, typeBuckets, type TypeKey } from './cardFilter';
import { usePlateOf } from './frontdoor/seatPlate';
import { artOf } from '../game/setup';
import type { Interaction } from './interaction';

export type PileZone = 'graveyard' | 'exile';

const LABEL: Record<PileZone, string> = { get graveyard() { return tr("Cemitério"); }, get exile() { return tr("Exílio"); } };

export function ZoneOverlay({
  view,
  seat,
  zone,
  seats,
  onPick,
  onClose,
  onHover,
  onCardMenu,
  interaction,
}: {
  view: PlayerView;
  seat: Seat;
  zone: PileZone;
  /** the seats offered as tabs, in table order */
  seats: Seat[];
  onPick: (seat: Seat, zone: PileZone) => void;
  onClose: () => void;
  onHover?: (card: ObjectView) => void;
  onCardMenu?: (card: ObjectView, e: MouseEvent) => void;
  /** the table's current decision, so a pile card that is a choice can be chosen from here */
  interaction?: Interaction;
}) {
  const [query, setQuery] = useState('');
  const [type, setType] = useState<TypeKey | null>(null);
  const [focus, setFocus] = useState<ObjectView | null>(null);
  const plateOf = usePlateOf(view);

  const pile = [...(view.zones[seat]?.[zone] ?? [])].reverse();
  const visible = pile.filter((c): c is ObjectView => !('hidden' in c));
  const hidden = pile.length - visible.length;
  const filtering = query.trim() !== '' || type !== null;
  const shown = pile.filter((c) => ('hidden' in c ? !filtering : matchesQuery(c, query) && matchesType(c, type)));
  const plate = plateOf(seat);

  const openMenu = (card: ObjectView) =>
    onCardMenu
      ? (e: MouseEvent) => {
          e.preventDefault();
          // the backdrop closes the sheet on click; the menu opens over it instead
          e.stopPropagation();
          onCardMenu(card, e);
        }
      : undefined;

  const choose = (card: ObjectView) =>
    interaction?.onCard && interaction.choosable.has(card.objectId)
      ? (e: MouseEvent) => {
          e.stopPropagation();
          interaction.onCard!(card.objectId);
          onClose();
        }
      : undefined;

  const tools = (
    <div className="sheet__tabs" role="tablist" aria-label={tr("Zona")}>
      {(['graveyard', 'exile'] as const).map((z) => (
        <button key={z} type="button" role="tab" aria-selected={z === zone} className={z === zone ? 'is-on' : ''} onClick={() => onPick(seat, z)}>
          {LABEL[z]} <span>{view.zones[seat]?.[z].length ?? 0}</span>
        </button>
      ))}
    </div>
  );

  return (
    <CardSheet
      className="zone-sheet"
      eyebrow={LABEL[zone]}
      title={plate.name}
      count={tr("{0} carta{1}", [pile.length, pile.length === 1 ? '' : 's'])}
      hue={seat}
      art={plate.art}
      tools={tools}
      onClose={onClose}
    >
      <div className={`sheet__main${visible.length > 0 ? '' : ' sheet__main--solo'}`}>
        <div className="sheet__pane">
          <div className="sheet__toolbar">
            <SheetFilter query={query} onQuery={setQuery} buckets={typeBuckets(visible)} type={type} onType={setType} />
            {seats.length > 1 && (
              <div className="sheet__seats" role="tablist" aria-label={tr("Jogador")}>
                {seats.map((s) => {
                  const other = plateOf(s);
                  return (
                    <button
                      key={s}
                      type="button"
                      role="tab"
                      aria-selected={s === seat}
                      data-hue={s}
                      className={`sheet__seat${s === seat ? ' is-on' : ''}${view.players[s]?.lost ? ' is-out' : ''}`}
                      onClick={() => onPick(s, zone)}
                      title={other.name}
                    >
                      <span className="sheet__seat-art" style={other.art ? { backgroundImage: `url("${other.art}")` } : undefined} />
                      <span className="sheet__seat-name">{other.name}</span>
                      <span className="sheet__seat-n">{view.zones[s]?.[zone].length ?? 0}</span>
                    </button>
                  );
                })}
              </div>
            )}
          </div>
          {onCardMenu && visible.length > 0 && <p className="sheet__hint sheet__hint--top">{tr("clique numa carta para mexer nela · a mais recente vem primeiro")}</p>}
          {pile.length === 0 ? (
            <p className="sheet__empty sheet__empty--big">{zone === 'graveyard' ? tr("Nenhuma carta no cemitério") : tr("Nada exilado")}</p>
          ) : (
            <div className="sheet__grid">
              {shown.map((card) =>
                'hidden' in card ? (
                  <div key={card.objectId} className="sheet__cell is-facedown">
                    <HiddenBox layoutId={`overlay-hidden-${card.objectId}`} />
                    <span className="sheet__note">{tr("virada para baixo")}</span>
                  </div>
                ) : (
                  <div
                    key={card.objectId}
                    className={`sheet__cell${onCardMenu || choose(card) ? ' is-hit' : ''}`}
                    onClick={choose(card) ?? openMenu(card)}
                    onContextMenu={openMenu(card)}
                    onMouseEnter={() => setFocus(card)}
                  >
                    <CardBox
                      card={card}
                      def={view.defs[card.oracleId]}
                      art={artOf(card.oracleId, 0, card.printId)}
                      layoutId={`overlay-${card.cardId}`}
                      lazy
                      choosable={!!choose(card)}
                      onHover={onHover ? () => onHover(card) : undefined}
                    />
                    {card.faceDown && (
                      <span className="sheet__note">
                        {card.exiledBy === undefined
                          ? tr("virada para baixo — só você vê")
                          : card.exiledBy === view.viewer
                            ? tr("virada para baixo — você exilou e vê")
                            : tr("virada para baixo — você e {0} veem", [view.players[card.exiledBy]?.name ?? ''])}
                      </span>
                    )}
                    {card.mayPlay && <span className="sheet__note">{tr("pode ser jogada por")}{' '}{view.players[card.mayPlay.seat]?.name}</span>}
                  </div>
                ),
              )}
              {shown.length === 0 && <p className="sheet__empty">{tr("Nada com esse filtro")}{hidden > 0 ? tr(" ({0} virada{1} para baixo)", [hidden, hidden === 1 ? '' : 's']) : ''}</p>}
            </div>
          )}
        </div>
        {visible.length > 0 && (
          <SheetDetail card={focus && visible.some((c) => c.objectId === focus.objectId) ? focus : visible[0]!} view={view} />
        )}
      </div>
    </CardSheet>
  );
}
