import { tr } from '../i18n';
/**
 * The hand-played table never sends a commander home by itself (CR 903.9a is
 * the owner's call): when one of yours is in a graveyard, exile, your hand or
 * your library, the table asks. Pure, from the view — it clears on its own
 * once the commander leaves that zone.
 */
import type { CardId, PlayerView, Seat } from '@mtg-runner/engine';
import { commanderSlots } from './commandZone';

export type StrayZone = 'graveyard' | 'exile' | 'hand' | 'library';

export interface StrayCommander {
  cardId: CardId;
  name: string;
  zone: StrayZone;
  /** changes on every zone change, so "Não" holds only for this visit */
  key: string;
}

const STRAY: ReadonlySet<string> = new Set(['graveyard', 'exile', 'hand']);

/**
 * `seat`'s own commanders the table could send home. One you cannot find in
 * your own view is in your library — you see everything else of yours.
 * `names` fills in the name of one gone out of sight.
 */
export function strayCommanders(view: PlayerView, seat: Seat, names: ReadonlyMap<CardId, string> = new Map()): StrayCommander[] {
  if (view.play !== 'table' || view.over || view.viewer !== seat || view.players[seat]?.lost) return [];
  return commanderSlots(view, seat).flatMap((slot) => {
    const zone: StrayZone | null = slot.object === null ? 'library' : STRAY.has(slot.where ?? '') ? (slot.where as StrayZone) : null;
    if (!zone) return [];
    // a library card has no stable id in your view (a search shows it for a moment)
    const key = `${slot.cardId}:${zone}:${zone === 'library' ? '' : slot.object!.objectId}`;
    return [{ cardId: slot.cardId, name: slot.object?.name ?? names.get(slot.cardId) ?? tr("Seu comandante"), zone, key }];
  });
}

const WENT_TO: Record<StrayZone, () => string> = {
  graveyard: () => tr("foi para o cemitério"),
  exile: () => tr("foi para o exílio"),
  hand: () => tr("foi para a mão"),
  library: () => tr("foi para o grimório"),
};

/** "Aragorn foi para o cemitério — mandar para a zona de comando?" */
export function strayText(c: StrayCommander): string {
  return tr("{0} {1} — mandar para a zona de comando?", [c.name, WENT_TO[c.zone]()]);
}
