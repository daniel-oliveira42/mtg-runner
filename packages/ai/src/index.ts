/**
 * Controllers never compute legality: they pick among the options the engine
 * enumerated in the DecisionRequest. That is what keeps them small.
 */
import {
  effectPolarity,
  nextInt,
  seedRng,
  type Ability,
  type Choice,
  type DecisionRequest,
  type Effect,
  type ObjectId,
  type ObjectView,
  type PlayerController,
  type PlayerView,
  type RngState,
  type Seat,
  type Target,
} from '@mtg-runner/engine';

const randomPayPreference = (rng: RngState, view: PlayerView, seat: Seat) => {
  const sources = view.players[seat]?.manaSources ?? [];
  if (sources.length === 0 || nextInt(rng, 2) === 0) return undefined;
  const prefer = sources.filter(() => nextInt(rng, 2) === 1).map((s) => s.objectId);
  return { prefer, confirmCreatures: nextInt(rng, 2) === 1 };
};

// ---------------------------------------------------------------------------
// RandomController — a fuzzer. Any illegal choice it makes is an engine bug.
// ---------------------------------------------------------------------------

export class RandomController implements PlayerController {
  private rng: RngState;
  constructor(seed: number, private passBias = 0.3) {
    this.rng = seedRng(seed);
  }
  private pick<T>(arr: T[]): T {
    return arr[nextInt(this.rng, arr.length)] as T;
  }
  decide(view: PlayerView, req: DecisionRequest): Choice {
    switch (req.kind) {
      // ADR-051: nothing to pick — always rolls when asked.
      case 'startingRoll':
        return { kind: 'startingRoll' };
      case 'priority': {
        const nonPass = req.options.filter((o) => o.kind !== 'pass');
        if (nonPass.length === 0 || nextInt(this.rng, 100) < this.passBias * 100) return { kind: 'pass' };
        const o = this.pick(nonPass);
        if (o.kind === 'playLand') return { kind: 'playLand', objectId: o.objectId, ...(o.faceIndex ? { faceIndex: o.faceIndex } : {}) };
        const pay = randomPayPreference(this.rng, view, req.seat);
        if (o.kind === 'activate') return { kind: 'activate', objectId: o.objectId, abilityIndex: o.abilityIndex, pay };
        return { kind: 'cast', objectId: o.objectId, pay };
      }
      case 'targets':
        return { kind: 'targets', targets: req.legal.map((legal) => this.pick(legal)) };
      case 'chooseX':
        // mostly picks a real value — a fuzzer that always cancels never exercises payment with X
        return nextInt(this.rng, 4) === 0 ? { kind: 'cancel' } : { kind: 'chooseX', x: this.pick(req.options) };
      case 'chooseModes': {
        // like chooseX: mostly a real pick, some legal subset of the allowed size, in printed order (ADR-042)
        if (nextInt(this.rng, 4) === 0) return { kind: 'cancel' };
        const pool = req.modes.flatMap((m, i) => (m.legal ? [i] : []));
        const most = Math.min(req.max, pool.length);
        const n = req.min + nextInt(this.rng, Math.max(most - req.min, 0) + 1);
        const modes: number[] = [];
        for (let i = 0; i < n && pool.length; i++) modes.push(...pool.splice(nextInt(this.rng, pool.length), 1));
        return { kind: 'chooseModes', modes: modes.sort((a, b) => a - b) };
      }
      case 'payment':
        // exercises both the plan's own suggestion and a deliberate abort
        return nextInt(this.rng, 2) === 1 ? { kind: 'payment', sources: req.suggested } : { kind: 'cancel' };
      case 'attackers':
        return {
          kind: 'attackers',
          attackers: req.candidates
            .filter(() => nextInt(this.rng, 2) === 1)
            .map((c) => {
              const defender = this.pick(c.defenders);
              // sometimes the planeswalker of that player instead (ADR-033)
              const walkers = req.planeswalkers.filter((w) => w.controller === defender);
              return walkers.length && nextInt(this.rng, 3) === 0
                ? { objectId: c.objectId, defender, planeswalker: this.pick(walkers).objectId }
                : { objectId: c.objectId, defender };
            }),
        };
      case 'blockers': {
        const used = new Set<ObjectId>();
        const blockers = req.candidates
          .filter(() => nextInt(this.rng, 2) === 1)
          .map((c) => ({ blocker: c.objectId, attacker: this.pick(c.canBlock) }))
          .filter((b) => (used.has(b.blocker) ? false : (used.add(b.blocker), true)));
        return { kind: 'blockers', blockers };
      }
      case 'mulligan':
        // mostly keeps — a fuzzer that mulligans forever would just be slow, not more thorough;
        // never take an illegal 8th+ mulligan (engine refuses when !canMulligan).
        if (!req.canMulligan) return { kind: 'mulligan', keep: true };
        return { kind: 'mulligan', keep: nextInt(this.rng, 100) >= 20 };
      case 'bottom': {
        const pool = [...req.candidates];
        const objectIds: ObjectId[] = [];
        for (let i = 0; i < req.count && pool.length > 0; i++) objectIds.push(...pool.splice(nextInt(this.rng, pool.length), 1));
        return { kind: 'bottom', objectIds };
      }
      case 'order': {
        // Fisher–Yates over the item ids — exercises the decision's shape in the fuzzer.
        const order = req.items.map((i) => i.id);
        for (let i = order.length - 1; i > 0; i--) {
          const j = nextInt(this.rng, i + 1);
          [order[i], order[j]] = [order[j]!, order[i]!];
        }
        return { kind: 'order', order };
      }
      case 'discard': {
        const pool = [...req.candidates];
        const objectIds: ObjectId[] = [];
        for (let i = 0; i < req.count && pool.length > 0; i++) objectIds.push(...pool.splice(nextInt(this.rng, pool.length), 1));
        return { kind: 'discard', objectIds };
      }
      case 'enterUntapped': {
        const ways: Extract<Choice, { kind: 'enterUntapped' }>['with'][] = ['decline'];
        if (req.payLife !== undefined) ways.push('payLife');
        for (const id of req.reveal ?? []) ways.push({ reveal: id });
        return { kind: 'enterUntapped', with: this.pick(ways) };
      }
      case 'librarySearch': {
        const pool = [...req.candidates];
        const picks: Extract<Choice, { kind: 'librarySearch' }>['picks'] = [];
        const n = nextInt(this.rng, Math.min(req.max, pool.length) + 1);
        for (let i = 0; i < n; i++) {
          const [objectId] = pool.splice(nextInt(this.rng, pool.length), 1);
          picks.push({ objectId: objectId!, to: this.pick(req.destinations), tapped: nextInt(this.rng, 2) === 1 });
        }
        return { kind: 'librarySearch', picks, shuffle: nextInt(this.rng, 2) === 1 };
      }
      case 'arrangeTop': {
        const order = [...req.cards];
        for (let i = order.length - 1; i > 0; i--) {
          const j = nextInt(this.rng, i + 1);
          [order[i], order[j]] = [order[j]!, order[i]!];
        }
        return { kind: 'arrangeTop', placements: order.map((objectId) => ({ objectId, to: this.pick(req.destinations) })) };
      }
      case 'chooseObjects': {
        const pool = [...req.candidates];
        const n = req.min + nextInt(this.rng, req.max - req.min + 1);
        const objectIds: ObjectId[] = [];
        for (let i = 0; i < n && pool.length; i++) objectIds.push(...pool.splice(nextInt(this.rng, pool.length), 1));
        return { kind: 'chooseObjects', objectIds };
      }
      case 'optional':
        return { kind: 'optional', accept: nextInt(this.rng, 2) === 1 };
      case 'resolveUnscripted':
        return { kind: 'done' };
      case 'loopBreak':
        return { kind: 'loopBreak', result: { kind: 'draw' } };
    }
  }
}

// ---------------------------------------------------------------------------
// LinearBot — plays a proactive, linear deck: land, biggest spell, attack.
// ---------------------------------------------------------------------------

export interface LinearBotOptions {
  /** attack only if the creature would not die to a single available blocker (default false = attack with everything) */
  cautious?: boolean;
}

export class LinearBot implements PlayerController {
  /** activations this turn per `turn:object:ability` — a free repeatable ability (equip {0}) must not spin */
  private activations = new Map<string, number>();

  constructor(private seat: Seat, private opts: LinearBotOptions = {}) {}

  decide(view: PlayerView, req: DecisionRequest): Choice {
    switch (req.kind) {
      // ADR-051: nothing to pick — always rolls when asked.
      case 'startingRoll':
        return { kind: 'startingRoll' };
      case 'priority':
        return this.priority(view, req);
      case 'targets':
        return this.targets(view, req);
      // Always wants the biggest number it can pay — a linear deck has no
      // reason to hold mana back, and there is no pool to save it in anyway.
      case 'chooseX':
        return { kind: 'chooseX', x: req.options.at(-1) ?? 0 };
      // The first modes it may — the same first mode `spellEffect` judged the spell by, whenever that one is legal (ADR-042).
      case 'chooseModes':
        return { kind: 'chooseModes', modes: req.modes.flatMap((m, i) => (m.legal ? [i] : [])).slice(0, req.min) };
      // LinearBot never sets `confirmCreatures` (below), so this never actually
      // comes up — kept only so the switch stays exhaustive over DecisionRequest.
      case 'payment':
        return { kind: 'payment', sources: req.suggested };
      case 'attackers':
        return this.attackers(view, req);
      case 'blockers':
        return this.blockers(view, req);
      case 'mulligan':
        return this.mulligan(view, req);
      case 'bottom':
        return this.bottom(view, req);
      // LinearBot has no opinion on trigger order — keeps the order they fired
      // in (identity), which is the same order the engine used before ADR-018.
      case 'order':
        return { kind: 'order', order: req.items.map((i) => i.id) };
      case 'discard':
        return this.discard(view, req);
      // A free reveal always; life only while it's comfortably spare.
      case 'enterUntapped': {
        if (req.reveal?.length) return { kind: 'enterUntapped', with: { reveal: req.reveal[0]! } };
        const life = view.players[this.seat]?.life ?? 0;
        return { kind: 'enterUntapped', with: req.payLife !== undefined && life > 10 ? 'payLife' : 'decline' };
      }
      // Takes what it may, to the first place offered; keeps a looked-at top as it was.
      case 'librarySearch':
        return {
          kind: 'librarySearch',
          picks: req.candidates.slice(0, req.max).map((objectId) => ({ objectId, to: req.destinations[0]! })),
          shuffle: true,
        };
      case 'arrangeTop': {
        const to = req.destinations.includes('top') ? 'top' : req.destinations[0]!;
        return { kind: 'arrangeTop', placements: req.cards.map((objectId) => ({ objectId, to })) };
      }
      // Gives up the least: tokens and small bodies to an edict, the costliest cards to a discard.
      case 'chooseObjects': {
        const worth = (id: ObjectId) => {
          const o = view.battlefield.find((b) => b.objectId === id);
          if (o) return (o.isToken ? 0 : 100) + (o.power ?? 0) + o.manaValue;
          return -this.handValue(view, id);
        };
        return { kind: 'chooseObjects', objectIds: [...req.candidates].sort((a, b) => worth(a) - worth(b)).slice(0, req.min) };
      }
      case 'optional':
        return { kind: 'optional', accept: true };
      case 'resolveUnscripted':
        return { kind: 'done' };
      case 'loopBreak':
        return { kind: 'loopBreak', result: { kind: 'draw' } };
    }
  }

  private opponents(view: PlayerView) {
    return view.players.filter((p) => !p.lost && p.seat !== this.seat);
  }

  private priority(view: PlayerView, req: Extract<DecisionRequest, { kind: 'priority' }>): Choice {
    const land = req.options.find((o) => o.kind === 'playLand');
    if (land && land.kind === 'playLand') return { kind: 'playLand', objectId: land.objectId, ...(land.faceIndex ? { faceIndex: land.faceIndex } : {}) };

    const ownMain = view.turn.active === this.seat && (view.turn.step === 'main1' || view.turn.step === 'main2') && view.stack.length === 0;
    if (!ownMain) return { kind: 'pass' };

    const casts = req.options.filter((o): o is Extract<typeof o, { kind: 'cast' }> => o.kind === 'cast' && o.scripted);
    const activations = req.options.filter((o): o is Extract<typeof o, { kind: 'activate' }> => o.kind === 'activate' && this.worthActivating(view, o.objectId, o.abilityIndex));
    if (casts.length === 0 && activations.length === 0) return { kind: 'pass' };
    const choice = this.pickPriority(view, casts, activations);
    if (choice.kind === 'activate') {
      const key = `${view.turn.number}:${choice.objectId}:${choice.abilityIndex}`;
      this.activations.set(key, (this.activations.get(key) ?? 0) + 1);
    }
    return choice;
  }

  /** Not an Equipment that is already on a creature, and not the same ability over and over in one turn. */
  private worthActivating(view: PlayerView, objectId: ObjectId, abilityIndex: number): boolean {
    if ((this.activations.get(`${view.turn.number}:${objectId}:${abilityIndex}`) ?? 0) >= 3) return false;
    const ab = this.activatedAbility(view, objectId, abilityIndex);
    const card = view.battlefield.find((o) => o.objectId === objectId);
    return !(ab?.effect.op === 'attach' && ab.effect.what === 'self' && card?.attachedTo != null);
  }

  private pickPriority(
    view: PlayerView,
    casts: Extract<Extract<DecisionRequest, { kind: 'priority' }>['options'][number], { kind: 'cast' }>[],
    activations: Extract<Extract<DecisionRequest, { kind: 'priority' }>['options'][number], { kind: 'activate' }>[],
  ): Choice {

    // 1. lethal burn wins the game now — from a spell or an activated ability
    const lethalCast = casts.find((c) => this.isLethalBurn(view, this.spellEffect(view, c.objectId)));
    if (lethalCast) return { kind: 'cast', objectId: lethalCast.objectId };
    const lethalActivate = activations.find((a) => this.isLethalBurn(view, this.abilityEffect(view, a.objectId, a.abilityIndex)));
    if (lethalActivate) return { kind: 'activate', objectId: lethalActivate.objectId, abilityIndex: lethalActivate.abilityIndex };

    // 2. permanents first (board development), most expensive affordable one
    const permanent = [...casts].sort((a, b) => Number(b.permanent) - Number(a.permanent) || b.manaValue - a.manaValue).find((c) => c.permanent);
    if (permanent) return { kind: 'cast', objectId: permanent.objectId };

    // 3. a no-target activated ability (draw, gain life, sacrifice-for-value, ...) is free value
    const freeActivate = activations.find((a) => !a.needsTargets);
    if (freeActivate) return { kind: 'activate', objectId: freeActivate.objectId, abilityIndex: freeActivate.abilityIndex };

    // 4. after combat, an ability whose whole cost is {T} costs nothing: its
    //    source is done attacking this turn either way. A card in hand is held
    //    back for a target worth spending it on, but a repeatable ability has
    //    nothing to save — so fire it, even if all it can hit is a face.
    if (view.turn.step === 'main2') {
      const freeTap = activations.find((a) => {
        const ab = this.activatedAbility(view, a.objectId, a.abilityIndex);
        return !!ab && ab.cost.tap === true && !ab.cost.sacrificeSelf && !ab.cost.mana && effectPolarity(ab.effect) === 'hostile';
      });
      if (freeTap) return { kind: 'activate', objectId: freeTap.objectId, abilityIndex: freeTap.abilityIndex };
    }

    // 5. removal/pump — spell or activated ability — only with a worthwhile target; otherwise hold it
    const spell = casts.find((c) => this.hasGoodTarget(view, this.spellEffect(view, c.objectId)));
    if (spell) return { kind: 'cast', objectId: spell.objectId };
    const activate = activations.find((a) => this.hasGoodTarget(view, this.abilityEffect(view, a.objectId, a.abilityIndex)));
    return activate ? { kind: 'activate', objectId: activate.objectId, abilityIndex: activate.abilityIndex } : { kind: 'pass' };
  }

  /**
   * Reads a hand spell's effect tree from the view (own hand cards carry their definitions).
   * A modal spell is judged by its first mode — an approximation, matching the modes it picks (ADR-042).
   */
  private spellEffect(view: PlayerView, objectId: ObjectId): Effect | null {
    const card = view.zones[this.seat]?.hand.find((c) => c.objectId === objectId);
    if (!card || 'hidden' in card) return null;
    const spell = view.defs[card.oracleId]?.faces[0]?.script?.abilities.find((a) => a.kind === 'spell');
    if (spell?.kind !== 'spell') return null;
    return 'modes' in spell ? (spell.modes.list[0]?.effect ?? null) : spell.effect;
  }

  /** Reads a battlefield permanent's activated ability from the view. */
  private activatedAbility(view: PlayerView, objectId: ObjectId, abilityIndex: number): Extract<Ability, { kind: 'activated' }> | null {
    const card = view.battlefield.find((o) => o.objectId === objectId);
    if (!card) return null;
    const ability = view.defs[card.oracleId]?.faces[0]?.script?.abilities[abilityIndex];
    return ability?.kind === 'activated' ? ability : null;
  }

  private abilityEffect(view: PlayerView, objectId: ObjectId, abilityIndex: number): Effect | null {
    return this.activatedAbility(view, objectId, abilityIndex)?.effect ?? null;
  }

  private isLethalBurn(view: PlayerView, e: Effect | null): boolean {
    return !!e && e.op === 'dealDamage' && typeof e.amount === 'number' && this.opponents(view).some((o) => o.life <= (e.amount as number));
  }

  private hasGoodTarget(view: PlayerView, e: Effect | null): boolean {
    const polarity = effectPolarity(e);
    const creatures = view.battlefield.filter((o) => o.types.includes('Creature'));
    if (polarity === 'friendly') return creatures.some((o) => o.controller === this.seat);
    const dmg = e?.op === 'dealDamage' && typeof e.amount === 'number' ? e.amount : Infinity;
    return creatures.some((o) => o.controller !== this.seat && (o.toughness ?? 0) <= dmg && (o.power ?? 0) >= 2);
  }

  private targets(view: PlayerView, req: Extract<DecisionRequest, { kind: 'targets' }>): Choice {
    const polarity = effectPolarity(req.context.effect);
    const chosen: Target[] = req.legal.map((legal) => {
      const objects = legal.filter((t): t is Extract<Target, { kind: 'object' }> => t.kind === 'object');
      const players = legal.filter((t): t is Extract<Target, { kind: 'player' }> => t.kind === 'player');
      const viewOf = (id: ObjectId) => view.battlefield.find((o) => o.objectId === id);
      if (polarity === 'friendly') {
        const mine = objects.map((t) => viewOf(t.objectId)).filter((o): o is ObjectView => !!o && o.controller === this.seat);
        const best = mine.sort((a, b) => (b.power ?? 0) - (a.power ?? 0))[0];
        return best ? { kind: 'object', objectId: best.objectId } : legal[0]!;
      }
      // hostile: lowest-life opponent if lethal-ish, otherwise their biggest creature, otherwise face
      const opp = players.map((t) => view.players[t.seat]!).filter((p) => p.seat !== this.seat).sort((a, b) => a.life - b.life)[0];
      const dmg = req.context.effect?.op === 'dealDamage' && typeof req.context.effect.amount === 'number' ? req.context.effect.amount : 0;
      if (opp && dmg >= opp.life) return { kind: 'player', seat: opp.seat };
      const theirs = objects.map((t) => viewOf(t.objectId)).filter((o): o is ObjectView => !!o && o.controller !== this.seat);
      const biggest = theirs.sort((a, b) => (b.power ?? 0) - (a.power ?? 0))[0];
      if (biggest && (dmg === 0 || (biggest.toughness ?? 0) <= dmg)) return { kind: 'object', objectId: biggest.objectId };
      if (opp) return { kind: 'player', seat: opp.seat };
      return legal[0]!;
    });
    return { kind: 'targets', targets: chosen };
  }

  private attackers(view: PlayerView, req: Extract<DecisionRequest, { kind: 'attackers' }>): Choice {
    const target = this.opponents(view).sort((a, b) => a.life - b.life)[0];
    if (!target) return { kind: 'attackers', attackers: [] };
    const theirBlockers = view.battlefield.filter((o) => o.controller === target.seat && o.types.includes('Creature') && !o.tapped);
    const attackers = req.candidates
      .filter((c) => {
        if (!c.defenders.includes(target.seat)) return false;
        if (!this.opts.cautious) return true;
        const me = view.battlefield.find((o) => o.objectId === c.objectId)!;
        return !theirBlockers.some((b) => (b.power ?? 0) >= (me.toughness ?? 0) && (b.toughness ?? 0) > (me.power ?? 0));
      })
      .map((c) => ({ objectId: c.objectId, defender: target.seat }));
    return { kind: 'attackers', attackers };
  }

  private blockers(view: PlayerView, req: Extract<DecisionRequest, { kind: 'blockers' }>): Choice {
    const me = view.players[this.seat]!;
    const incoming = req.attackers.map((a) => view.battlefield.find((o) => o.objectId === a.objectId)!).filter(Boolean);
    const totalPower = incoming.reduce((acc, a) => acc + (a.power ?? 0), 0);
    const lethal = totalPower >= me.life;
    const used = new Set<ObjectId>();
    const blocked = new Set<ObjectId>();
    const blockers: { blocker: ObjectId; attacker: ObjectId }[] = [];
    const sortedAttackers = [...incoming].sort((a, b) => (b.power ?? 0) - (a.power ?? 0));

    for (const atk of sortedAttackers) {
      const options = req.candidates
        .filter((c) => !used.has(c.objectId) && c.canBlock.includes(atk.objectId))
        .map((c) => view.battlefield.find((o) => o.objectId === c.objectId)!)
        .filter(Boolean);
      // good block: survives and kills
      const good = options.find(
        (b) => (b.toughness ?? 0) > (atk.power ?? 0) && (b.power ?? 0) >= (atk.toughness ?? 0) && !atk.keywords.includes('deathtouch'),
      );
      // trade: kills but dies
      const trade = options.find((b) => (b.power ?? 0) >= (atk.toughness ?? 0));
      const chump = lethal ? options.sort((a, b) => (a.power ?? 0) - (b.power ?? 0))[0] : undefined;
      const pick = good ?? (lethal ? (trade ?? chump) : undefined);
      if (pick) {
        blockers.push({ blocker: pick.objectId, attacker: atk.objectId });
        used.add(pick.objectId);
        blocked.add(atk.objectId);
      }
    }
    return { kind: 'blockers', blockers };
  }

  /** Mulligan a hand with no lands or all lands, up to twice; otherwise keep. */
  private mulligan(view: PlayerView, req: Extract<DecisionRequest, { kind: 'mulligan' }>): Choice {
    if (!req.canMulligan) return { kind: 'mulligan', keep: true };
    const hand = view.zones[this.seat]?.hand.filter((c): c is ObjectView => !('hidden' in c)) ?? [];
    const lands = hand.filter((c) => c.types.includes('Land')).length;
    const bad = hand.length > 0 && (lands === 0 || lands === hand.length);
    return { kind: 'mulligan', keep: !bad || req.mulligans >= 2 };
  }

  /** Bottoms the costliest cards first — lands (manaValue 0) are kept preferentially. */
  private bottom(view: PlayerView, req: Extract<DecisionRequest, { kind: 'bottom' }>): Choice {
    const valueOf = (id: ObjectId) => view.battlefield.find((o) => o.objectId === id)?.manaValue ?? this.handValue(view, id);
    const ranked = [...req.candidates].sort((a, b) => valueOf(b) - valueOf(a));
    return { kind: 'bottom', objectIds: ranked.slice(0, req.count) };
  }

  /** Same heuristic as bottom: discard the costliest cards first, keeping lands. */
  private discard(view: PlayerView, req: Extract<DecisionRequest, { kind: 'discard' }>): Choice {
    const ranked = [...req.candidates].sort((a, b) => this.handValue(view, b) - this.handValue(view, a));
    return { kind: 'discard', objectIds: ranked.slice(0, req.count) };
  }

  private handValue(view: PlayerView, objectId: ObjectId): number {
    const card = view.zones[this.seat]?.hand.find((c) => !('hidden' in c) && c.objectId === objectId);
    return card && !('hidden' in card) ? card.manaValue : 0;
  }
}

// ---------------------------------------------------------------------------
// Horde — M4. Needs the Horde ruleset overlay first (see engine/rules/format.ts).
// ---------------------------------------------------------------------------

export class HordeController implements PlayerController {
  decide(): Choice {
    throw new Error('HordeController is M4: implement the Horde ruleset overlay first');
  }
}
