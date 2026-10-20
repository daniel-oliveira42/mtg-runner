import type { Seat } from './ids';

/**
 * Table mode: the seat whose card this is to handle — its controller on the
 * battlefield or the stack, its owner anywhere else. Nobody else reaches into
 * it: another seat acts through its own cards (attach one to it, hand over
 * control of one), never on it.
 */
export function handlerOf(card: { zone: string; controller: Seat; owner: Seat }): Seat {
  return card.zone === 'battlefield' || card.zone === 'stack' ? card.controller : card.owner;
}
