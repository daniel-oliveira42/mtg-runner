import { tr } from '../i18n';
/**
 * God view shows every seat's hidden zones (`project(state, 'god')`, ADR-007) —
 * the whole point is being able to ask "why didn't the bot attack?" or "is this
 * card even in the deck?". `libraryRevealed` already carries the FULL, ordered
 * library for the god viewer (view.ts's `god || revealedTo(...)` check), and
 * graveyard/exile are always full lists for every viewer — this panel just
 * renders what `project()` already hands over, with a name filter since a
 * Commander deck is ~100 cards.
 */
import { useState } from 'react';
import type { PlayerView, ZoneView } from '@mtg-runner/engine';

export function GodPanel({ view }: { view: PlayerView }) {
  const [query, setQuery] = useState('');
  if (view.viewer !== 'god') return null;

  const q = query.trim().toLowerCase();
  const matches = (name: string) => q === '' || name.toLowerCase().includes(q);

  return (
    <div className="godpanel">
      <div className="godpanel__title">{tr("God view")}</div>
      <input
        className="godpanel__search"
        placeholder={tr("buscar carta…")}
        value={query}
        onChange={(e) => setQuery(e.target.value)}
      />
      {view.zones.map((z, seat) => (
        <SeatZones key={seat} name={view.players[seat]?.name ?? `seat ${seat}`} zone={z} matches={matches} />
      ))}
    </div>
  );
}

function SeatZones({ name, zone, matches }: { name: string; zone: ZoneView; matches: (name: string) => boolean }) {
  const hand = zone.hand.flatMap((c) => (!('hidden' in c) && matches(c.name) ? [c.name] : []));
  const library = zone.libraryRevealed.filter((r) => matches(r.card.name)).map((r) => `[${r.index}] ${r.card.name}`);
  const graveyard = zone.graveyard.filter((c) => matches(c.name)).map((c) => c.name);
  const exile = zone.exile.flatMap((c) => (!('hidden' in c) && matches(c.name) ? [c.name] : []));

  if (hand.length === 0 && library.length === 0 && graveyard.length === 0 && exile.length === 0) return null;

  return (
    <div className="godpanel__seat">
      <b>{name}</b>
      <ZoneList label={tr("Mão")} items={hand} />
      <ZoneList label={tr("Biblioteca")} items={library} />
      <ZoneList label={tr("Cemitério")} items={graveyard} />
      <ZoneList label={tr("Exílio")} items={exile} />
    </div>
  );
}

function ZoneList({ label, items }: { label: string; items: string[] }) {
  if (items.length === 0) return null;
  return (
    <div className="godpanel__zone">
      <span className="godpanel__zonelabel">
        {label} ({items.length})
      </span>
      <div className="godpanel__list">{items.join(', ')}</div>
    </div>
  );
}
