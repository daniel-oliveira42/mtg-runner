import { handlerOf, type ObjectView, type PlayerView, type Viewer } from '@mtg-runner/engine';

/**
 * Whether `seat` may change this card. At the hand-played table only your own
 * side: what you control on the field or the stack, what you own anywhere
 * else (the engine refuses the rest). Another seat's card is reached through
 * yours — attach, give control, copy, an arrow. The scripted game reaches
 * every card it shows.
 */
export function handlesCard(view: Pick<PlayerView, 'play'>, seat: Viewer, card: Pick<ObjectView, 'zone' | 'controller' | 'owner'>): boolean {
  return view.play !== 'table' || handlerOf(card) === seat;
}
