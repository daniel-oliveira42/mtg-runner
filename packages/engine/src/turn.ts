import type { GameObject, GameState, StackItem, Step, Target } from './state';
import { STEP_ORDER } from './state';
import type { CardId, ObjectId, Seat } from './ids';
import type { Choice, DecisionRequest, TargetChoiceContext } from './decisions';
import type { Effect, TargetSpec } from './effects';
import { describeEffect } from './effects';
import { computeCharacteristics, faceOf, hasFlag, matchesSelector } from './characteristics';
import {
  aliveSeats,
  changeLife,
  dealDamage,
  drawCards,
  emptyManaPools,
  fireStateTriggers,
  fireTriggers,
  moveCard,
  nextAliveAfter,
  openLoopBreak,
  pushTrigger,
  putInGraveyardOrCommandZone,
  removeModifier,
  roundLeader,
  lastAliveBefore,
  tapObject,
  type Ctx,
} from './ctx';
import { priorityOptions } from './options';
import { legalTargets, startResolution, targetStillLegal } from './interpreter';
import { evalCondition } from './conditions';
import { getRuleset } from './rules/format';
import { isLoopBreakPending, MAX_SBA_PASSES } from './runaway';
import { clearMarks } from './marks';

// ---------------------------------------------------------------------------
// Priority
// ---------------------------------------------------------------------------

function defaultPriorityHolder(state: GameState): Seat {
  const active = state.turn.active;
  return state.players[active]!.lost ? nextAliveAfter(state, active) : active;
}

export function priorityTo(ctx: Ctx, seat: Seat): void {
  ctx.set((d) => {
    d.turn.priority = seat;
    d.turn.passed = [];
  });
  requestPriority(ctx);
}

/**
 * Approximates CR 117.5 (SBAs, then triggers go on the stack, then a player
 * gets priority) without interleaving the two loops: every triggered ability
 * that fired during the SBA/event pass above is batched by controller
 * (`ctx.ts`'s `fireTriggers`), and here — right before priority would
 * otherwise be requested — batches are drained one at a time, since only one
 * `pending` can exist (ADR-003). A batch of >1 item asks its controller to
 * order it first (CR 603.3b, ADR-018); a trigger with no legal target for any
 * of its specs never reaches the stack at all (CR 603.3c).
 */
function drainTriggers(ctx: Ctx): boolean {
  if (isLoopBreakPending(ctx.state)) return true;
  while (ctx.state.triggerBatches.length > 0) {
    if (isLoopBreakPending(ctx.state)) return true;
    const batch = ctx.state.triggerBatches[0]!;
    if (!batch.ordered) {
      ctx.set((d) => {
        d.pending = {
          id: d.counters.decision++,
          seat: batch.controller,
          kind: 'order',
          items: batch.items.map((it, i) => ({ id: i, label: `${it.name} — ${describeEffect(it.ability.effect)}` })),
        };
      });
      return true;
    }
    const next = batch.items[0]!;
    ctx.set((d) => {
      const b = d.triggerBatches[0]!;
      b.items.shift();
      if (b.items.length === 0) d.triggerBatches.shift();
    });
    if (!next.ability.targets || next.ability.targets.length === 0) {
      pushTrigger(ctx, next, next.ability.effect, [], [], next.ability.condition);
      if (isLoopBreakPending(ctx.state)) return true;
      continue;
    }
    const specs = next.ability.targets;
    const legal = specs.map((spec) => legalTargets(ctx.state, spec, next.controller, next.objectId));
    if (legal.some((l) => l.length === 0)) continue;
    ctx.set((d) => {
      d.pending = {
        id: d.counters.decision++,
        seat: next.controller,
        kind: 'targets',
        context: {
          kind: 'trigger',
          objectId: next.objectId,
          cardId: next.cardId,
          controller: next.controller,
          name: next.name,
          effect: next.ability.effect,
          subject: next.subject ?? null,
          subjectPlayer: next.subjectPlayer ?? null,
          ...(next.ability.condition ? { condition: next.ability.condition } : {}),
          ...(next.abilityIndex !== undefined ? { abilityIndex: next.abilityIndex } : {}),
          ...(next.amount !== undefined ? { amount: next.amount } : {}),
        },
        specs,
        legal,
      };
    });
    return true;
  }
  return false;
}

/** Answers a pending `kind: 'order'` decision: freezes the batch's item order and lets it drain normally. */
export function finishOrder(ctx: Ctx, order: number[]): void {
  const batch = ctx.state.triggerBatches[0];
  if (!batch) throw new Error('no pending trigger order');
  const n = batch.items.length;
  if (order.length !== n || new Set(order).size !== n || order.some((i) => i < 0 || i >= n)) throw new Error('invalid order');
  ctx.set((d) => {
    const b = d.triggerBatches[0]!;
    const items = b.items;
    b.items = order.map((i) => items[i]!);
    b.ordered = true;
    d.pending = null;
  });
  requestPriority(ctx);
}

/** Called by reissuePending if a manual action lands while a trigger order is still pending — the batch is untouched, just re-ask. */
export function reissueOrder(ctx: Ctx, seat: Seat): void {
  const batch = ctx.state.triggerBatches[0];
  if (!batch) {
    requestPriority(ctx);
    return;
  }
  ctx.set((d) => {
    d.pending = {
      id: d.counters.decision++,
      seat,
      kind: 'order',
      items: batch.items.map((it, i) => ({ id: i, label: `${it.name} — ${describeEffect(it.ability.effect)}` })),
    };
  });
}

/** Puts a queued trigger's ability on the stack once its target(s) are chosen, then keeps draining. */
export function finishTrigger(
  ctx: Ctx,
  c: Extract<TargetChoiceContext, { kind: 'trigger' }>,
  specs: TargetSpec[],
  targets: Target[],
): void {
  const holder = {
    objectId: c.objectId,
    cardId: c.cardId,
    controller: c.controller,
    name: c.name,
    subject: c.subject,
    subjectPlayer: c.subjectPlayer,
    ...(c.abilityIndex !== undefined ? { abilityIndex: c.abilityIndex } : {}),
    ...(c.amount !== undefined ? { amount: c.amount } : {}),
  };
  pushTrigger(ctx, holder, c.effect, specs, targets, c.condition);
  requestPriority(ctx);
}

/**
 * Called by reissuePending after a manual action lands while a triggered
 * ability's target is still pending: recomputes legality fresh instead of
 * cancelling (a mandatory trigger can't be declined — see engine.ts).
 */
export function reissueTriggerTargets(ctx: Ctx, pending: Extract<DecisionRequest, { kind: 'targets' }>): void {
  const c = pending.context;
  if (c.kind !== 'trigger') throw new Error('reissueTriggerTargets called for a non-trigger context');
  ctx.set((d) => {
    d.pending = null;
  });
  const legal = pending.specs.map((spec) => legalTargets(ctx.state, spec, c.controller, c.objectId));
  if (legal.some((l) => l.length === 0)) {
    requestPriority(ctx);
    return;
  }
  ctx.set((d) => {
    d.pending = { id: d.counters.decision++, seat: c.controller, kind: 'targets', context: c, specs: pending.specs, legal };
  });
}

// ---------------------------------------------------------------------------
// Entering untapped (ADR-028): shock lands and snarls
// ---------------------------------------------------------------------------

function entryAbility(ctx: Ctx, objectId: ObjectId) {
  const o = ctx.obj(objectId);
  if (!o || o.zone !== 'battlefield' || !o.tapped) return null;
  const ab = faceOf(ctx.state, o).script?.abilities.find((a) => a.kind === 'entersTapped');
  return ab && ab.kind === 'entersTapped' ? { o, ab } : null;
}

/** The `enterUntapped` decision for the head of `entryChoices`, or null when there is nothing to offer. */
function entryDecision(ctx: Ctx): DecisionRequest | null {
  const head = ctx.state.entryChoices[0];
  if (!head) return null;
  const found = entryAbility(ctx, head.objectId);
  const player = ctx.state.players[head.controller]!;
  if (!found || player.lost) return null;
  const { o, ab } = found;
  const payLife = ab.orPayLife !== undefined && player.life >= ab.orPayLife ? ab.orPayLife : undefined;
  const reveal = ab.orReveal
    ? ctx.state.zones[head.controller]!.hand.filter((id) => matchesSelector(ctx.state, id, { ...ab.orReveal!, zone: 'hand' }, head.controller, null))
    : [];
  if (payLife === undefined && reveal.length === 0) return null;
  return {
    id: ctx.state.counters.decision,
    seat: head.controller,
    kind: 'enterUntapped',
    objectId: o.objectId,
    name: faceOf(ctx.state, o).name,
    ...(payLife !== undefined ? { payLife } : {}),
    ...(reveal.length ? { reveal } : {}),
  };
}

function drainEntryChoices(ctx: Ctx): boolean {
  while (ctx.state.entryChoices.length > 0) {
    const decision = entryDecision(ctx);
    if (decision) {
      ctx.set((d) => {
        d.counters.decision++;
        d.pending = decision;
      });
      return true;
    }
    ctx.set((d) => {
      d.entryChoices.shift();
    });
  }
  return false;
}

export function finishEnterUntapped(ctx: Ctx, pending: Extract<DecisionRequest, { kind: 'enterUntapped' }>, choice: Extract<Choice, { kind: 'enterUntapped' }>): void {
  const how = choice.with;
  const keepTapped = ctx.state.entryChoices[0]?.keepTapped;
  if (how === 'payLife') {
    if (pending.payLife === undefined) throw new Error('paying life is not an option here');
  } else if (how !== 'decline') {
    if (!pending.reveal?.includes(how.reveal)) throw new Error('cannot reveal that card');
  }
  ctx.set((d) => {
    d.entryChoices.shift();
    d.pending = null;
  });
  if (how === 'payLife') {
    changeLife(ctx, pending.seat, -pending.payLife!, 'loss');
    if (!keepTapped) tapObject(ctx, pending.objectId, false);
  } else if (how !== 'decline') {
    ctx.emit({ type: 'revealed', by: pending.seat, objectIds: [how.reveal], to: 'all', until: 'endOfTurn' }, (d) => {
      d.reveals = d.reveals.filter((r) => r.objectId !== how.reveal);
      d.reveals.push({ objectId: how.reveal, to: 'all', until: 'endOfTurn' });
    });
    if (!keepTapped) tapObject(ctx, pending.objectId, false);
  }
  requestPriority(ctx);
}

/** After a manual action lands mid-choice: re-offer with fresh options (the hand or life may have changed). */
export function reissueEnterUntapped(ctx: Ctx): void {
  ctx.set((d) => {
    d.pending = null;
  });
  requestPriority(ctx);
}

/** Runs SBAs, then asks the priority holder what to do (with the enumerated options). */
export function requestPriority(ctx: Ctx): void {
  checkStateBasedActions(ctx);
  if (ctx.state.over) {
    ctx.set((d) => {
      d.pending = null;
      d.turn.priority = null;
    });
    return;
  }
  if (isLoopBreakPending(ctx.state)) return;
  if (drainEntryChoices(ctx)) return;
  if (drainTriggers(ctx)) return;
  if (isLoopBreakPending(ctx.state)) return;
  let seat = ctx.state.turn.priority ?? defaultPriorityHolder(ctx.state);
  if (ctx.state.players[seat]!.lost) seat = nextAliveAfter(ctx.state, seat);
  const options = priorityOptions(ctx.state, seat);
  ctx.set((d) => {
    d.turn.priority = seat;
    d.pending = { id: d.counters.decision++, seat, kind: 'priority', step: d.turn.step, options };
  });
}

export function onPass(ctx: Ctx, seat: Seat): void {
  ctx.emit({ type: 'priorityPassed', seat }, (d) => {
    if (!d.turn.passed.includes(seat)) d.turn.passed.push(seat);
    d.pending = null;
  });
  const alive = aliveSeats(ctx.state);
  const everyonePassed = alive.every((s) => ctx.state.turn.passed.includes(s));
  if (everyonePassed) {
    if (ctx.state.stack.length > 0) {
      resolveTop(ctx);
      if (ctx.state.over) return;
      if (ctx.state.pending) return; // resolveUnscripted, or an effect waiting on a decision (ADR-030)
      priorityTo(ctx, defaultPriorityHolder(ctx.state));
    } else if (ctx.state.turn.step === 'combatDamage' && ctx.state.turn.combatDamageSubstep === 'first') {
      dealCombatDamage(ctx, 'regular');
      ctx.set((d) => {
        d.turn.combatDamageSubstep = 'regular';
      });
      priorityTo(ctx, defaultPriorityHolder(ctx.state));
    } else {
      nextStep(ctx);
    }
  } else {
    ctx.set((d) => {
      d.turn.priority = nextAliveAfter(d, seat);
    });
    requestPriority(ctx);
  }
}

/** After a non-pass action by `seat` (land, spell): passes reset, same seat keeps priority. */
export function afterPlayerAction(ctx: Ctx, seat: Seat): void {
  ctx.set((d) => {
    d.turn.passed = [];
    d.turn.priority = seat;
    d.pending = null;
  });
  requestPriority(ctx);
}

// ---------------------------------------------------------------------------
// Turn & steps
// ---------------------------------------------------------------------------

export function beginTurn(ctx: Ctx, active: Seat): void {
  const number = ctx.state.turn.number + 1;
  const leader = roundLeader(ctx.state);
  const prevActive = ctx.state.turn.active;
  // Round 1 opens with the first turn; later rounds open when turn order wraps
  // back to the (possibly shifted) round leader after the last alive seat before them.
  const round =
    number === 1
      ? 1
      : active === leader && prevActive === lastAliveBefore(ctx.state, leader)
        ? ctx.state.turn.round + 1
        : ctx.state.turn.round;
  ctx.emit({ type: 'turnBegan', turn: number, active }, (d) => {
    d.turn.number = number;
    d.turn.round = round;
    d.turn.active = active;
    d.turn.attackersDeclared = false;
    d.turn.blockersPending = [];
    d.turn.extraCombats = 0;
    d.turn.combatsThisTurn = 0;
    delete d.enteredThisTurn;
    d.players[active]!.landsPlayedThisTurn = 0;
    for (const p of d.players) {
      p.lifeGainedThisTurn = 0;
      p.lifeLostThisTurn = 0;
      p.extraLandsThisTurn = 0;
      delete p.cardsDrawnThisTurn;
    }
  });
  enterStep(ctx, 'untap');
}

export function nextStep(ctx: Ctx): void {
  emptyManaPools(ctx);
  const step = ctx.state.turn.step;
  if (step === 'cleanup') {
    beginTurn(ctx, nextAliveAfter(ctx.state, ctx.state.turn.active));
    return;
  }
  // An additional combat phase (ADR-029) runs right after the one that just ended.
  if (step === 'endCombat' && ctx.state.turn.extraCombats > 0) {
    ctx.set((d) => {
      d.turn.extraCombats--;
      d.turn.attackersDeclared = false;
      d.turn.blockersPending = [];
    });
    enterStep(ctx, 'beginCombat');
    return;
  }
  if (step === 'declareAttackers' && !ctx.state.turn.attackersDeclared) {
    enterStep(ctx, 'endCombat');
    return;
  }
  enterStep(ctx, STEP_ORDER[STEP_ORDER.indexOf(step) + 1] as Step);
}

export function enterStep(ctx: Ctx, step: Step): void {
  const active = ctx.state.turn.active;
  ctx.emit({ type: 'stepBegan', step, active }, (d) => {
    d.turn.step = step;
    d.turn.passed = [];
    d.turn.priority = null;
    // Table mode: nothing is asked but library sessions, and a step never closes one (R12).
    if (d.play !== 'table') d.pending = null;
  });
  // Table mode: the step is only a marker the table moves by hand — nothing untaps, draws or triggers.
  if (ctx.state.play === 'table') return;
  const ruleset = getRuleset(ctx.state.format);

  switch (step) {
    case 'untap': {
      for (const id of [...ctx.state.battlefield]) {
        const o = ctx.obj(id);
        if (!o || o.controller !== active) continue;
        if (o.modifiers.some((m) => m.flags?.includes('doesntUntap'))) continue;
        if (o.tapped) tapObject(ctx, id, false);
      }
      ctx.set((d) => {
        for (const id of d.battlefield) {
          const o = d.objects[id];
          if (o && o.controller === active) o.summoningSick = false;
        }
      });
      enterStep(ctx, 'upkeep');
      return;
    }
    case 'upkeep':
      fireTriggers(ctx, { on: 'beginningOfUpkeep', active });
      priorityTo(ctx, active);
      return;
    case 'draw': {
      const skip = ctx.state.turn.number === 1 && ruleset.skipFirstDraw(ctx.state.players.length);
      if (!skip) drawCards(ctx, active, 1);
      priorityTo(ctx, active);
      return;
    }
    case 'main1':
    case 'main2':
    case 'end':
      if (step === 'end') {
        // CR 724.2: the monarch draws at the beginning of their end step. Drawn directly
        // rather than as a stack trigger — nothing at this table responds to it (ADR-030).
        if (ctx.state.designations.monarch === active) drawCards(ctx, active, 1);
        fireTriggers(ctx, { on: 'endStep', active });
      }
      priorityTo(ctx, active);
      return;
    case 'beginCombat':
      ctx.set((d) => {
        d.turn.combatsThisTurn = (d.turn.combatsThisTurn ?? 0) + 1;
      });
      fireTriggers(ctx, { on: 'beginningOfCombat', active });
      priorityTo(ctx, active);
      return;
    case 'declareAttackers': {
      const candidates = attackerCandidates(ctx.state, active);
      if (candidates.length === 0) {
        ctx.emit({ type: 'attackersDeclared', seat: active, attackers: [] }, (d) => {
          d.turn.attackersDeclared = false;
        });
        priorityTo(ctx, active);
        return;
      }
      ctx.set((d) => {
        d.pending = { id: d.counters.decision++, seat: active, kind: 'attackers', candidates, planeswalkers: attackablePlaneswalkers(ctx.state, active) };
      });
      return;
    }
    case 'declareBlockers': {
      const attacked = [...new Set(attackers(ctx.state).map((a) => a.attacking as Seat))];
      const n = ctx.state.players.length;
      attacked.sort((a, b) => ((a - active + n) % n) - ((b - active + n) % n));
      const defenders = attacked.filter((s) => blockerCandidates(ctx.state, s).length > 0);
      ctx.set((d) => {
        d.turn.blockersPending = defenders;
      });
      askNextBlockers(ctx);
      return;
    }
    case 'combatDamage': {
      const hasFirstStrikers = combatParticipants(ctx.state).some((o) => {
        const kw = computeCharacteristics(ctx.state, o).keywords;
        return kw.includes('first strike') || kw.includes('double strike');
      });
      dealCombatDamage(ctx, hasFirstStrikers ? 'first' : 'regular');
      ctx.set((d) => {
        d.turn.combatDamageSubstep = hasFirstStrikers ? 'first' : null;
      });
      priorityTo(ctx, active);
      return;
    }
    case 'endCombat':
      ctx.emit({ type: 'combatEnded' }, (d) => {
        for (const o of Object.values(d.objects)) {
          o.attacking = null;
          delete o.attackingPlaneswalker;
          o.blocked = false;
          o.blocking = [];
        }
        d.turn.combatDamageSubstep = null;
      });
      priorityTo(ctx, active);
      return;
    case 'cleanup': {
      beginCleanupDiscard(ctx);
      return;
    }
  }
}

// ---------------------------------------------------------------------------
// Cleanup hand-size discard (CR 514.1) — runs before the rest of cleanup
// (CR 514.2: damage/"until end of turn" cleanup, in finishCleanup below).
// Only the active seat is ever checked here, per CR 514.1 — but discardPending
// is shaped as a queue, like blockersPending, so a future "each player
// discards" effect can reuse it without changing its shape.
// ---------------------------------------------------------------------------

/** The ruleset's limit, unless the seat controls something saying "You have no maximum hand size." */
function maxHandSizeFor(state: GameState, seat: Seat): number {
  const unlimited = state.battlefield.some((id) => {
    const o = state.objects[id];
    return !!o && o.controller === seat && !!faceOf(state, o).script?.abilities.some((a) => a.kind === 'noMaxHandSize');
  });
  return unlimited ? Infinity : getRuleset(state.format).maxHandSize(state.players.length);
}

function beginCleanupDiscard(ctx: Ctx): void {
  const active = ctx.state.turn.active;
  const max = maxHandSizeFor(ctx.state, active);
  const pending = ctx.state.zones[active]!.hand.length > max ? [active] : [];
  ctx.set((d) => {
    d.turn.discardPending = pending;
  });
  askNextDiscard(ctx);
}

function askNextDiscard(ctx: Ctx): void {
  const seat = ctx.state.turn.discardPending[0];
  if (seat === undefined) {
    finishCleanup(ctx);
    return;
  }
  const max = maxHandSizeFor(ctx.state, seat);
  const hand = ctx.state.zones[seat]!.hand;
  ctx.set((d) => {
    d.pending = { id: d.counters.decision++, seat, kind: 'discard', count: hand.length - max, candidates: [...hand] };
  });
}

export function declareDiscard(ctx: Ctx, seat: Seat, objectIds: ObjectId[]): void {
  const hand = ctx.state.zones[seat]!.hand;
  const max = maxHandSizeFor(ctx.state, seat);
  const expected = hand.length - max;
  if (objectIds.length !== expected) throw new Error(`must discard exactly ${expected} card(s)`);
  if (new Set(objectIds).size !== objectIds.length) throw new Error('cannot discard the same card twice');
  for (const id of objectIds) if (!hand.includes(id)) throw new Error(`card ${id} is not in hand`);
  for (const id of objectIds) moveCard(ctx, id, 'graveyard', 'discard');
  ctx.emit({ type: 'discarded', seat, objectIds }, (d) => {
    d.turn.discardPending = d.turn.discardPending.filter((s) => s !== seat);
    d.pending = null;
  });
  askNextDiscard(ctx);
}

/** Called by reissuePending after a manual action changes the hand while a discard is still pending. */
export function reissueDiscard(ctx: Ctx, seat: Seat): void {
  if (ctx.state.players[seat]!.lost) {
    ctx.set((d) => {
      d.turn.discardPending = d.turn.discardPending.filter((s) => s !== seat);
      d.pending = null;
    });
    askNextDiscard(ctx);
    return;
  }
  const max = maxHandSizeFor(ctx.state, seat);
  const hand = ctx.state.zones[seat]!.hand;
  const count = hand.length - max;
  if (count <= 0) {
    // a manual discard already closed the gap before this reissue
    ctx.set((d) => {
      d.turn.discardPending = d.turn.discardPending.filter((s) => s !== seat);
      d.pending = null;
    });
    askNextDiscard(ctx);
    return;
  }
  ctx.set((d) => {
    d.pending = { id: d.counters.decision++, seat, kind: 'discard', count, candidates: [...hand] };
  });
}

function finishCleanup(ctx: Ctx): void {
  ctx.set((d) => {
    for (const o of Object.values(d.objects)) {
      o.damage = 0;
      o.deathtouched = false;
    }
  });
  expireEndOfTurn(ctx);
  nextStep(ctx);
}

/** What lasts "until end of turn" stops lasting: reveals, play permissions, modifiers. */
export function expireEndOfTurn(ctx: Ctx): void {
  ctx.set((d) => {
    d.reveals = d.reveals.filter((r) => r.until !== 'endOfTurn');
    const { active, number } = d.turn;
    for (const o of Object.values(d.objects)) {
      const grant = o.mayPlay;
      if (!grant) continue;
      if (grant.until === 'endOfTurn' || (grant.until === 'yourNextTurn' && active === grant.seat && number > grant.grantedTurn)) delete o.mayPlay;
    }
  });
  for (const o of Object.values(ctx.state.objects)) {
    for (const m of o.modifiers) if (m.until === 'endOfTurn') removeModifier(ctx, o.objectId, m.id);
  }
}

/**
 * Table mode: the turn goes to the next seat alive (the same seat in the
 * goldfish), the marker back to `untap`. Only what has an expiry expires and
 * the hand-kept mana counters go back to zero — nothing untaps, draws,
 * discards or triggers.
 */
export function passTableTurn(ctx: Ctx): void {
  expireEndOfTurn(ctx);
  clearMarks(ctx, null);
  for (const p of ctx.state.players) {
    for (const [counter, total] of Object.entries(p.counters)) {
      if (!counter.startsWith('mana:') || total === 0) continue;
      ctx.emit({ type: 'playerCounterChanged', seat: p.seat, counter, delta: -total, total: 0 }, (d) => {
        delete d.players[p.seat]!.counters[counter];
      });
    }
  }
  beginTurn(ctx, nextAliveAfter(ctx.state, ctx.state.turn.active));
}

// ---------------------------------------------------------------------------
// Combat
// ---------------------------------------------------------------------------

export function attackers(state: GameState) {
  return state.battlefield.map((id) => state.objects[id]!).filter((o) => o && o.attacking !== null);
}

export function attackerCandidates(state: GameState, seat: Seat): { objectId: ObjectId; name: string; defenders: Seat[] }[] {
  const defenders = aliveSeats(state).filter((s) => s !== seat);
  if (defenders.length === 0) return [];
  const out: { objectId: ObjectId; name: string; defenders: Seat[] }[] = [];
  for (const id of state.battlefield) {
    const o = state.objects[id];
    if (!o || o.controller !== seat || o.tapped) continue;
    const ch = computeCharacteristics(state, o);
    if (!ch.isCreature) continue;
    if (o.summoningSick && !ch.keywords.includes('haste')) continue;
    if (ch.keywords.includes('defender')) continue;
    if (hasFlag(state, o, 'cantAttack')) continue;
    out.push({ objectId: id, name: ch.name, defenders });
  }
  return out;
}

export function blockerCandidates(state: GameState, seat: Seat): { objectId: ObjectId; name: string; canBlock: ObjectId[] }[] {
  const incoming = attackers(state).filter((a) => a.attacking === seat);
  if (incoming.length === 0) return [];
  const out: { objectId: ObjectId; name: string; canBlock: ObjectId[] }[] = [];
  for (const id of state.battlefield) {
    const o = state.objects[id];
    if (!o || o.controller !== seat || o.tapped) continue;
    const ch = computeCharacteristics(state, o);
    if (!ch.isCreature) continue;
    if (hasFlag(state, o, 'cantBlock')) continue;
    const canBlock = incoming
      .filter((a) => {
        if (hasFlag(state, a, 'unblockable')) return false;
        const ach = computeCharacteristics(state, a);
        if (ach.keywords.includes('flying') && !ch.keywords.includes('flying') && !ch.keywords.includes('reach')) return false;
        return true; // "can't be blocked" / protection: M1 (menace is enforced as a blocker-count check in declareBlockers)
      })
      .map((a) => a.objectId);
    if (canBlock.length) out.push({ objectId: id, name: ch.name, canBlock });
  }
  return out;
}

/** Planeswalkers an attacker of `seat` may attack instead of their controller (ADR-033). */
export function attackablePlaneswalkers(state: GameState, seat: Seat): { objectId: ObjectId; name: string; controller: Seat }[] {
  return state.battlefield.flatMap((id) => {
    const o = state.objects[id];
    if (!o || o.controller === seat || state.players[o.controller]!.lost) return [];
    const ch = computeCharacteristics(state, o);
    return ch.types.includes('Planeswalker') ? [{ objectId: id, name: ch.name, controller: o.controller }] : [];
  });
}

export function declareAttackers(ctx: Ctx, seat: Seat, declared: { objectId: ObjectId; defender: Seat; planeswalker?: ObjectId }[]): void {
  const candidates = attackerCandidates(ctx.state, seat);
  const walkers = attackablePlaneswalkers(ctx.state, seat);
  for (const a of declared) {
    const c = candidates.find((x) => x.objectId === a.objectId);
    if (!c) throw new Error(`cannot attack with ${a.objectId}`);
    if (!c.defenders.includes(a.defender)) throw new Error(`cannot attack seat ${a.defender}`);
    if (a.planeswalker !== undefined && !walkers.some((w) => w.objectId === a.planeswalker && w.controller === a.defender)) {
      throw new Error(`cannot attack planeswalker ${a.planeswalker}`);
    }
  }
  const ids = declared.map((a) => a.objectId);
  ctx.emit({ type: 'attackersDeclared', seat, attackers: declared }, (d) => {
    for (const a of declared) {
      d.objects[a.objectId]!.attacking = a.defender;
      if (a.planeswalker !== undefined) d.objects[a.objectId]!.attackingPlaneswalker = a.planeswalker;
    }
    d.turn.attackersDeclared = declared.length > 0;
    d.pending = null;
  });
  for (const id of ids) {
    const o = ctx.obj(id)!;
    if (!computeCharacteristics(ctx.state, o).keywords.includes('vigilance')) tapObject(ctx, id, true);
  }
  if (ids.length) fireTriggers(ctx, { on: 'attacks', attackers: ids });
  priorityTo(ctx, seat);
}

export function askNextBlockers(ctx: Ctx): void {
  const seat = ctx.state.turn.blockersPending[0];
  if (seat === undefined) {
    priorityTo(ctx, ctx.state.turn.active);
    return;
  }
  const candidates = blockerCandidates(ctx.state, seat);
  const atk = attackers(ctx.state)
    .filter((a) => a.attacking === seat)
    .map((a) => ({ objectId: a.objectId, name: computeCharacteristics(ctx.state, a).name, attacking: a.attacking as Seat }));
  ctx.set((d) => {
    d.pending = { id: d.counters.decision++, seat, kind: 'blockers', attackers: atk, candidates };
  });
}

export function declareBlockers(ctx: Ctx, seat: Seat, declared: { blocker: ObjectId; attacker: ObjectId }[]): void {
  const candidates = blockerCandidates(ctx.state, seat);
  const used = new Set<ObjectId>();
  for (const b of declared) {
    const c = candidates.find((x) => x.objectId === b.blocker);
    if (!c) throw new Error(`cannot block with ${b.blocker}`);
    if (!c.canBlock.includes(b.attacker)) throw new Error(`${b.blocker} cannot block ${b.attacker}`);
    if (used.has(b.blocker)) throw new Error(`${b.blocker} declared twice`); // a blocker can only block one attacker
    used.add(b.blocker);
  }
  const byAttacker = new Map<ObjectId, number>();
  for (const b of declared) byAttacker.set(b.attacker, (byAttacker.get(b.attacker) ?? 0) + 1);
  for (const [attackerId, count] of byAttacker) {
    const atk = ctx.obj(attackerId);
    if (atk && computeCharacteristics(ctx.state, atk).keywords.includes('menace') && count < 2) {
      throw new Error(`${attackerId} has menace and must be blocked by two or more creatures`);
    }
  }
  ctx.emit({ type: 'blockersDeclared', seat, blockers: declared }, (d) => {
    for (const b of declared) {
      d.objects[b.blocker]!.blocking = [b.attacker];
      const atk = d.objects[b.attacker];
      if (atk) atk.blocked = true;
    }
    d.turn.blockersPending = d.turn.blockersPending.filter((s) => s !== seat);
    d.pending = null;
  });
  askNextBlockers(ctx);
}

/** Attackers and blockers currently in combat — used to decide whether a first-strike sub-phase is needed. */
function combatParticipants(state: GameState) {
  return state.battlefield.map((id) => state.objects[id]!).filter((o) => o && (o.attacking !== null || o.blocking.length > 0));
}

function dealsDamageInPhase(keywords: string[], phase: 'first' | 'regular'): boolean {
  const firstStrike = keywords.includes('first strike');
  const doubleStrike = keywords.includes('double strike');
  return phase === 'first' ? firstStrike || doubleStrike : !firstStrike || doubleStrike;
}

/**
 * Damage assignment order among an attacker's blockers = declaration order (the order
 * `blockers` is collected in, i.e. battlefield/timestamp order) — a M1 simplification kept
 * from before trample existed, rather than a `DecisionRequest.kind` letting the attacking
 * player choose (CR 509.2). Documented in ADR-017.
 */
function dealCombatDamage(ctx: Ctx, phase: 'first' | 'regular'): void {
  const state = ctx.state;
  const plan: { source: ObjectId; target: Target; amount: number }[] = [];
  for (const a of attackers(state)) {
    const ach = computeCharacteristics(state, a);
    const blockers = state.battlefield
      .map((id) => state.objects[id]!)
      .filter((o) => o && o.blocking.includes(a.objectId));

    if (dealsDamageInPhase(ach.keywords, phase)) {
      const power = Math.max(0, ach.power ?? 0);
      const trample = ach.keywords.includes('trample');
      // The player, or the planeswalker it attacks — which deals nothing if it left combat (CR 506.4).
      const defended = combatDefender(state, a);
      if (!a.blocked) {
        if (defended) plan.push({ source: a.objectId, target: defended, amount: power });
      } else if (blockers.length === 0) {
        // Blocked, but every blocker is already gone (e.g. first strike killed them) — CR
        // 510.1c: without trample the damage is simply lost; with trample it all tramples over.
        if (trample && defended) plan.push({ source: a.objectId, target: defended, amount: power });
      } else {
        let remaining = power;
        blockers.forEach((b, i) => {
          const bch = computeCharacteristics(state, b);
          const lethal = ach.keywords.includes('deathtouch') ? 1 : Math.max(1, (bch.toughness ?? 0) - b.damage);
          const isLast = i === blockers.length - 1;
          const amount = trample ? Math.min(remaining, lethal) : isLast ? remaining : Math.min(remaining, lethal);
          remaining -= amount;
          plan.push({ source: a.objectId, target: { kind: 'object', objectId: b.objectId }, amount });
        });
        if (trample && remaining > 0 && defended) plan.push({ source: a.objectId, target: defended, amount: remaining });
      }
    }
    for (const b of blockers) {
      const bch = computeCharacteristics(state, b);
      if (dealsDamageInPhase(bch.keywords, phase)) {
        plan.push({ source: b.objectId, target: { kind: 'object', objectId: a.objectId }, amount: Math.max(0, bch.power ?? 0) });
      }
    }
  }
  for (const p of plan) dealDamage(ctx, p.source, p.target, p.amount, true);
  const hits: { source: ObjectId; player: Seat; amount: number }[] = [];
  for (const p of plan) {
    if (p.target.kind !== 'player' || p.amount <= 0) continue;
    const seat = p.target.seat;
    const src = ctx.obj(p.source);
    if (src && ctx.state.designations.monarch === seat && src.controller !== seat && !ctx.state.players[seat]!.lost) {
      // CR 724.2: combat damage to the monarch makes the attacking player the monarch.
      ctx.emit({ type: 'designationChanged', designation: 'monarch', seat: src.controller }, (d) => {
        d.designations.monarch = src.controller;
      });
    }
    if (src) hits.push({ source: p.source, player: seat, amount: p.amount });
  }
  // Everything dealt in one damage step triggers at once (CR 510.2) — "one or more" sees it together (ADR-036).
  if (hits.length) fireTriggers(ctx, { on: 'dealsCombatDamage', hits });
}

function combatDefender(state: GameState, a: GameObject): Target | null {
  if (a.attacking === null || state.players[a.attacking]!.lost) return null;
  if (a.attackingPlaneswalker == null) return { kind: 'player', seat: a.attacking };
  const pw = state.objects[a.attackingPlaneswalker];
  if (!pw || pw.zone !== 'battlefield' || pw.controller !== a.attacking) return null;
  return { kind: 'object', objectId: pw.objectId };
}

/** Resolution is over (or stopped for a decision): the active player gets priority again. */
export function afterResolution(ctx: Ctx): void {
  priorityTo(ctx, defaultPriorityHolder(ctx.state));
}

// ---------------------------------------------------------------------------
// State-based actions
// ---------------------------------------------------------------------------

export function checkStateBasedActions(ctx: Ctx): void {
  if (ctx.state.play === 'table') return checkTableOver(ctx);
  const ruleset = getRuleset(ctx.state.format);
  let changed = true;
  let passes = 0;
  while (changed) {
    if (++passes > MAX_SBA_PASSES) {
      openLoopBreak(ctx, 'sba');
      return;
    }
    if (isLoopBreakPending(ctx.state)) return;
    changed = false;
    ctx.beginMoveBatch();
    // CR 704.5n: an Equipment attached to something that isn't a creature (any more) becomes unattached (ADR-031).
    for (const id of [...ctx.state.battlefield]) {
      const o = ctx.obj(id);
      if (!o || o.attachedTo === null) continue;
      if (!computeCharacteristics(ctx.state, o).subtypes.includes('Equipment')) continue;
      const host = ctx.obj(o.attachedTo);
      if (host && host.zone === 'battlefield' && computeCharacteristics(ctx.state, host).isCreature) continue;
      ctx.emit({ type: 'attached', objectId: id, to: null }, (d) => {
        d.objects[id]!.attachedTo = null;
      });
      changed = true;
    }
    for (const id of [...ctx.state.battlefield]) {
      const o = ctx.obj(id);
      if (!o) continue;
      const ch = computeCharacteristics(ctx.state, o);
      // CR 704.5i: a planeswalker with no loyalty counters goes to its owner's graveyard (ADR-033).
      if (ch.types.includes('Planeswalker') && !ch.isCreature && (o.counters.loyalty ?? 0) <= 0) {
        putInGraveyardOrCommandZone(ctx, id, 'sba');
        changed = true;
        continue;
      }
      if (!ch.isCreature) continue;
      const t = ch.toughness ?? 0;
      if (t <= 0) {
        putInGraveyardOrCommandZone(ctx, id, 'sba');
        changed = true;
      } else if ((o.damage >= t || (o.deathtouched && o.damage > 0)) && !ch.keywords.includes('indestructible')) {
        putInGraveyardOrCommandZone(ctx, id, 'destroy');
        changed = true;
      }
    }
    for (const p of ctx.state.players) {
      if (p.lost) continue;
      let reason: string | null = null;
      if (p.life <= 0) reason = 'life';
      else if (p.drewFromEmpty) reason = 'drewFromEmptyLibrary';
      else if ((p.counters.poison ?? 0) >= 10) reason = 'poison';
      else if (ruleset.commanderDamageLoss !== null && Object.values(p.commanderDamage).some((v) => v >= ruleset.commanderDamageLoss!))
        reason = 'commanderDamage';
      if (reason) {
        losePlayer(ctx, p.seat, reason);
        changed = true;
      }
    }
  }
  fireStateTriggers(ctx);
  const alive = aliveSeats(ctx.state);
  if (!ctx.state.over && alive.length <= 1) {
    ctx.emit({ type: 'gameEnded', winner: alive[0] ?? null }, (d) => {
      d.over = { winner: alive[0] ?? null };
      d.pending = null;
      d.marks = [];
      d.open = []; // ADR-051: a concede ending the game during the pregame must not leave stale requests around
    });
  }
}

/**
 * Table mode has no state-based actions: life, poison, commander damage,
 * toughness and the legend rule eliminate or destroy nothing. A game ends only
 * when people leave it — one left standing at a table of two or more, nobody
 * left in the goldfish.
 */
function checkTableOver(ctx: Ctx): void {
  if (ctx.state.over) return;
  const alive = aliveSeats(ctx.state);
  const ends = ctx.state.players.length === 1 ? alive.length === 0 : alive.length <= 1;
  if (!ends) return;
  ctx.emit({ type: 'gameEnded', winner: alive[0] ?? null }, (d) => {
    d.over = { winner: alive[0] ?? null };
    d.pending = null;
    d.marks = [];
    d.open = [];
  });
}

/** A player leaves: everything they own leaves the game in one event (CR 800.4a). */
export function losePlayer(ctx: Ctx, seat: Seat, reason: string): void {
  const removed = Object.values(ctx.state.objects)
    .filter((o) => ctx.state.cards[o.cardId]!.owner === seat)
    .map((o) => o.objectId);
  ctx.emit({ type: 'playerLost', seat, reason, removedObjectIds: removed }, (d) => {
    d.players[seat]!.lost = true;
    d.players[seat]!.lostReason = reason;
    for (const id of removed) delete d.objects[id];
    d.battlefield = d.battlefield.filter((id) => !removed.includes(id));
    d.stack = d.stack.filter((s) => s.controller !== seat && !(s.objectId !== null && removed.includes(s.objectId)));
    const z = d.zones[seat]!;
    z.library = [];
    z.hand = [];
    z.graveyard = [];
    z.exile = [];
    z.command = [];
    for (const o of Object.values(d.objects)) o.blocking = o.blocking.filter((x) => !removed.includes(x));
    d.turn.passed = d.turn.passed.filter((s) => s !== seat);
    d.turn.blockersPending = d.turn.blockersPending.filter((s) => s !== seat);
    d.turn.discardPending = d.turn.discardPending.filter((s) => s !== seat);
    d.reveals = d.reveals.filter((r) => !removed.includes(r.objectId));
    d.emblems = d.emblems.filter((e) => e.controller !== seat);
    d.entryChoices = d.entryChoices.filter((e) => e.controller !== seat);
    // CR 724.4 / 725.4: the active player takes the monarchy or the initiative
    // over, or the next player in turn order when the one leaving is active.
    const heir = d.turn.active !== seat ? d.turn.active : nextAliveAfter(d, seat);
    if (d.designations.monarch === seat) d.designations.monarch = heir === seat ? null : heir;
    if (d.designations.initiative === seat) d.designations.initiative = heir === seat ? null : heir;
  });
  // CR 800.4a: control effects held by the one leaving end — what they borrowed goes back to its owner
  for (const id of ctx.state.battlefield) {
    const o = ctx.state.objects[id]!;
    if (o.controller !== seat) continue;
    const owner = ctx.state.cards[o.cardId]!.owner;
    ctx.emit({ type: 'controllerChanged', objectId: id, controller: owner }, (d) => {
      d.objects[id]!.controller = owner;
    });
  }
}

// ---------------------------------------------------------------------------
// Stack resolution
// ---------------------------------------------------------------------------

export function resolveTop(ctx: Ctx): void {
  const item = ctx.state.stack[ctx.state.stack.length - 1];
  if (!item) return;
  ctx.set((d) => {
    d.stack.pop();
  });

  if (item.kind === 'triggered' || item.kind === 'activated') {
    // CR 608.2b: a target chosen when the ability was put on the stack may
    // have become illegal by the time it resolves — fizzles the same way for
    // a triggered ability (targetSpecs/targets populated by finishTrigger,
    // turn.ts) as for an activated one.
    const stillLegal = item.targetSpecs.map((spec, i) =>
      item.targets[i] ? targetStillLegal(ctx.state, spec, item.targets[i]!, item.controller, item.objectId) : false,
    );
    if (item.targetSpecs.length > 0 && stillLegal.every((x) => !x)) {
      ctx.emit({ type: 'spellFizzled', stackId: item.stackId, name: item.name });
      return;
    }
    const targets: Target[] = item.targets.map((t, i) => (stillLegal[i] ? t : { kind: 'object', objectId: -1 }));
    const env = {
      controller: item.controller,
      self: item.objectId,
      targets,
      // a permanent's triggered ability reads the X it was cast with (CR 107.3m, ADR-037)
      x: item.kind === 'triggered' && item.objectId !== null ? (ctx.obj(item.objectId)?.xPaid ?? 0) : item.x,
      subject: item.subject ?? null,
      subjectPlayer: item.subjectPlayer ?? null,
      ...(item.abilityIndex !== undefined ? { abilityIndex: item.abilityIndex } : {}),
      ...(item.amount !== undefined ? { amount: item.amount } : {}),
      ...(item.chosen ? { chosen: item.chosen } : {}),
    };
    // "If this is the fourth time this ability has resolved this turn" counts this time too (ADR-032).
    if (item.abilityIndex !== undefined && item.objectId !== null && ctx.obj(item.objectId)) {
      const index = item.abilityIndex;
      const self = item.objectId;
      ctx.set((d) => {
        const o = d.objects[self]!;
        if (!o.resolved || o.resolved.turn !== d.turn.number) o.resolved = { turn: d.turn.number, counts: {} };
        o.resolved.counts[index] = (o.resolved.counts[index] ?? 0) + 1;
      });
    }
    // CR 603.4: an intervening "if" that stopped being true does nothing.
    const effect = item.condition && !evalCondition(ctx.state, item.condition, env) ? null : item.effect;
    startResolution(ctx, env, effect, { kind: 'ability', stackId: item.stackId, name: item.name, controller: item.controller, cardId: item.cardId! });
    return;
  }

  const objectId = item.objectId as ObjectId;
  if (item.permanent) {
    const newId = moveCard(ctx, objectId, 'battlefield', 'resolve', {
      controller: item.controller,
      ...(item.castFrom ? { enteredFrom: item.castFrom } : {}),
      ...(item.x ? { x: item.x } : {}),
    });
    ctx.emit({ type: 'spellResolved', stackId: item.stackId, name: item.name, controller: item.controller });
    if (!item.scripted) askResolveUnscripted(ctx, item, newId);
    return;
  }
  if (isLoopBreakPending(ctx.state)) return;
  if (!item.scripted) {
    const newId = moveCard(ctx, objectId, 'graveyard', 'resolve');
    ctx.emit({ type: 'unscriptedResolved', stackId: item.stackId, name: item.name, controller: item.controller });
    askResolveUnscripted(ctx, item, newId);
    return;
  }
  const stillLegal = item.targetSpecs.map((spec, i) =>
    item.targets[i] ? targetStillLegal(ctx.state, spec, item.targets[i]!, item.controller, objectId) : false,
  );
  if (item.targetSpecs.length > 0 && stillLegal.every((x) => !x)) {
    ctx.emit({ type: 'spellFizzled', stackId: item.stackId, name: item.name });
    moveCard(ctx, objectId, 'graveyard', 'fizzle');
    return;
  }
  // Illegal targets keep their slot (so {target: i} refs stay aligned) but point at nothing the
  // interpreter will find: a vanished object, or a lost player, both already ignored downstream.
  const targets: Target[] = item.targets.map((t, i) => (stillLegal[i] ? t : { kind: 'object', objectId: -1 }));
  startResolution(ctx, { controller: item.controller, self: objectId, targets, x: item.x }, item.effect, {
    kind: 'spell',
    stackId: item.stackId,
    name: item.name,
    controller: item.controller,
    objectId,
  });
}

/** Pause so the controller can execute cardboard text (ADR-027). */
export function askResolveUnscripted(ctx: Ctx, item: StackItem, objectId: ObjectId | null): void {
  if (isLoopBreakPending(ctx.state) || ctx.state.over) return;
  const o = objectId !== null ? ctx.obj(objectId) : undefined;
  const face = o ? faceOf(ctx.state, o) : undefined;
  const oracleText = face?.oracleText ?? '';
  const manualText = face?.script?.manualText ?? [];
  ctx.set((d) => {
    d.pending = {
      id: d.counters.decision++,
      seat: item.controller,
      kind: 'resolveUnscripted',
      name: item.name,
      stackId: item.stackId,
      objectId,
      permanent: item.permanent,
      oracleText,
      ...(manualText.length ? { manualText: [...manualText] } : {}),
    };
  });
}

/** Re-ask the same cardboard resolution after a manual action (do not cancel — the spell already resolved). */
export function reissueResolveUnscripted(ctx: Ctx, pending: Extract<DecisionRequest, { kind: 'resolveUnscripted' }>): void {
  ctx.set((d) => {
    d.pending = { ...pending, id: d.counters.decision++ };
  });
}
