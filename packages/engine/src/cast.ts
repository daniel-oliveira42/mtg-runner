import type { Target } from './state';
import type { ObjectId, Seat } from './ids';
import type { PriorityOption } from './decisions';
import { parseManaCost } from './cards';
import { computeCharacteristics, faceOf } from './characteristics';
import { moveCard, tapObject, type Ctx } from './ctx';
import { legalTargets, sameTarget } from './interpreter';
import { autoPay, manaSources } from './options';
import { afterPlayerAction, requestPriority } from './turn';

type CastOption = Extract<PriorityOption, { kind: 'cast' }>;

export function playLand(ctx: Ctx, seat: Seat, objectId: ObjectId): void {
  const newId = moveCard(ctx, objectId, 'battlefield', 'play', { controller: seat });
  ctx.emit({ type: 'landPlayed', seat, objectId: newId }, (d) => {
    d.players[seat]!.landsPlayedThisTurn++;
  });
  afterPlayerAction(ctx, seat);
}

/** Either asks for targets (pending 'targets') or casts immediately. */
export function beginCast(ctx: Ctx, seat: Seat, option: CastOption, payWith?: ObjectId[]): void {
  const o = ctx.obj(option.objectId);
  if (!o) throw new Error('spell object vanished');
  const face = faceOf(ctx.state, o);
  const spell = face.script?.abilities.find((a) => a.kind === 'spell');
  const specs = spell?.kind === 'spell' ? (spell.targets ?? []) : [];
  if (specs.length === 0) {
    finishCast(ctx, seat, option.objectId, option.fromZone, [], payWith);
    return;
  }
  const legal = specs.map((spec) => legalTargets(ctx.state, spec, seat, option.objectId));
  ctx.set((d) => {
    d.pending = {
      id: d.counters.decision++,
      seat,
      kind: 'targets',
      context: {
        kind: 'cast',
        objectId: option.objectId,
        fromZone: option.fromZone,
        name: face.name,
        effect: spell?.kind === 'spell' ? spell.effect : null,
        ...(payWith ? { payWith } : {}),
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
  fromZone: 'hand' | 'command',
  targets: Target[],
  payWith?: ObjectId[],
): void {
  const o = ctx.obj(objectId);
  if (!o) throw new Error('spell object vanished');
  const face = faceOf(ctx.state, o);
  const ch = computeCharacteristics(ctx.state, o);
  const cost = parseManaCost(face.manaCost);
  if (fromZone === 'command') cost.generic += 2 * (ctx.state.players[seat]!.commanderCasts[o.cardId] ?? 0);

  let pay: ObjectId[];
  if (payWith) {
    const sources = manaSources(ctx.state, seat);
    for (const id of payWith) if (!sources.some((l) => l.id === id)) throw new Error(`cannot pay with ${id}`);
    const value = cost.generic + Object.values(cost.pips).reduce((a, b) => a + b, 0);
    if (payWith.length < value) throw new Error('not enough mana');
    pay = payWith; // color correctness of an explicit payment: M1
  } else {
    const auto = autoPay(ctx.state, seat, cost);
    if (!auto) throw new Error('cannot pay mana cost');
    pay = auto;
  }
  for (const id of pay) tapObject(ctx, id, true);
  if (pay.length) ctx.emit({ type: 'manaPaid', seat, tapped: pay, cost: face.manaCost ?? '' });

  const spell = face.script?.abilities.find((a) => a.kind === 'spell');
  const scripted = ch.scripted;
  const permanent = ch.isPermanent;
  const newId = moveCard(ctx, objectId, 'stack', 'cast', { controller: seat });
  const stackId = ctx.state.counters.stackItem;
  const specs = spell?.kind === 'spell' ? (spell.targets ?? []) : [];
  ctx.emit(
    { type: 'spellCast', seat, stackId, objectId: newId, cardId: o.cardId, name: face.name, scripted, fromZone, targets },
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
      });
      if (fromZone === 'command') {
        const p = d.players[seat]!;
        p.commanderCasts[o.cardId] = (p.commanderCasts[o.cardId] ?? 0) + 1;
      }
    },
  );
  afterPlayerAction(ctx, seat);
}

export function cancelCast(ctx: Ctx): void {
  ctx.set((d) => {
    d.pending = null;
  });
  requestPriority(ctx);
}
