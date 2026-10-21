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
