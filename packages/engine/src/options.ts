import type { GameState } from './state';
import type { PriorityOption } from './decisions';
import type { Ability } from './effects';
import type { ObjectId, Seat } from './ids';
import { BASIC_TYPE_COLOR, COLORS, manaValue, parseManaCost, type Color, type ManaCost } from './cards';
import { computeCharacteristics, faceOf, type Characteristics } from './characteristics';
import { legalTargets } from './interpreter';

export interface ManaSource {
  objectId: ObjectId;
  colors: Color[];
  land: boolean;
  creature: boolean;
}

/**
 * Untapped mana the seat controls: basic land types (ADR-008), plus permanents
 * with a simple `{T}: Add <color>.` ability (ADR-013/ADR-015) — Llanowar Elves,
 * Elvish Mystic and the like. A mana-dork creature respects summoning sickness
 * like any other `{T}` ability (CR 302.6); a mana artifact does not, since it
 * isn't a creature.
 *
 * `exclude` leaves one object out of the list entirely — the source paying a
 * `{T}` cost of its OWN activation can't also tap itself for the mana part of
 * that same cost (ADR-015).
 *
 * Multi-mana rocks (Sol Ring) are excluded by `validateScriptForM0` before a
 * game with one can even start — this function only ever sees sources that
 * produce exactly one mana per tap, so "one source, one mana" stays true.
 */
export function manaSources(state: GameState, seat: Seat, exclude?: ObjectId): ManaSource[] {
  const out: ManaSource[] = [];
  for (const id of state.battlefield) {
    if (id === exclude) continue;
    const o = state.objects[id];
    if (!o || o.controller !== seat || o.tapped) continue;
    const ch = computeCharacteristics(state, o);
    if (ch.isLand) {
      const colors = ch.subtypes.map((s) => BASIC_TYPE_COLOR[s]).filter((c): c is Color => !!c);
      if (colors.length) out.push({ objectId: id, colors: [...new Set(colors)], land: true, creature: false });
      continue;
    }
    if (ch.isCreature && o.summoningSick && !ch.keywords.includes('haste')) continue;
    const mana = faceOf(state, o).script?.abilities.find(
      (a): a is Extract<Ability, { kind: 'mana' }> => a.kind === 'mana' && a.cost.tap === true,
    );
    if (mana) out.push({ objectId: id, colors: [...new Set(mana.produces)], land: false, creature: ch.isCreature });
  }
  return out;
}

/**
 * Does `sources` pay `cost` exactly — one mana per source, nothing left over
 * and nothing missing? Colored pips are matched against sources by bipartite
 * matching (Kuhn's algorithm; the source list is small — tens of nodes at
 * most), so a source that can produce more than one color (none exist in the
 * M0 pool today, but the algorithm doesn't assume otherwise) is handled
 * correctly rather than by a first-color guess.
 */
export function paysCost(cost: ManaCost, sources: ManaSource[]): boolean {
  if (cost.unsupported.length) return false;
  if (sources.length !== manaValue(cost)) return false;
  return coverable(cost, sources);
}

/** Same matching as `paysCost`, but `sources` may outnumber the cost — the extra pay the generic part. */
function coverable(cost: ManaCost, sources: ManaSource[]): boolean {
  const need = manaValue(cost);
  if (sources.length < need) return false;
  const requirements: Color[] = [];
  for (const c of COLORS) for (let i = 0; i < cost.pips[c]; i++) requirements.push(c);
  if (requirements.length === 0) return sources.length >= cost.generic;

  const matchedSource = new Array<number>(sources.length).fill(-1); // source index -> requirement index
  const tryAugment = (reqIdx: number, visited: boolean[]): boolean => {
    for (let si = 0; si < sources.length; si++) {
      if (visited[si]) continue;
      if (!sources[si]!.colors.includes(requirements[reqIdx]!)) continue;
      visited[si] = true;
      if (matchedSource[si] === -1 || tryAugment(matchedSource[si], visited)) {
        matchedSource[si] = reqIdx;
        return true;
      }
    }
    return false;
  };

  let matched = 0;
  for (let r = 0; r < requirements.length; r++) {
    if (tryAugment(r, new Array<boolean>(sources.length).fill(false))) matched++;
  }
  if (matched !== requirements.length) return false;
  return sources.length - matched >= cost.generic;
}

/** Land, then non-creature (artifact), then creature (weakest body first) — the order `planPayment` trims from the back. */
function tier(s: ManaSource): number {
  if (s.land) return 0;
  if (!s.creature) return 1;
  return 2;
}

function ptOf(state: GameState, objectId: ObjectId): number {
  const o = state.objects[objectId];
  if (!o) return 0;
  const ch = computeCharacteristics(state, o);
  return (ch.power ?? 0) + (ch.toughness ?? 0);
}

export interface PlanPaymentOptions {
  /** sources to use first, in this order, ahead of the default preference (ADR-015) */
  prefer?: ObjectId[];
  /** a source the plan may never use — the ability's own `{T}` cost, paying itself */
  exclude?: ObjectId;
}

/**
 * Picks which untapped sources pay `cost`, honoring a caller's `prefer` order
 * first and otherwise reaching for lands and artifacts before creatures — a
 * mana dork is tapped by the plan only when nothing else can close the cost
 * (ADR-015; supersedes the ADR-008/ADR-014 greedy-by-color-count sort, which
 * could tap a dork with an untapped land still on the battlefield).
 *
 * Returns `null` when no combination of available sources pays the cost.
 */
export function planPayment(state: GameState, seat: Seat, cost: ManaCost, opts: PlanPaymentOptions = {}): ObjectId[] | null {
  if (cost.unsupported.length) return null;
  const need = manaValue(cost);
  if (need === 0) return [];

  const all = manaSources(state, seat, opts.exclude);
  const bySource = new Map(all.map((s) => [s.objectId, s]));

  const preferred: ManaSource[] = [];
  const seen = new Set<ObjectId>();
  for (const id of opts.prefer ?? []) {
    if (seen.has(id)) continue;
    const s = bySource.get(id);
    if (!s) continue;
    preferred.push(s);
    seen.add(id);
  }
  const rest = all
    .filter((s) => !seen.has(s.objectId))
    .sort((a, b) => tier(a) - tier(b) || a.colors.length - b.colors.length || ptOf(state, a.objectId) - ptOf(state, b.objectId));

  const order = [...preferred, ...rest];
  if (!coverable(cost, order)) return null;

  // Trim from the least-preferred end until exactly `need` sources remain —
  // coverage is monotonic in the source set, so one backward pass suffices.
  let candidate = order;
  for (let i = candidate.length - 1; i >= 0 && candidate.length > need; i--) {
    const test = candidate.filter((_, idx) => idx !== i);
    if (coverable(cost, test)) candidate = test;
  }
  return candidate.map((s) => s.objectId);
}

/** `planPayment` with no preference — the plain "does something pay this?" check. */
export function autoPay(state: GameState, seat: Seat, cost: ManaCost): ObjectId[] | null {
  return planPayment(state, seat, cost);
}

export function canCastNow(state: GameState, seat: Seat, ch: Characteristics): boolean {
  const instantSpeed = ch.types.includes('Instant') || ch.keywords.includes('flash');
  if (instantSpeed) return true;
  const t = state.turn;
  return t.active === seat && state.stack.length === 0 && (t.step === 'main1' || t.step === 'main2');
}

export function castOptionFor(state: GameState, seat: Seat, objectId: ObjectId, fromZone: 'hand' | 'command'): PriorityOption | null {
  const o = state.objects[objectId];
  if (!o) return null;
  const ch = computeCharacteristics(state, o);
  if (ch.isLand) return null;
  if (!canCastNow(state, seat, ch)) return null;
  const face = faceOf(state, o);
  const cost = parseManaCost(face.manaCost);
  if (fromZone === 'command') cost.generic += 2 * (state.players[seat]!.commanderCasts[o.cardId] ?? 0);
  if (!autoPay(state, seat, cost)) return null;
  const spell = face.script?.abilities.find((a) => a.kind === 'spell');
  const specs = spell?.kind === 'spell' ? (spell.targets ?? []) : [];
  if (specs.some((spec) => legalTargets(state, spec, seat, objectId).length === 0)) return null;
  return {
    kind: 'cast',
    objectId,
    name: face.name,
    scripted: ch.scripted,
    fromZone,
    manaValue: manaValue(cost),
    permanent: ch.isPermanent,
    needsTargets: specs.length > 0,
  };
}

/**
 * A generic (non-mana) activated ability on a permanent the seat already
 * controls. Real Magic lets you do this any time you have priority — M0 does
 * not model "activate only as a sorcery" — so the only gates are: can the cost
 * actually be paid right now, and is there a legal target if one is required.
 */
export function activateOptionFor(state: GameState, seat: Seat, objectId: ObjectId, abilityIndex: number): PriorityOption | null {
  const o = state.objects[objectId];
  if (!o || o.zone !== 'battlefield' || o.controller !== seat) return null;
  const ch = computeCharacteristics(state, o);
  const face = faceOf(state, o);
  const ability = face.script?.abilities[abilityIndex];
  if (!ability || ability.kind !== 'activated') return null;

  if (ability.cost.tap) {
    if (o.tapped) return null;
    if (ch.isCreature && o.summoningSick && !ch.keywords.includes('haste')) return null;
  }
  let cost: ManaCost | undefined;
  if (ability.cost.mana) {
    cost = parseManaCost(ability.cost.mana);
    // The source can't tap itself for its own {T} cost AND for the mana part
    // (ADR-015) — exclude it from consideration before deciding this option exists.
    const exclude = ability.cost.tap ? objectId : undefined;
    if (!planPayment(state, seat, cost, { exclude })) return null;
  }
  const specs = ability.targets ?? [];
  if (specs.some((spec) => legalTargets(state, spec, seat, objectId).length === 0)) return null;

  return {
    kind: 'activate',
    objectId,
    abilityIndex,
    name: ch.name,
    ...(ability.cost.mana ? { manaCost: ability.cost.mana } : {}),
    needsTargets: specs.length > 0,
  };
}

export function priorityOptions(state: GameState, seat: Seat): PriorityOption[] {
  const options: PriorityOption[] = [{ kind: 'pass' }];
  const player = state.players[seat]!;
  const t = state.turn;
  const sorcerySpeed = t.active === seat && state.stack.length === 0 && (t.step === 'main1' || t.step === 'main2');
  const zones = state.zones[seat]!;

  for (const id of zones.hand) {
    const o = state.objects[id];
    if (!o) continue;
    const ch = computeCharacteristics(state, o);
    if (ch.isLand) {
      if (sorcerySpeed && player.landsPlayedThisTurn < 1) options.push({ kind: 'playLand', objectId: id, name: ch.name });
      continue;
    }
    const cast = castOptionFor(state, seat, id, 'hand');
    if (cast) options.push(cast);
  }
  for (const id of zones.command) {
    const cast = castOptionFor(state, seat, id, 'command');
    if (cast) options.push(cast);
  }
  for (const id of state.battlefield) {
    const o = state.objects[id];
    if (!o || o.controller !== seat) continue;
    const script = faceOf(state, o).script;
    if (!script) continue;
    script.abilities.forEach((ab, i) => {
      if (ab.kind !== 'activated') return;
      const opt = activateOptionFor(state, seat, id, i);
      if (opt) options.push(opt);
    });
  }
  return options;
}
