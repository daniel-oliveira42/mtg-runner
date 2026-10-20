import { tr } from '../../i18n';
/**
 * A deck as a commander card: illustration, name, colour identity and how
 * much of it the engine automates. Used by the solo picker and the online
 * waiting room. The tile itself selects; "Ver deck" opens the viewer and
 * never selects.
 */
import type { Color, Seat } from '@mtg-runner/engine';
import { Eye } from 'lucide-react';
import type { DeckCard } from '../../game/deckGallery';
import { pipClass, pipGlyph } from '../format';
import { Icon } from '../Icon';

export function ColorPips({ colors }: { colors: Color[] }) {
  if (colors.length === 0) return <span className="color-pips"><span className={pipClass('C')}>C</span></span>;
  return (
    <span className="color-pips">
      {colors.map((c) => (
        <span key={c} className={pipClass(c)}>
          {pipGlyph(c)}
        </span>
      ))}
    </span>
  );
}

export function DeckTile({
  card,
  selected = false,
  hue,
  taken,
  disabled = false,
  onSelect,
  onHover,
  onView,
  scripted = true,
}: {
  card: DeckCard;
  selected?: boolean;
  /** the seat this tile is picked for — colours the selection */
  hue?: Seat;
  /** somebody else's pick: dimmed, with their seat's chip */
  taken?: { hue?: Seat; label: string };
  disabled?: boolean;
  onSelect?: () => void;
  onHover?: (hovering: boolean) => void;
  onView?: () => void;
  /** the automated table's count of scripted cards; the hand-played table shows the deck size */
  scripted?: boolean;
}) {
  const classes = ['decktile', selected && 'is-selected', taken && 'is-taken', disabled && 'is-disabled'].filter(Boolean).join(' ');
  return (
    <div className={classes} data-hue={hue}>
      <button
        type="button"
        className="decktile__main"
        onClick={onSelect}
        disabled={disabled || !!taken}
        aria-pressed={selected}
        onMouseEnter={() => onHover?.(true)}
        onMouseLeave={() => onHover?.(false)}
        onFocus={() => onHover?.(true)}
        onBlur={() => onHover?.(false)}
      >
        <span className="decktile__art" style={card.heroArt ? { backgroundImage: `url("${card.heroArt}")` } : undefined} />
        <span className="decktile__shade" />
        <span className="decktile__sheen" />
        <span className="decktile__body">
          <span className="decktile__name">{card.name}</span>
          <span className="decktile__meta">
            <ColorPips colors={card.colorIdentity} />
            <span className="decktile__stats">{scripted ? `${card.stats.scripted} ${tr("scriptadas")}` : tr("{0} cartas", [card.stats.total])}</span>
          </span>
        </span>
      </button>
      {taken ? (
        <span className="decktile__chip" data-hue={taken.hue}>
          {taken.label}
        </span>
      ) : null}
      {onView ? (
        <button type="button" className="decktile__view" onClick={onView} title={tr("Ver as cartas do deck")}>
          <Icon icon={Eye} size={13} />
          <span>{tr("Ver deck")}</span>
        </button>
      ) : null}
    </div>
  );
}
