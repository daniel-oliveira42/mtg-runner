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
import type { PaymentPreference, PriorityOption } from './decisions';
import { describeEffect } from './effects';
import { formatManaCost, parseManaCost, withX } from './cards';
import { computeCharacteristics, faceOf } from './characteristics';
import { putInGraveyardOrCommandZone, tapObject, type Ctx } from './ctx';
import { legalTargets } from './interpreter';
import { affordableX, manaSideEffects, manaSources } from './options';
import { settlePayment, type PaymentInstruction } from './payment';
import { afterPlayerAction } from './turn';
import { runManaSideEffects } from './cast';

type ActivateOption = Extract<PriorityOption, { kind: 'activate' }>;

/** CR 602.2b: X first (if the cost has one), then targets, then the cost. */
export function beginActivate(ctx: Ctx, seat: Seat, option: ActivateOption, pay?: PaymentPreference): void {
  if (option.x === 0) {
    chooseActivateTargets(ctx, seat, option.objectId, option.abilityIndex, 0, pay);
    return;
  }
  const o = ctx.obj(option.objectId);
  if (!o) throw new Error('permanent vanished');
  const ability = faceOf(ctx.state, o).script?.abilities[option.abilityIndex];
  if (!ability || ability.kind !== 'activated' || !ability.cost.mana) throw new Error('no such ability');
  const base = parseManaCost(ability.cost.mana);
  // The source can't tap itself for its own {T} cost AND for the mana part (ADR-015) —
  // exclude it here too, or Cinder Elemental would offer an X it can't itself pay.
  const exclude = ability.cost.tap ? option.objectId : undefined;
  ctx.set((d) => {
    d.pending = {
      id: d.counters.decision++,
      seat,
      kind: 'chooseX',
      context: { kind: 'activate', objectId: option.objectId, abilityIndex: option.abilityIndex, name: option.name, ...(pay ? { pay } : {}) },
      cost: formatManaCost(base),
      xCount: base.x,
      options: affordableX(ctx.state, seat, base, { exclude }),
    };
  });
}

/** The old body of `beginActivate` — reached once X (if any) is settled. */
export function chooseActivateTargets(
  ctx: Ctx,
  seat: Seat,
  objectId: ObjectId,
  abilityIndex: number,
  x: number,
  pay?: PaymentPreference,
): void {
  const o = ctx.obj(objectId);
  if (!o) throw new Error('permanent vanished');
  const ability = faceOf(ctx.state, o).script?.abilities[abilityIndex];
  if (!ability || ability.kind !== 'activated') throw new Error('no such ability');
  const specs = ability.targets ?? [];
  if (specs.length === 0) {
    finishActivate(ctx, seat, objectId, abilityIndex, [], x, pay);
    return;
  }
  const legal = specs.map((spec) => legalTargets(ctx.state, spec, seat, objectId));
  ctx.set((d) => {
    d.pending = {
      id: d.counters.decision++,
      seat,
      kind: 'targets',
      context: {
        kind: 'activate',
        objectId,
        abilityIndex,
        name: faceOf(ctx.state, o).name,
        effect: ability.effect,
        x,
        ...(pay ? { pay } : {}),
      },
      specs,
      legal,
    };
  });
}

export function finishActivate(
  ctx: Ctx,
  seat: Seat,
  objectId: ObjectId,
  abilityIndex: number,
  targets: Target[],
  x: number,
  pay?: PaymentInstruction,
): void {
  const o = ctx.obj(objectId);
  if (!o) throw new Error('permanent vanished');
  const ch = computeCharacteristics(ctx.state, o);
  const ability = faceOf(ctx.state, o).script?.abilities[abilityIndex];
  if (!ability || ability.kind !== 'activated') throw new Error('no such ability');

  if (ability.cost.tap) {
    if (o.tapped) throw new Error('already tapped');
    if (ch.isCreature && o.summoningSick && !ch.keywords.includes('haste')) throw new Error('summoning sickness');
  }

  // Resolve the mana part BEFORE paying anything (CR 602.2h still pays tap,
  // sacrifice and mana together as one step, below): settling first means a
  // `payment` decision leaves the source untapped while it waits (ADR-015).
  // The source can't tap itself for its own {T} cost AND for the mana part.
  let manaTapped: ObjectId[] = [];
  let sideEffects: ObjectId[] = [];
  let manaCostStr: string | undefined;
  if (ability.cost.mana) {
    const cost = withX(parseManaCost(ability.cost.mana), x);
    manaCostStr = formatManaCost(cost);
    const exclude = ability.cost.tap ? objectId : undefined;
    const result = settlePayment(ctx.state, seat, cost, pay ?? {}, exclude);
    if (!('ask' in result)) sideEffects = manaSideEffects(ctx.state, seat, cost, result.tap, exclude);
    if ('ask' in result) {
      ctx.set((d) => {
        d.pending = {
          id: d.counters.decision++,
          seat,
          kind: 'payment',
          context: { kind: 'activate', objectId, abilityIndex, name: ch.name, targets, x },
          cost: manaCostStr!,
          sources: manaSources(ctx.state, seat, exclude),
          suggested: result.ask,
        };
      });
      return;
    }
    manaTapped = result.tap;
  }

  if (ability.cost.tap) tapObject(ctx, objectId, true);
  for (const id of manaTapped) tapObject(ctx, id, true);
  if (manaTapped.length) ctx.emit({ type: 'manaPaid', seat, tapped: manaTapped, cost: manaCostStr! });
  runManaSideEffects(ctx, seat, sideEffects);

  const stackId = ctx.state.counters.stackItem;
  const name = ch.name;
  const cardId = o.cardId;
  ctx.emit({ type: 'abilityActivated', seat, stackId, objectId, cardId, name, targets, x }, (d) => {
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
      x,
    });
  });

  // Sacrifice AFTER the ability is on the stack (CR 602.2h): the ability still
  // resolves even though its source is gone. An effect that refers to "self"
  // simply finds nothing, same as any other object that left before resolution.
  if (ability.cost.sacrificeSelf) putInGraveyardOrCommandZone(ctx, objectId, 'sacrifice');

  afterPlayerAction(ctx, seat);
}
