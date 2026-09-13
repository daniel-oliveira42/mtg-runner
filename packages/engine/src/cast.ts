import type { Target } from './state';
import type { ObjectId, Seat } from './ids';
import type { CastFromZone, PaymentPreference, PriorityOption } from './decisions';
import { formatManaCost, withX } from './cards';
import { computeCharacteristics, faceOf } from './characteristics';
import { fireTriggers, moveCard, putInGraveyardOrCommandZone, type Ctx } from './ctx';
import { legalTargets, payExtraCost, payMana, sameTarget } from './interpreter';
import { affordableX, castCost, manaSources } from './options';
import { nextPick, type CostPicks } from './costs';
import { settlePayment, type PaymentInstruction } from './payment';
import { afterPlayerAction, requestPriority } from './turn';

type CastOption = Extract<PriorityOption, { kind: 'cast' }>;

export function playLand(ctx: Ctx, seat: Seat, objectId: ObjectId, faceIndex = 0): void {
  const newId = moveCard(ctx, objectId, 'battlefield', 'play', { controller: seat, ...(faceIndex ? { faceIndex } : {}) });
  ctx.emit({ type: 'landPlayed', seat, objectId: newId }, (d) => {
    d.players[seat]!.landsPlayedThisTurn++;
  });
  afterPlayerAction(ctx, seat);
}

/** CR 601.2b: X first (if the cost has one), then targets, then the cost. */
export function beginCast(ctx: Ctx, seat: Seat, option: CastOption, pay?: PaymentPreference): void {
  if (option.x === 0) {
    chooseCastTargets(ctx, seat, option.objectId, option.fromZone, 0, pay);
    return;
  }
  const o = ctx.obj(option.objectId);
  if (!o) throw new Error('spell object vanished');
  const face = faceOf(ctx.state, o);
  const base = castCost(ctx.state, seat, o.cardId, option.fromZone, face.manaCost);
  ctx.set((d) => {
    d.pending = {
      id: d.counters.decision++,
      seat,
      kind: 'chooseX',
      context: { kind: 'cast', objectId: option.objectId, fromZone: option.fromZone, name: face.name, ...(pay ? { pay } : {}) },
      cost: formatManaCost(base),
      xCount: base.x,
      options: affordableX(ctx.state, seat, base),
    };
  });
}

/** The old body of `beginCast` — reached once X (if any) is settled. */
export function chooseCastTargets(
  ctx: Ctx,
  seat: Seat,
  objectId: ObjectId,
  fromZone: CastFromZone,
  x: number,
  pay?: PaymentPreference,
): void {
  const o = ctx.obj(objectId);
  if (!o) throw new Error('spell object vanished');
  const face = faceOf(ctx.state, o);
  const spell = face.script?.abilities.find((a) => a.kind === 'spell');
  const specs = spell?.kind === 'spell' ? (spell.targets ?? []) : [];
  if (specs.length === 0) {
    finishCast(ctx, seat, objectId, fromZone, [], x, pay);
    return;
  }
  const legal = specs.map((spec) => legalTargets(ctx.state, spec, seat, objectId));
  ctx.set((d) => {
    d.pending = {
      id: d.counters.decision++,
      seat,
      kind: 'targets',
      context: {
        kind: 'cast',
        objectId,
        fromZone,
        name: face.name,
        effect: spell?.kind === 'spell' ? spell.effect : null,
        x,
        ...(pay ? { pay } : {}),
      },
      specs,
      legal,
    };
  });
}

export function validateTargets(ctx: Ctx, legal: Target[][], chosen: Target[]): void {
  if (chosen.length !== legal.length) throw new Error(`expected ${legal.length} target(s)`);
  chosen.forEach((t, i) => {
    if (!legal[i]!.some((l) => sameTarget(l, t))) throw new Error(`illegal target for slot ${i}`);
  });
}

export function finishCast(
  ctx: Ctx,
  seat: Seat,
  objectId: ObjectId,
  fromZone: CastFromZone,
  targets: Target[],
  x: number,
  pay?: PaymentInstruction,
  given: CostPicks = {},
): void {
  const o = ctx.obj(objectId);
  if (!o) throw new Error('spell object vanished');
  const face = faceOf(ctx.state, o);
  const ch = computeCharacteristics(ctx.state, o);
  const cost = withX(castCost(ctx.state, seat, o.cardId, fromZone, face.manaCost), x);
  const spellAbility = face.script?.abilities.find((a) => a.kind === 'spell');
  const extra = spellAbility?.kind === 'spell' ? (spellAbility.cost ?? {}) : {};
  if (extra.life !== undefined && ctx.state.players[seat]!.life < extra.life) throw new Error('not enough life');

  // An additional cost's sacrifices and discards are chosen as it is paid (CR 601.2h, ADR-030).
  const step = nextPick(ctx.state, seat, extra, given, null, objectId);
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
        label: `${face.name}: ${step.ask.purpose === 'sacrifice' ? 'sacrifique' : 'descarte'} ${step.ask.count}`,
        forCost: { kind: 'cast', objectId, fromZone, name: face.name, targets, x, picks: given, ...(preference ? { pay: preference } : {}) },
      };
    });
    return;
  }
  const picks = step.done;

  const result = settlePayment(ctx.state, seat, cost, pay ?? {});
  if ('ask' in result) {
    ctx.set((d) => {
      d.pending = {
        id: d.counters.decision++,
        seat,
        kind: 'payment',
        context: { kind: 'cast', objectId, fromZone, name: face.name, targets, x, picks },
        cost: formatManaCost(cost),
        sources: manaSources(ctx.state, seat),
        suggested: result.ask,
      };
    });
    return;
  }
  payMana(ctx, seat, cost, result.tap);
  payExtraCost(ctx, seat, extra, picks);

  const spell = face.script?.abilities.find((a) => a.kind === 'spell');
  const scripted = ch.scripted;
  const permanent = ch.isPermanent;
  const newId = moveCard(ctx, objectId, 'stack', 'cast', { controller: seat });
  const stackId = ctx.state.counters.stackItem;
  const specs = spell?.kind === 'spell' ? (spell.targets ?? []) : [];
  ctx.emit(
    { type: 'spellCast', seat, stackId, objectId: newId, cardId: o.cardId, name: face.name, scripted, fromZone, targets, x },
    (d) => {
      d.counters.stackItem++;
      d.stack.push({
        stackId,
        kind: 'spell',
        controller: seat,
        name: face.name,
        description: scripted ? (spell?.kind === 'spell' ? 'spell' : permanent ? 'permanent' : '') : 'unscripted',
        objectId: newId,
        cardId: o.cardId,
        scripted,
        permanent,
        effect: spell?.kind === 'spell' ? spell.effect : null,
        targetSpecs: specs,
        targets,
        x,
        castFrom: fromZone,
      });
      if (fromZone === 'command') {
        const p = d.players[seat]!;
        p.commanderCasts[o.cardId] = (p.commanderCasts[o.cardId] ?? 0) + 1;
      }
    },
  );
  for (const id of picks.sacrifice ?? []) putInGraveyardOrCommandZone(ctx, id, 'sacrifice');
  fireTriggers(ctx, { on: 'castSpell', objectId: newId, caster: seat });
  afterPlayerAction(ctx, seat);
}

export function cancelCast(ctx: Ctx): void {
  ctx.set((d) => {
    d.pending = null;
  });
  requestPriority(ctx);
}
