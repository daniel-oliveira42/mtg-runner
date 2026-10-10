import type { Target } from './state';
import type { ObjectId, Seat } from './ids';
import type { CastFromZone, DecisionRequest, PaymentPreference, PriorityOption } from './decisions';
import { formatManaCost, withX } from './cards';
import { computeCharacteristics, faceOf } from './characteristics';
import { fireTriggers, moveCard, putInGraveyardOrCommandZone, type Ctx } from './ctx';
import { composeModes, type Ability, type Effect, type FaceScript, type TargetSpec } from './effects';
import { legalTargets, payExtraCost, payMana, sameTarget } from './interpreter';
import { affordableX, castCost, manaSources, modeLegality, modeMax } from './options';
import { nextPick, type CostPicks } from './costs';
import { settlePayment, type PaymentInstruction } from './payment';
import { afterPlayerAction, requestPriority } from './turn';

type CastOption = Extract<PriorityOption, { kind: 'cast' }>;
type SpellAbility = Extract<Ability, { kind: 'spell' }>;

export function playLand(ctx: Ctx, seat: Seat, objectId: ObjectId, faceIndex = 0): void {
  const from = ctx.obj(objectId)!.zone;
  const newId = moveCard(ctx, objectId, 'battlefield', 'play', { controller: seat, ...(faceIndex ? { faceIndex } : {}) });
  ctx.emit({ type: 'landPlayed', seat, objectId: newId }, (d) => {
    d.players[seat]!.landsPlayedThisTurn++;
  });
  fireTriggers(ctx, { on: 'landPlayed', objectId: newId, from, seat });
  afterPlayerAction(ctx, seat);
}

/** CR 601.2b: modes first (a modal spell), then X (if the cost has one), then targets, then the cost. */
export function beginCast(ctx: Ctx, seat: Seat, option: CastOption, pay?: PaymentPreference): void {
  const o = ctx.obj(option.objectId);
  if (!o) throw new Error('spell object vanished');
  const face = faceOf(ctx.state, o);
  const spell = face.script?.abilities.find((a) => a.kind === 'spell');
  if (spell?.kind !== 'spell' || !('modes' in spell)) {
    chooseCastX(ctx, seat, option.objectId, option.fromZone, pay);
    return;
  }
  const legal = modeLegality(ctx.state, seat, option.objectId, spell.modes);
  const max = modeMax(ctx.state, seat, option.objectId, spell.modes);
  ctx.set((d) => {
    d.pending = {
      id: d.counters.decision++,
      seat,
      kind: 'chooseModes',
      context: { kind: 'cast', objectId: option.objectId, fromZone: option.fromZone, name: face.name, ...(pay ? { pay } : {}) },
      min: spell.modes.min,
      max,
      modes: spell.modes.list.map((m, i) => ({ label: m.label, legal: legal[i]! })),
    };
  });
}

/** CR 700.2a/700.2d: legal modes, each once, in printed order, as many as the decision allows (ADR-042). */
export function validateModes(pending: Extract<DecisionRequest, { kind: 'chooseModes' }>, chosen: number[]): void {
  if (!Array.isArray(chosen)) throw new Error('expected a list of modes');
  if (chosen.length < pending.min || chosen.length > pending.max) throw new Error(`choose between ${pending.min} and ${pending.max} mode(s)`);
  chosen.forEach((m, i) => {
    if (!Number.isInteger(m) || !pending.modes[m]) throw new Error(`no mode ${m}`);
    if (i > 0 && m <= chosen[i - 1]!) throw new Error('each mode is chosen once, in printed order');
    if (!pending.modes[m]!.legal) throw new Error(`mode ${m} has no legal target`);
  });
}

/** X (if the cost has one) — reached once the modes (if any) are settled. */
export function chooseCastX(ctx: Ctx, seat: Seat, objectId: ObjectId, fromZone: CastFromZone, pay?: PaymentPreference, modes?: number[]): void {
  const o = ctx.obj(objectId);
  if (!o) throw new Error('spell object vanished');
  const face = faceOf(ctx.state, o);
  const base = castCost(ctx.state, seat, o.cardId, fromZone, face.manaCost, objectId);
  if (base.x === 0) {
    chooseCastTargets(ctx, seat, objectId, fromZone, 0, pay, modes);
    return;
  }
  ctx.set((d) => {
    d.pending = {
      id: d.counters.decision++,
      seat,
      kind: 'chooseX',
      context: { kind: 'cast', objectId, fromZone, name: face.name, ...(pay ? { pay } : {}), ...(modes ? { modes } : {}) },
      cost: formatManaCost(base),
      xCount: base.x,
      options: affordableX(ctx.state, seat, base),
    };
  });
}

/**
 * The spell ability as it is being cast: its targets and effect, or — for a
 * modal spell — the chosen modes composed (ADR-042). Re-read from the face at
 * each step rather than carried in the decision contexts.
 */
function spellAsCast(face: { script?: FaceScript }, modes: number[] | undefined): { spell?: SpellAbility; specs: TargetSpec[]; effect: Effect | null; labels?: string[] } {
  const spell = face.script?.abilities.find((a): a is SpellAbility => a.kind === 'spell');
  if (!spell) return { specs: [], effect: null };
  if (!('modes' in spell)) return { spell, specs: spell.targets ?? [], effect: spell.effect };
  if (!modes) throw new Error('a modal spell is cast with its modes chosen');
  const composed = composeModes(spell.modes, modes);
  return { spell, specs: composed.targets, effect: composed.effect, labels: composed.labels };
}

/** Targets (if any) — reached once modes and X are settled. */
export function chooseCastTargets(
  ctx: Ctx,
  seat: Seat,
  objectId: ObjectId,
  fromZone: CastFromZone,
  x: number,
  pay?: PaymentPreference,
  modes?: number[],
): void {
  const o = ctx.obj(objectId);
  if (!o) throw new Error('spell object vanished');
  const face = faceOf(ctx.state, o);
  const { specs, effect } = spellAsCast(face, modes);
  if (specs.length === 0) {
    finishCast(ctx, seat, objectId, fromZone, [], x, pay, {}, modes);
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
        effect,
        x,
        ...(pay ? { pay } : {}),
        ...(modes ? { modes } : {}),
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
  modes?: number[],
): void {
  const o = ctx.obj(objectId);
  if (!o) throw new Error('spell object vanished');
  const face = faceOf(ctx.state, o);
  const ch = computeCharacteristics(ctx.state, o);
  const cost = withX(castCost(ctx.state, seat, o.cardId, fromZone, face.manaCost, objectId), x);
  const { spell, specs, effect, labels } = spellAsCast(face, modes);
  const extra = spell?.cost ?? {};
  const chosenModes = modes ? { modes } : {};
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
        forCost: { kind: 'cast', objectId, fromZone, name: face.name, targets, x, picks: given, ...(preference ? { pay: preference } : {}), ...chosenModes },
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
        context: { kind: 'cast', objectId, fromZone, name: face.name, targets, x, picks, ...chosenModes },
        cost: formatManaCost(cost),
        sources: manaSources(ctx.state, seat),
        suggested: result.ask,
      };
    });
    return;
  }
  payMana(ctx, seat, cost, result.tap);
  payExtraCost(ctx, seat, extra, picks);

  const scripted = ch.scripted;
  const permanent = ch.isPermanent;
  const newId = moveCard(ctx, objectId, 'stack', 'cast', { controller: seat });
  const stackId = ctx.state.counters.stackItem;
  ctx.emit(
    {
      type: 'spellCast',
      seat,
      stackId,
      objectId: newId,
      cardId: o.cardId,
      name: face.name,
      scripted,
      fromZone,
      targets,
      x,
      ...(labels ? { modeLabels: labels } : {}),
    },
    (d) => {
      d.counters.stackItem++;
      d.stack.push({
        stackId,
        kind: 'spell',
        controller: seat,
        name: face.name,
        description: scripted ? (labels ? labels.join(' + ') : spell ? 'spell' : permanent ? 'permanent' : '') : 'unscripted',
        objectId: newId,
        cardId: o.cardId,
        scripted,
        permanent,
        effect,
        targetSpecs: specs,
        targets,
        x,
        ...chosenModes,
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
