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
import { formatManaCost, parseManaCost, withX, type ManaCost } from './cards';
import { computeCharacteristics, faceOf } from './characteristics';
import { addCounters, moveCard, putInGraveyardOrCommandZone, tapObject, type Ctx } from './ctx';
import { legalTargets, payExtraCost, payMana } from './interpreter';
import { affordableX, manaSources } from './options';
import { nextPick, type CostPicks } from './costs';
import { settlePayment, type PaymentInstruction } from './payment';
import { afterPlayerAction } from './turn';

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
  given: CostPicks = {},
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
  if (ability.cost.life !== undefined && ctx.state.players[seat]!.life < ability.cost.life) throw new Error('not enough life');

  // Sacrifices and discards are chosen as the cost is paid (CR 602.2h), before the mana is settled (ADR-030).
  const step = nextPick(ctx.state, seat, ability.cost, given, objectId, null);
  if ('ask' in step) {
    const preference = pay && !('exact' in pay) ? pay : undefined;
    ctx.set((d) => {
      d.pending = {
        id: d.counters.decision++,
        seat,
        kind: 'chooseObjects',
        purpose: step.ask.purpose,
        candidates: step.ask.candidates,
        min: step.ask.count,
        max: step.ask.count,
        label: `${ch.name}: ${step.ask.purpose === 'sacrifice' ? 'sacrifique' : step.ask.purpose === 'tap' ? 'vire' : 'descarte'} ${step.ask.count}`,
        forCost: { kind: 'activate', objectId, abilityIndex, name: ch.name, targets, x, picks: given, ...(preference ? { pay: preference } : {}) },
      };
    });
    return;
  }
  const picks = step.done;

  // Resolve the mana part BEFORE paying anything (CR 602.2h still pays tap,
  // sacrifice and mana together as one step, below): settling first means a
  // `payment` decision leaves the source untapped while it waits (ADR-015).
  // The source can't tap itself for its own {T} cost AND for the mana part.
  let manaTapped: ObjectId[] = [];
  let manaCost: ManaCost | null = null;
  const exclude = ability.cost.tap ? objectId : undefined;
  if (ability.cost.mana) {
    const cost = withX(parseManaCost(ability.cost.mana), x);
    manaCost = cost;
    const manaCostStr = formatManaCost(cost);
    const result = settlePayment(ctx.state, seat, cost, pay ?? {}, exclude);
    if ('ask' in result) {
      ctx.set((d) => {
        d.pending = {
          id: d.counters.decision++,
          seat,
          kind: 'payment',
          context: { kind: 'activate', objectId, abilityIndex, name: ch.name, targets, x, picks },
          cost: manaCostStr,
          sources: manaSources(ctx.state, seat, exclude),
          suggested: result.ask,
        };
      });
      return;
    }
    manaTapped = result.tap;
  }

  if (ability.cost.tap) tapObject(ctx, objectId, true);
  if (ability.cost.loyalty !== undefined) {
    const turn = ctx.state.turn.number;
    ctx.set((d) => {
      d.objects[objectId]!.loyaltyTurn = turn;
    });
    addCounters(ctx, objectId, 'loyalty', ability.cost.loyalty);
  }
  if (manaCost) payMana(ctx, seat, manaCost, manaTapped, exclude);
  payExtraCost(ctx, seat, ability.cost, picks);
  for (const id of picks.tap ?? []) tapObject(ctx, id, true);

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
      abilityIndex,
      // what was tapped to pay is what the ability means by "it" (ADR-041: Station)
      ...(picks.tap?.length ? { chosen: picks.tap } : {}),
    });
  });

  // Sacrifice AFTER the ability is on the stack (CR 602.2h): the ability still
  // resolves even though its source is gone. An effect that refers to "self"
  // simply finds nothing, same as any other object that left before resolution.
  if (ability.cost.sacrificeSelf) putInGraveyardOrCommandZone(ctx, objectId, 'sacrifice');
  if (ability.cost.exileSelf && ctx.obj(objectId)) moveCard(ctx, objectId, 'exile', 'exile');
  for (const id of picks.sacrifice ?? []) putInGraveyardOrCommandZone(ctx, id, 'sacrifice');

  afterPlayerAction(ctx, seat);
}
