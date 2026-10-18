import { tr } from '../i18n';
/**
 * The hand-played table never takes anyone out: it only points at the three
 * Commander thresholds a player has reached (0 life, 21 from one commander,
 * 10 poison — CR 704.5a, 704.5c, 903.10a). Pure, from the view; it clears on
 * its own once the value goes back.
 */
import type { PlayerView, Seat } from '@mtg-runner/engine';
import { commanderDamageTaken } from './commandZone';

export type Danger =
  | { kind: 'life'; life: number }
  | { kind: 'commander'; damage: number; name: string }
  | { kind: 'poison'; poison: number };

export function dangersOf(view: PlayerView, seat: Seat): Danger[] {
  const p = view.players[seat];
  if (!p || p.lost) return [];
  const out: Danger[] = [];
  if (p.life <= 0) out.push({ kind: 'life', life: p.life });
  for (const h of commanderDamageTaken(view, seat)) {
    if (h.lethal) out.push({ kind: 'commander', damage: h.damage, name: h.name });
  }
  const poison = p.counters.poison ?? 0;
  if (poison >= 10) out.push({ kind: 'poison', poison });
  return out;
}

/** "Você chegou a 21 de dano de Aragorn" — the first person, for the banner. */
export function dangerText(d: Danger): string {
  switch (d.kind) {
    case 'life': return tr("Você chegou a {0} de vida", [d.life]);
    case 'commander': return tr("Você chegou a {0} de dano de {1}", [d.damage, d.name]);
    case 'poison': return tr("Você chegou a {0} marcadores de veneno", [d.poison]);
  }
}

/** The badge's tooltip, about someone else. */
export function dangerTitle(name: string, ds: Danger[]): string {
  return ds.map((d) => {
    switch (d.kind) {
      case 'life': return tr("{0} está com {1} de vida", [name, d.life]);
      case 'commander': return tr("{0} tem {1} de dano de {2}", [name, d.damage, d.name]);
      case 'poison': return tr("{0} tem {1} marcadores de veneno", [name, d.poison]);
    }
  }).join(' · ');
}

/** A stable key: dismissing the banner lasts until the dangers change. */
export function dangerKey(ds: Danger[]): string {
  return ds.map((d) => d.kind === 'commander' ? `c:${d.name}:${d.damage}` : d.kind === 'life' ? `l:${d.life}` : `p:${d.poison}`).join('|');
}
