import { tr } from '../i18n';
/**
 * One seat's commanders as the sidebar's command zone shows them: where each
 * one is right now, its tax (CR 903.8: {2} more per earlier cast from the
 * command zone) and the commander damage it has dealt (CR 903.10a). Pure —
 * a `CardId` outlives every zone change, so a commander is found wherever the
 * view lets you see it.
 */
import type { CardId, ObjectView, PlayerView, Seat } from '@mtg-runner/engine';

export type CommanderWhere = 'command' | 'battlefield' | 'stack' | 'graveyard' | 'exile' | 'hand' | 'library' | null;

export const WHERE_LABEL: Record<Exclude<CommanderWhere, null>, string> = {
  get command() { return tr("na zona de comando"); },
  get battlefield() { return tr("no campo"); },
  get stack() { return tr("na pilha"); },
  get graveyard() { return tr("no cemitério"); },
  get exile() { return tr("no exílio"); },
  get hand() { return tr("na mão"); },
  get library() { return tr("na biblioteca"); },
};

export interface CommanderDealt {
  seat: Seat;
  name: string;
  damage: number;
  lethal: boolean;
}

export interface CommanderSlot {
  cardId: CardId;
  /** the commander as you can see it now — null when it is out of sight (an opponent's hand, a library) */
  object: ObjectView | null;
  where: CommanderWhere;
  name: string;
  casts: number;
  tax: number;
  /** damage dealt to each other player, highest first; only the ones it hit */
  dealt: CommanderDealt[];
}

/** Every card the view shows face up, in the order a commander is most likely to be. */
export function visibleCards(view: PlayerView): ObjectView[] {
  return [
    ...view.zones.flatMap((z) => z.command),
    ...view.battlefield,
    ...view.stack.flatMap((s) => (s.spell ? [s.spell] : [])),
    ...view.zones.flatMap((z) => [
      ...z.graveyard,
      ...z.exile.filter((c): c is ObjectView => !('hidden' in c)),
      ...z.hand.filter((c): c is ObjectView => !('hidden' in c)),
      ...z.libraryRevealed.map((r) => r.card),
    ]),
  ];
}

export function findByCardId(view: PlayerView, cardId: CardId): ObjectView | null {
  return visibleCards(view).find((o) => o.cardId === cardId) ?? null;
}

const WHERE: ReadonlySet<string> = new Set(Object.keys(WHERE_LABEL));

export function commanderSlots(view: PlayerView, seat: Seat): CommanderSlot[] {
  const p = view.players[seat];
  if (!p) return [];
  return p.commanders.map((cardId) => {
    const object = findByCardId(view, cardId);
    const casts = p.commanderCasts?.[cardId] ?? 0;
    const dealt = view.players
      .filter((v) => v.seat !== seat)
      .map((v) => {
        const damage = v.commanderDamage[cardId] ?? 0;
        return { seat: v.seat, name: v.name, damage, lethal: damage >= 21 };
      })
      .filter((d) => d.damage > 0)
      .sort((a, b) => b.damage - a.damage);
    return {
      cardId,
      object,
      where: object && WHERE.has(object.zone) ? (object.zone as CommanderWhere) : null,
      name: object?.name ?? `#${cardId}`,
      casts,
      tax: 2 * casts,
      dealt,
    };
  });
}

export interface CommanderHit {
  cardId: CardId;
  name: string;
  damage: number;
  lethal: boolean;
  /** the seat that owns the commander — its hue rings the portrait */
  owner: Seat | null;
  /** the commander as you can see it now — null when it is out of sight */
  object: ObjectView | null;
}

/**
 * Commander damage `seat` has taken, highest first. It is per COMMANDER, not
 * per player (CR 903.10a): 21 from one commander kills, 20 from two does not.
 */
export function commanderDamageTaken(view: PlayerView, seat: Seat): CommanderHit[] {
  const p = view.players[seat];
  if (!p) return [];
  return Object.entries(p.commanderDamage)
    .map(([key, damage]) => {
      const cardId = Number(key);
      const object = findByCardId(view, cardId);
      const owner = view.players.find((v) => v.commanders.includes(cardId))?.seat ?? null;
      return { cardId, name: object?.name ?? `#${cardId}`, damage, lethal: damage >= 21, owner, object };
    })
    .filter((h) => h.damage > 0)
    .sort((a, b) => b.damage - a.damage);
}

/**
 * The hand-played table: one row per commander of every other seat still in
 * the game, damage or not, so the table can add the first point by hand.
 */
export function commanderDamageRows(view: PlayerView, seat: Seat): CommanderHit[] {
  const p = view.players[seat];
  if (!p) return [];
  return view.players
    .filter((o) => o.seat !== seat && !o.lost)
    .flatMap((o) =>
      o.commanders.map((cardId) => {
        const object = findByCardId(view, cardId);
        const damage = p.commanderDamage[cardId] ?? 0;
        return { cardId, name: object?.name ?? `#${cardId}`, damage, lethal: damage >= 21, owner: o.seat, object };
      }),
    );
}

export interface RevealedCard {
  card: ObjectView;
  /** "mão", "topo da biblioteca", "biblioteca, 3ª do topo" */
  where: string;
}

/**
 * What of `seat`'s hidden cards you were shown and still see: its hand (when
 * it is someone else's) and revealed library cards. Your own library search
 * or look at the top goes through the same field but is a private session,
 * not a reveal.
 */
export function revealedCards(view: PlayerView, seat: Seat): RevealedCard[] {
  const z = view.zones[seat];
  if (!z) return [];
  const pending = view.pending;
  const peeking = !!pending && (pending.kind === 'librarySearch' || pending.kind === 'arrangeTop') && pending.seat === view.viewer;
  const library = peeking && seat === view.viewer ? [] : z.libraryRevealed;
  const hand = seat === view.viewer ? [] : z.hand.filter((c): c is ObjectView => !('hidden' in c));
  return [
    ...hand.map((card) => ({ card, get where() { return tr("mão"); } })),
    ...library.map(({ index, card }) => ({ card, get where() { return index === 0 ? tr("topo da biblioteca") : tr("biblioteca, {0}ª do topo", [index + 1]); } })),
  ];
}
