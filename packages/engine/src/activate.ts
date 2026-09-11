/**
 * Activated abilities (CR 602), M1: any combination of {T}, sacrifice self,
 * and/or mana as cost; optional targets; resolves through the stack. The
 * controller may activate any time they have priority — M0 does not model
 * "activate only as a sorcery".
 *
 * Mana abilities (`kind: 'mana'`) never reach this file: they don't use the
 * stack (CR 605.3a) and are folded straight into autoPay/manaSources instead.
 */
import type { Target } from './state';
import type { ObjectId, Seat } from './ids';
import type { PriorityOption } from './decisions';
import { describeEffect } from './effects';
import { parseManaCost } from './cards';
import { computeCharacteristics, faceOf } from './characteristics';
import { putInGraveyardOrCommandZone, tapObject, type Ctx } from './ctx';
import { legalTargets } from './interpreter';
import { autoPay } from './options';
import { afterPlayerAction } from './turn';

type ActivateOption = Extract<PriorityOption, { kind: 'activate' }>;

/** Either asks for targets (pending 'targets') or activates immediately. */
export function beginActivate(ctx: Ctx, seat: Seat, option: ActivateOption): void {
  const o = ctx.obj(option.objectId);
  if (!o) throw new Error('permanent vanished');
  const ability = faceOf(ctx.state, o).script?.abilities[option.abilityIndex];
  if (!ability || ability.kind !== 'activated') throw new Error('no such ability');
  const specs = ability.targets ?? [];
  if (specs.length === 0) {
    finishActivate(ctx, seat, option.objectId, option.abilityIndex, []);
    return;
  }
  const legal = specs.map((spec) => legalTargets(ctx.state, spec, seat, option.objectId));
  ctx.set((d) => {
    d.pending = {
      id: d.counters.decision++,
      seat,
      kind: 'targets',
      context: { kind: 'activate', objectId: option.objectId, abilityIndex: option.abilityIndex, name: option.name, effect: ability.effect },
      specs,
      legal,
    };
  });
}

export function finishActivate(ctx: Ctx, seat: Seat, objectId: ObjectId, abilityIndex: number, targets: Target[]): void {
  const o = ctx.obj(objectId);
  if (!o) throw new Error('permanent vanished');
  const ch = computeCharacteristics(ctx.state, o);
  const ability = faceOf(ctx.state, o).script?.abilities[abilityIndex];
  if (!ability || ability.kind !== 'activated') throw new Error('no such ability');

  // Pay costs (CR 602.2h: tap, sacrifice and mana all happen together as one step).
  if (ability.cost.tap) {
    if (o.tapped) throw new Error('already tapped');
    if (ch.isCreature && o.summoningSick && !ch.keywords.includes('haste')) throw new Error('summoning sickness');
    tapObject(ctx, objectId, true);
  }
  if (ability.cost.mana) {
    const cost = parseManaCost(ability.cost.mana);
    const pay = autoPay(ctx.state, seat, cost);
    if (!pay) throw new Error('cannot pay mana cost');
    for (const id of pay) tapObject(ctx, id, true);
    if (pay.length) ctx.emit({ type: 'manaPaid', seat, tapped: pay, cost: ability.cost.mana });
  }

  const stackId = ctx.state.counters.stackItem;
  const name = ch.name;
  const cardId = o.cardId;
  ctx.emit({ type: 'abilityActivated', seat, stackId, objectId, cardId, name, targets }, (d) => {
    d.counters.stackItem++;
    d.stack.push({
      stackId,
      kind: 'activated',
      controller: seat,
      name,
      description: describeEffect(ability.effect),
      objectId,
      cardId,
      scripted: true,
      permanent: false,
      effect: ability.effect,
      targetSpecs: ability.targets ?? [],
      targets,
    });
  });

  // Sacrifice AFTER the ability is on the stack (CR 602.2h): the ability still
  // resolves even though its source is gone. An effect that refers to "self"
  // simply finds nothing, same as any other object that left before resolution.
  if (ability.cost.sacrificeSelf) putInGraveyardOrCommandZone(ctx, objectId, 'sacrifice');

  afterPlayerAction(ctx, seat);
}
