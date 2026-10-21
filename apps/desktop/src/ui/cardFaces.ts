import { hidesFace, type CardDefinition, type ObjectView } from '@mtg-runner/engine';
import { tr } from '../i18n';

/** The name a card goes by for this seat: a face-down permanent you may not look at has none. */
export function cardName(card: ObjectView): string {
  return hidesFace(card) ? tr("Carta virada para baixo") : card.name;
}

/**
 * The faces of a card other than the one that is up — public information that
 * anyone may read without transforming it. A face-down card has none to show.
 */
export function otherFaceIndexes(card: ObjectView, def: CardDefinition | undefined): number[] {
  if (card.faceDown || !def || def.faces.length < 2) return [];
  return def.faces.map((_, i) => i).filter((i) => i !== card.faceIndex);
}

/** A double-faced card that may enter the battlefield with its back face up (CR 711.8, MDFC). */
export function backFaceName(def: CardDefinition | undefined): string | null {
  if (!def || def.faces.length < 2 || (def.layout !== 'transform' && def.layout !== 'modal_dfc')) return null;
  return def.faces[1]!.name;
}

/** Cards you may show to other seats: your hand, your face-down exile, a face-down permanent you control. */
export function canReveal(card: ObjectView, you: number): boolean {
  if (card.zone === 'battlefield') return !!card.faceDown && card.controller === you;
  return card.owner === you && (card.zone === 'hand' || (card.zone === 'exile' && !!card.faceDown));
}
