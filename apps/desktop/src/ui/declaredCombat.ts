/**
 * The combat as it stands on the board, for everyone at the table: who attacks
 * whom and who blocks what. Read straight off the projected battlefield
 * (`attacking`, `attackingPlaneswalker`, `blocking` are public), so it appears
 * with the declaration the queue is showing and clears when combat ends.
 */
import type { ObjectId, PlayerView, Seat } from '@mtg-runner/engine';

export interface DeclaredCombat {
  /** attacker → defending player */
  attacks: Map<ObjectId, Seat>;
  /** attacker → planeswalker it attacks (subset of `attacks`) */
  walkers: Map<ObjectId, ObjectId>;
  /** planeswalker → its controller */
  planeswalkers: Map<ObjectId, Seat>;
  /** the attacking seat */
  attacker: Seat | null;
  /** blocking seat → (blocker → attacker) */
  blocks: Map<Seat, Map<ObjectId, ObjectId>>;
}

export function declaredCombat(view: PlayerView): DeclaredCombat {
  const out: DeclaredCombat = { attacks: new Map(), walkers: new Map(), planeswalkers: new Map(), attacker: null, blocks: new Map() };
  for (const o of view.battlefield) {
    if (o.attacking !== null) {
      out.attacks.set(o.objectId, o.attacking);
      out.attacker = o.controller;
      if (o.attackingPlaneswalker !== undefined) {
        out.walkers.set(o.objectId, o.attackingPlaneswalker);
        out.planeswalkers.set(o.attackingPlaneswalker, o.attacking);
      }
    }
    // one arrow per blocker: one that blocks several attackers points at the first
    for (const attacker of o.blocking) {
      const pack = out.blocks.get(o.controller) ?? new Map<ObjectId, ObjectId>();
      if (!pack.has(o.objectId)) pack.set(o.objectId, attacker);
      out.blocks.set(o.controller, pack);
    }
  }
  return out;
}
