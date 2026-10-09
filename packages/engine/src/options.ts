import type { GameObject, GameState } from './state';
import type { CastFromZone, PriorityOption } from './decisions';
import type { CardId, ObjectId, Seat } from './ids';
import { BASIC_TYPE_COLOR, MANA_TYPES, manaValue, parseManaCost, withX, type Color, type ManaCost, type ManaType } from './cards';
import { manaUnits, type Ability, type ComputedManaTypes, type Effect, type ManaYield, type SpellModes } from './effects';
import { computeCharacteristics, faceOf, type Characteristics } from './characteristics';
import { evalCondition, envFor } from './conditions';
import { canPayExtra } from './costs';
import { legalTargets } from './interpreter';

export interface ManaSource {
  objectId: ObjectId;
  /**
   * One entry per mana this source adds when tapped; each entry lists the mana
   * types that single mana may be (ADR-022). A Forest is `[['G']]`, Sol Ring is
   * `[['C'], ['C']]`, Command Tower under a Gruul commander is `[['R', 'G']]`.
   * Every entry has at least one option — a computed source resolved to zero
   * (a colorless commander's Command Tower) just isn't offered (ADR-024).
   */
  mana: ManaType[][];
  land: boolean;
  creature: boolean;
  /**
   * Generic mana this source's own ability costs (`{1}, {T}: Add {R}{G}`),
   * covered by the rest of the same payment — never a nested payment (ADR-028).
   */
  debt?: number;
  /**
   * Using this source can fire a mana ability's `sideEffect` (painlands, Spire
   * of Industry). `free` is what the source yields through its OTHER mana
   * abilities, the ones without one — null when there are none, so the side
   * effect always happens (ADR-028).
   */
  drawback?: { free: ManaType[][] | null };
  /** tapping it for mana also sacrifices it (Treasure, ADR-030) — the planner spends these last */
  sacrifice?: boolean;
}

/**
 * Untapped mana the seat controls: basic land types (CR 305.6) plus permanents
 * with a `{T}: Add …` ability, land or not (ADR-022, widening ADR-008/ADR-014).
 * Summoning sickness gates every `{T}` ability (CR 302.6), so a creature
 * without haste is out — including a land that happens to be a creature; an
 * artifact never is, because it never is a creature.
 *
 * `exclude` leaves one object out of the list entirely — the source paying a
 * `{T}` cost of its OWN activation can't also tap itself for the mana part of
 * that same cost (ADR-015).
 *
 * "One source, one mana" is NOT true anymore: read `mana`, not the list length.
 */
export function manaSources(state: GameState, seat: Seat, exclude?: ObjectId): ManaSource[] {
  const out: ManaSource[] = [];
  for (const id of state.battlefield) {
    if (id === exclude) continue;
    const o = state.objects[id];
    if (!o || o.controller !== seat || o.tapped) continue;
    const ch = computeCharacteristics(state, o);
    if (ch.isCreature && o.summoningSick && !ch.keywords.includes('haste')) continue;
    const y = tapYield(state, o, ch);
    if (y)
      out.push({
        objectId: id,
        mana: y.mana,
        land: ch.isLand,
        creature: ch.isCreature,
        ...(y.debt ? { debt: y.debt } : {}),
        ...(y.drawback ? { drawback: y.drawback } : {}),
        ...(y.sacrifice ? { sacrifice: true } : {}),
      });
  }
  return out;
}

/** Union of colorIdentity across every commander this seat controls (partner-safe, CR 903.4). */
function commanderIdentity(state: GameState, seat: Seat): ManaType[] {
  const colors = new Set<ManaType>();
  for (const cardId of state.players[seat]?.commanders ?? []) {
    const oracleId = state.cards[cardId]?.oracleId;
    const def = oracleId ? state.defs[oracleId] : undefined;
    if (def) for (const c of def.colorIdentity) colors.add(c);
  }
  return [...colors];
}

/**
 * The colors ONE land could add on its own tap: basic land types plus any
 * STATIC (non-computed) `kind:'mana'` ability on its face. Deliberately never
 * looks at a computed yield on that land — this is what keeps a `lands`-mode
 * source from ever reading another `lands`-mode source's resolved answer, so
 * two Reflecting Pools (or two Fellwar Stones) can never loop on each other
 * (ADR-024): `lands`-mode resolution only ever reads intrinsic production.
 */
function staticLandColors(state: GameState, land: GameObject): ManaType[] {
  const ch = computeCharacteristics(state, land);
  if (!ch.isLand) return [];
  const colors = new Set<ManaType>();
  for (const c of ch.subtypes.map((s) => BASIC_TYPE_COLOR[s]).filter((c): c is Color => !!c)) colors.add(c);
  for (const ab of faceOf(state, land).script?.abilities ?? []) {
    if (!usableManaAbility(state, land, ab)) continue;
    for (const y of ab.produces) if (Array.isArray(y.types)) for (const t of y.types) colors.add(t);
  }
  return [...colors];
}

/**
 * Union of what every land some set of seats controls could produce.
 * `excludeObjectId` keeps a source out of its own read — real to Reflecting
 * Pool (a seat that controls only Reflecting Pool gets nothing from it; it
 * doesn't count itself).
 */
function landColorsControlledBy(state: GameState, seats: Seat[], excludeObjectId: ObjectId): ManaType[] {
  const seatSet = new Set(seats);
  const colors = new Set<ManaType>();
  for (const id of state.battlefield) {
    if (id === excludeObjectId) continue;
    const land = state.objects[id];
    if (!land || !seatSet.has(land.controller)) continue;
    for (const c of staticLandColors(state, land)) colors.add(c);
  }
  return [...colors];
}

/** Resolves one computed `ManaYield.types` into its current concrete colors (ADR-024). */
function resolveComputedTypes(state: GameState, source: GameObject, spec: ComputedManaTypes): ManaType[] {
  if (spec.kind === 'commanderIdentity') return commanderIdentity(state, source.controller);
  const seats =
    spec.controller === 'self' ? [source.controller] : state.players.map((p) => p.seat).filter((s) => s !== source.controller);
  return landColorsControlledBy(state, seats, source.objectId);
}

/**
 * `manaUnits`, but a computed entry is resolved against `state` first — the
 * only place that happens (ADR-024). A unit that resolves to zero color
 * options (a colorless commander's Command Tower) is dropped: it must never
 * reach `ManaSource.mana`, where `coverable`'s generic-mana count treats every
 * unit as worth one mana regardless of how many color options it has.
 */
function resolveManaUnits(state: GameState, source: GameObject, produces: ManaYield[]): ManaType[][] {
  return manaUnits(produces)
    .map((types) => (Array.isArray(types) ? [...new Set(types)] : resolveComputedTypes(state, source, types)))
    .filter((unit) => unit.length > 0);
}

/**
 * What one tap of this permanent adds. A source carries at most one yield here
 * because the engine never asks "which mana ability?" — that would be a
 * decision, and a mana ability is not allowed to open one (CR 605.3a, ADR-022).
 * Modes that each make a single mana therefore collapse into ONE mana with the
 * union of their types, which is exactly right (one tap, one mana, either way);
 * when a mode makes more than one, the largest wins, and
 * `unsupportedScriptFeatures` refuses the script that would make that choice
 * matter.
 */
function tapYield(
  state: GameState,
  o: GameObject,
  ch: Characteristics,
): { mana: ManaType[][]; debt: number; drawback: ManaSource['drawback'] | null; sacrifice: boolean } | null {
  const free: ManaType[][][] = [];
  const painful: ManaType[][][] = [];
  if (ch.isLand) {
    const colors = ch.subtypes.map((s) => BASIC_TYPE_COLOR[s]).filter((c): c is Color => !!c);
    if (colors.length) free.push([[...new Set<ManaType>(colors)]]);
  }
  let debt = 0;
  let sacrifice = free.length === 0;
  for (const ab of faceOf(state, o).script?.abilities ?? []) {
    if (!usableManaAbility(state, o, ab)) continue;
    const resolved = resolveManaUnits(state, o, ab.produces);
    if (!resolved.length) continue;
    if (!ab.cost.sacrificeSelf) sacrifice = false;
    // A mana-costed ability is the face's only mana ability (unsupportedScriptFeatures).
    if (ab.cost.mana) debt = parseManaCost(ab.cost.mana).generic;
    (ab.sideEffect ? painful : free).push(resolved);
  }
  const all = [...free, ...painful];
  if (!all.length) return null;
  const mana = mergeModes(all);
  const drawback = painful.length ? { free: free.length ? mergeModes(free) : null } : null;
  return { mana, debt, drawback, sacrifice };
}

function mergeModes(modes: ManaType[][][]): ManaType[][] {
  if (modes.every((m) => m.length === 1)) return [[...new Set(modes.flatMap((m) => m[0]!))]];
  return modes.reduce((best, m) => (m.length > best.length ? m : best), modes[0]!);
}

type ManaAbility = Extract<Ability, { kind: 'mana' }>;

/** A `kind: 'mana'` ability this permanent can use right now: `{T}` (+ generic), and its `requires` holds. */
function usableManaAbility(state: GameState, o: GameObject, ab: Ability): ab is ManaAbility {
  if (ab.kind !== 'mana' || !ab.cost.tap) return false;
  return !ab.requires || evalCondition(state, ab.requires, envFor(o.controller, o.objectId));
}

/**
 * Of the sources a payment is about to tap, the ones whose mana ability's
 * `sideEffect` actually happens (ADR-028). A source whose other, side-effect
 * free abilities still cover the cost is spent through those — a painland paying
 * generic mana taps for `{C}` and deals no damage. Decided greedily in tap
 * order, which is exact whenever at most one such source is needed (all of the
 * table's cases) and never charges a side effect the cost couldn't avoid alone.
 */
export function manaSideEffects(state: GameState, seat: Seat, cost: ManaCost, tapped: ObjectId[], exclude?: ObjectId): ObjectId[] {
  let current = manaSources(state, seat, exclude).filter((s) => tapped.includes(s.objectId));
  const fire: ObjectId[] = [];
  for (let i = 0; i < current.length; i++) {
    const s = current[i]!;
    if (!s.drawback) continue;
    const free = s.drawback.free;
    if (free) {
      const trial = current.map((x, j) => (j === i ? { ...x, mana: free, drawback: undefined } : x));
      if (coverable(cost, trial)) {
        current = trial;
        continue;
      }
    }
    fire.push(s.objectId);
  }
  return fire;
}

/** The side effect `manaSideEffects` said fires for this source. */
export function manaSideEffectOf(state: GameState, objectId: ObjectId): Effect | null {
  const o = state.objects[objectId];
  if (!o) return null;
  const ab = faceOf(state, o).script?.abilities.find((a): a is ManaAbility => a.kind === 'mana' && !!a.sideEffect);
  return ab?.sideEffect ?? null;
}

/** Every individual mana `sources` can add, in source order. */
function manaPool(sources: ManaSource[]): ManaType[][] {
  return sources.flatMap((s) => s.mana);
}

/**
 * Does `sources` pay `cost` with nothing missing and nothing superfluous?
 *
 * Pips are matched against individual mana by bipartite matching (Kuhn's
 * algorithm; tens of nodes at most), so a mana that could be several types —
 * Command Tower — lands on the pip that needs it instead of being guessed at
 * by its first type. Generic takes whatever is left, colorless included.
 *
 * "Nothing superfluous" is minimality of the SOURCE set — no source can be
 * dropped and still pay — not equal size, which is what it meant while every
 * source made exactly one mana (ADR-015). Sol Ring pays a `{1}` cost by
 * itself and wastes the second mana; that is a legal way to pay. Surplus from
 * a TAP still is not stored — the floating pool (ADR-049) is a separate bucket
 * filled only by `manual.addMana` / `manual.produceMana`.
 */
export function paysCost(cost: ManaCost, sources: ManaSource[]): boolean {
  // {X} must be folded into `generic` by `withX` first (ADR-025) — a raw `x > 0`
  // cost has `manaValue() === 0` and would otherwise look free to pay.
  if (cost.unsupported.length || cost.x > 0) return false;
  if (!coverable(cost, sources)) return false;
  return sources.every((_, i) => !coverable(cost, sources.filter((_, j) => j !== i)));
}

/** Same matching as `paysCost`, but the mana may outnumber the cost — the surplus is simply wasted. */
function coverable(baseCost: ManaCost, sources: ManaSource[]): boolean {
  // A source's own generic cost is paid out of the same pool (ADR-028). It can
  // be chained — one filter land's output pays the next one's `{1}` — but the
  // first activation needs mana from somewhere that isn't itself in debt.
  const debt = sources.reduce((n, s) => n + (s.debt ?? 0), 0);
  if (debt > 0 && !sources.some((s) => !s.debt)) return false;
  const cost = debt > 0 ? { ...baseCost, generic: baseCost.generic + debt } : baseCost;
  const pool = manaPool(sources);
  if (pool.length < manaValue(cost)) return false;
  // each requirement is the set of mana types that pay it: a colored pip is one, a hybrid pip two (ADR-035)
  const requirements: ManaType[][] = [];
  for (const t of MANA_TYPES) for (let i = 0; i < cost.pips[t]; i++) requirements.push([t]);
  for (const h of cost.hybrid ?? []) requirements.push(h);
  if (requirements.length === 0) return true; // the length check above already covers the generic part

  const matchedMana = new Array<number>(pool.length).fill(-1); // mana index -> requirement index
  const tryAugment = (reqIdx: number, visited: boolean[]): boolean => {
    for (let mi = 0; mi < pool.length; mi++) {
      if (visited[mi]) continue;
      if (!requirements[reqIdx]!.some((t) => pool[mi]!.includes(t))) continue;
      visited[mi] = true;
      if (matchedMana[mi] === -1 || tryAugment(matchedMana[mi]!, visited)) {
        matchedMana[mi] = reqIdx;
        return true;
      }
    }
    return false;
  };

  let matched = 0;
  for (let r = 0; r < requirements.length; r++) {
    if (tryAugment(r, new Array<boolean>(pool.length).fill(false))) matched++;
  }
  if (matched !== requirements.length) return false;
  return pool.length - matched >= cost.generic;
}

/** Land, then non-creature (artifact), then creature (weakest body first) — the order `planPayment` trims from the back. */
function tier(s: ManaSource): number {
  if (s.sacrifice) return 3;
  if (s.land) return 0;
  if (!s.creature) return 1;
  return 2;
}

/** How much one tap yields — the smaller source goes first, so a Sol Ring isn't spent on a one-drop. */
function yieldSize(s: ManaSource): number {
  return s.mana.length - (s.debt ?? 0);
}

/** How many mana types the source could make — the scarcer source goes first (ADR-008's "scarce colors first"). */
function flexibility(s: ManaSource): number {
  return s.mana.reduce((n, unit) => n + unit.length, 0);
}

/** Lands and artifacts before creatures, small yields first: spends the cheapest mana and wastes none. */
function cautiously(state: GameState, a: ManaSource, b: ManaSource): number {
  return (
    tier(a) - tier(b) ||
    Number(!!a.drawback) - Number(!!b.drawback) ||
    yieldSize(a) - yieldSize(b) ||
    flexibility(a) - flexibility(b) ||
    ptOf(state, a.objectId) - ptOf(state, b.objectId)
  );
}

/** Biggest yield first (creatures still last): closes a cost with as few permanents as possible. */
function efficiently(state: GameState, a: ManaSource, b: ManaSource): number {
  return (
    Number(!!a.sacrifice) - Number(!!b.sacrifice) ||
    Number(a.creature) - Number(b.creature) ||
    yieldSize(b) - yieldSize(a) ||
    flexibility(a) - flexibility(b) ||
    ptOf(state, a.objectId) - ptOf(state, b.objectId)
  );
}

/**
 * Floating mana as 1-pip synthetic sources (ADR-049), from a raw mana record
 * instead of `GameState` — the view side (`PlayerPublic.mana` in `PlayerView`)
 * never sees the state, only the projected record, so it needs this to
 * reproduce the same sources the engine plans with (`paysCostWithPool`).
 * Colorless first so `trimToMinimal` (drops from the back) spends `{C}` on
 * generic before a colored pip. Never a battlefield object — `objectId` is negative.
 */
export function floatingPoolSources(mana: Partial<Record<ManaType, number>> | undefined): ManaSource[] {
  if (!mana) return [];
  const out: ManaSource[] = [];
  let n = 0;
  for (const t of ['C', 'W', 'U', 'B', 'R', 'G'] as const) {
    const count = mana[t] ?? 0;
    for (let i = 0; i < count; i++) {
      out.push({ objectId: -(++n), mana: [[t]], land: false, creature: false });
    }
  }
  return out;
}

/** Floating mana already in the seat's pool (ADR-049). */
export function floatingMana(state: GameState, seat: Seat): ManaSource[] {
  return floatingPoolSources(state.players[seat]?.mana);
}

/**
 * Drops every source the others can do without, from the least-preferred end
 * forward — coverage is monotonic in the source set, so one backward pass
 * leaves a set `paysCost` accepts as minimal. Dropping index `i` never shifts
 * anything below it, so the walk stays aligned with `order`.
 *
 * `extra` is always counted toward coverage and never trimmed — the floating
 * pool (ADR-049). With `extra` empty this is the same walk as before.
 */
function trimToMinimal(cost: ManaCost, order: ManaSource[], extra: ManaSource[] = []): ManaSource[] | null {
  if (!coverable(cost, [...extra, ...order])) return null;
  let candidate = order;
  for (let i = order.length - 1; i >= 0; i--) {
    const test = candidate.filter((_, idx) => idx !== i);
    if (coverable(cost, [...extra, ...test])) candidate = test;
  }
  return candidate;
}

/** Physical sources are a legal exact payment given the floating pool (ADR-049). */
export function paysCostWithPool(cost: ManaCost, sources: ManaSource[], pool: ManaSource[]): boolean {
  if (cost.unsupported.length || cost.x > 0) return false;
  if (!coverable(cost, [...pool, ...sources])) return false;
  return sources.every((_, i) => !coverable(cost, [...pool, ...sources.filter((_, j) => j !== i)]));
}

const creaturesIn = (plan: ManaSource[]) => plan.filter((s) => s.creature).length;
const sacrificesIn = (plan: ManaSource[]) => plan.filter((s) => s.sacrifice).length;

/** Fewer Treasures spent, fewer creatures tapped, then fewer permanents tapped — what a player actually regrets. */
function comparePlans(a: ManaSource[], b: ManaSource[]): number {
  return sacrificesIn(a) - sacrificesIn(b) || creaturesIn(a) - creaturesIn(b) || a.length - b.length;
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
 * With a source worth more than one mana, "cheapest mana first" and "fewest
 * permanents tapped" stop agreeing: a Forest is the cheaper mana to spend on
 * `{1}`, while Sol Ring is the better way to pay `{2}` with two Forests on the
 * board. So both orders are planned and the better plan wins, in this order
 * (ADR-022): fewer creatures tapped, then fewer permanents tapped, then the
 * cautious plan, which is the one that respects `prefer`'s own ordering.
 *
 * Returns `null` when no combination of available sources pays the cost.
 */
export function planPayment(state: GameState, seat: Seat, cost: ManaCost, opts: PlanPaymentOptions = {}): ObjectId[] | null {
  // Same invariant as `paysCost` (ADR-025): a raw `x > 0` cost must never reach here.
  if (cost.unsupported.length || cost.x > 0) return null;
  if (manaValue(cost) === 0) return [];

  const all = manaSources(state, seat, opts.exclude);
  const pool = floatingMana(state, seat);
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
  const rest = all.filter((s) => !seen.has(s.objectId));

  const cautious = trimToMinimal(cost, [...preferred, ...[...rest].sort((a, b) => cautiously(state, a, b))], pool);
  if (!cautious) return null; // no order covers it if this one doesn't
  const efficient = trimToMinimal(cost, [...preferred, ...[...rest].sort((a, b) => efficiently(state, a, b))], pool);

  const plan = efficient && comparePlans(efficient, cautious) < 0 ? efficient : cautious;
  return plan.map((s) => s.objectId);
}

/** Which floating pips to spend given the permanents already chosen to tap (ADR-049). */
export function floatingSpend(state: GameState, seat: Seat, cost: ManaCost, tapped: ObjectId[], exclude?: ObjectId): Partial<Record<ManaType, number>> {
  const physical = manaSources(state, seat, exclude).filter((s) => tapped.includes(s.objectId));
  const pool = floatingMana(state, seat);
  if (pool.length === 0) return {};
  const kept = trimToMinimal(cost, pool, physical);
  if (!kept?.length) return {};
  const spend: Partial<Record<ManaType, number>> = {};
  for (const s of kept) {
    const t = s.mana[0]![0]!;
    spend[t] = (spend[t] ?? 0) + 1;
  }
  return spend;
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

export function castOptionFor(state: GameState, seat: Seat, objectId: ObjectId, fromZone: CastFromZone): PriorityOption | null {
  const o = state.objects[objectId];
  if (!o) return null;
  const ch = computeCharacteristics(state, o);
  if (ch.isLand) return null;
  if (!canCastNow(state, seat, ch)) return null;
  const face = faceOf(state, o);
  const cost = castCost(state, seat, o.cardId, fromZone, face.manaCost, objectId);
  // A cost with {X} always has SOME payable value (X=0), even when the base
  // cost alone can't be — checked against X folded to 0 (ADR-025); the actual
  // enumeration for the chooseX decision happens in beginCast via affordableX.
  if (!autoPay(state, seat, withX(cost, 0))) return null;
  const spell = face.script?.abilities.find((a) => a.kind === 'spell');
  if (spell?.kind === 'spell' && spell.cost && !canPayExtra(state, seat, spell.cost, null, objectId)) return null;
  let needsTargets: boolean;
  if (spell?.kind === 'spell' && 'modes' in spell) {
    // CR 700.2a: castable only while at least `min` modes can be chosen (ADR-042)
    const legal = modeLegality(state, seat, objectId, spell.modes);
    if (legal.filter(Boolean).length < spell.modes.min) return null;
    needsTargets = spell.modes.list.some((m, i) => legal[i] && (m.targets?.length ?? 0) > 0);
  } else {
    const specs = spell?.kind === 'spell' && !('modes' in spell) ? (spell.targets ?? []) : [];
    if (specs.some((spec) => legalTargets(state, spec, seat, objectId).length === 0)) return null;
    needsTargets = specs.length > 0;
  }
  return {
    kind: 'cast',
    objectId,
    name: face.name,
    scripted: ch.scripted,
    fromZone,
    manaValue: manaValue(cost),
    x: cost.x,
    permanent: ch.isPermanent,
    needsTargets,
  };
}

/** CR 700.2a: a mode can be chosen only while every target it needs has a legal choice — one entry per mode, printed order (ADR-042). */
export function modeLegality(state: GameState, seat: Seat, objectId: ObjectId, modes: SpellModes): boolean[] {
  return modes.list.map((m) => (m.targets ?? []).every((spec) => legalTargets(state, spec, seat, objectId).length > 0));
}

/** How many modes may be chosen right now: `maxIf` is checked as the spell is cast ("if you control a commander as you cast this spell"). */
export function modeMax(state: GameState, seat: Seat, objectId: ObjectId, modes: SpellModes): number {
  const raised = modes.maxIf && evalCondition(state, modes.maxIf.condition, envFor(seat, objectId)) ? modes.maxIf.max : modes.max;
  return Math.min(modes.list.length, raised);
}

/** Parses a face's mana cost and adds the commander tax (ADR-025: extracted so callers share it). */
export function castCost(state: GameState, seat: Seat, cardId: CardId, fromZone: CastFromZone, manaCost: string | undefined, objectId?: ObjectId): ManaCost {
  const cost = parseManaCost(manaCost);
  if (fromZone === 'command') cost.generic += 2 * (state.players[seat]!.commanderCasts[cardId] ?? 0);
  const o = objectId !== undefined ? state.objects[objectId] : undefined;
  // "You may spend mana as though it were mana of any color to cast that spell": a colored
  // symbol takes any mana, as generic does; {C} still needs colorless mana (CR 609.4b)
  if (o?.mayPlay?.anyColor && o.mayPlay.seat === seat) {
    for (const t of ['W', 'U', 'B', 'R', 'G'] as const) {
      cost.generic += cost.pips[t];
      cost.pips[t] = 0;
    }
    cost.generic += cost.hybrid.length;
    cost.hybrid = [];
  }
  return cost;
}

/**
 * A generic (non-mana) activated ability on a permanent the seat already
 * controls. Real Magic lets you do this any time you have priority — M0 does
 * not model "activate only as a sorcery" — so the only gates are: can the cost
 * actually be paid right now, and is there a legal target if one is required.
 */
export function activateOptionFor(state: GameState, seat: Seat, objectId: ObjectId, abilityIndex: number): PriorityOption | null {
  const o = state.objects[objectId];
  if (!o || o.controller !== seat) return null;
  const ch = computeCharacteristics(state, o);
  const face = faceOf(state, o);
  const ability = face.script?.abilities[abilityIndex];
  if (!ability || ability.kind !== 'activated') return null;
  // an ability works from the zone it says: the battlefield, or the graveyard (ADR-035)
  if (o.zone !== (ability.zone ?? 'battlefield')) return null;
  if (ability.timing === 'sorcery') {
    const t = state.turn;
    if (t.active !== seat || state.stack.length > 0 || (t.step !== 'main1' && t.step !== 'main2')) return null;
  }
  if (!canPayExtra(state, seat, ability.cost, objectId, null)) return null;
  // "Activate only if …" (ADR-039)
  if (ability.requires && !evalCondition(state, ability.requires, envFor(seat, objectId))) return null;
  if (ability.cost.loyalty !== undefined) {
    // CR 606.3: once per turn per permanent, at sorcery speed, and never below zero loyalty.
    const t = state.turn;
    if (t.active !== seat || state.stack.length > 0 || (t.step !== 'main1' && t.step !== 'main2')) return null;
    if (o.loyaltyTurn === t.number) return null;
    if ((o.counters.loyalty ?? 0) + ability.cost.loyalty < 0) return null;
  }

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
    // Checked with X folded to 0 (ADR-025) — same reasoning as castOptionFor.
    if (!planPayment(state, seat, withX(cost, 0), { exclude })) return null;
  }
  const specs = ability.targets ?? [];
  if (specs.some((spec) => legalTargets(state, spec, seat, objectId).length === 0)) return null;

  return {
    kind: 'activate',
    objectId,
    abilityIndex,
    name: ch.name,
    ...(ability.cost.mana ? { manaCost: ability.cost.mana } : {}),
    x: cost?.x ?? 0,
    needsTargets: specs.length > 0,
    ...(ability.cost.loyalty !== undefined ? { loyalty: ability.cost.loyalty } : {}),
  };
}

/**
 * Every value of X the seat can actually pay for `base` right now — ascending,
 * always starting at 0 (CR 601.2b/602.2b allow X = 0). `base` still has its
 * `{X}` symbols; each candidate is folded with `withX` and asked of the SAME
 * `planPayment` the real payment will use, so "offered" and "payable" can
 * never drift apart — there is no parallel payment path (ADR-025).
 *
 * Affordability is monotone in X — folding X only grows `cost.generic`, and
 * `coverable`'s generic test only tightens as it grows, with the pips
 * untouched — so the first failure is the last legal value and one ascending
 * pass is exact and terminates on its own (once generic exceeds the seat's
 * total mana, `coverable`'s early-out fails every time after).
 */
export function affordableX(state: GameState, seat: Seat, base: ManaCost, opts: PlanPaymentOptions = {}): number[] {
  const out: number[] = [];
  for (let x = 0; ; x++) {
    if (!planPayment(state, seat, withX(base, x), opts)) return out;
    out.push(x);
  }
}

export function priorityOptions(state: GameState, seat: Seat): PriorityOption[] {
  const options: PriorityOption[] = [{ kind: 'pass' }];
  const player = state.players[seat]!;
  const t = state.turn;
  const sorcerySpeed = t.active === seat && state.stack.length === 0 && (t.step === 'main1' || t.step === 'main2');
  const zones = state.zones[seat]!;

  const offerZone = (ids: ObjectId[], fromZone: CastFromZone) => {
    for (const id of ids) {
      const o = state.objects[id];
      if (!o) continue;
      const ch = computeCharacteristics(state, o);
      const landDrops = 1 + extraLandDrops(state, seat);
      if (ch.isLand) {
        if (sorcerySpeed && player.landsPlayedThisTurn < landDrops) options.push({ kind: 'playLand', objectId: id, name: ch.name });
        continue;
      }
      // the land back face of a modal double-faced card (ADR-035: Fell the Profane // Fell Mire)
      const def = state.defs[state.cards[o.cardId]!.oracleId];
      const back = def?.layout === 'modal_dfc' ? def.faces[1] : undefined;
      if (back?.types.includes('Land') && fromZone === 'hand' && sorcerySpeed && player.landsPlayedThisTurn < landDrops) {
        options.push({ kind: 'playLand', objectId: id, name: back.name, faceIndex: 1 });
      }
      const cast = castOptionFor(state, seat, id, fromZone);
      if (cast) options.push(cast);
    }
  };
  offerZone(zones.hand, 'hand');
  offerZone(zones.command, 'command');
  offerZone(zones.exile, 'exile');
  offerZone(zones.graveyard, 'graveyard');
  // "You may play lands from the top of your library" (ADR-041: Oracle of Mul Daya)
  const top = zones.library[0];
  const fromTop = state.battlefield.some((id) => state.objects[id]?.controller === seat && faceOf(state, state.objects[id]!).script?.abilities.some((a) => a.kind === 'playLandsFromTop'));
  if (top !== undefined && fromTop && sorcerySpeed && player.landsPlayedThisTurn < 1 + extraLandDrops(state, seat)) {
    const o = state.objects[top];
    if (o && computeCharacteristics(state, o).isLand) options.push({ kind: 'playLand', objectId: top, name: faceOf(state, o).name });
  }
  // Another player's card this seat was allowed to play (ADR-029: Gonti, Hurl Through Hell).
  state.zones.forEach((z, owner) => {
    if (owner === seat) return;
    const granted = (ids: ObjectId[]) => ids.filter((id) => state.objects[id]?.mayPlay?.seat === seat);
    offerZone(granted(z.exile), 'exile');
    offerZone(granted(z.graveyard), 'graveyard');
  });
  for (const id of [...state.battlefield, ...zones.graveyard]) {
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

/** "You may play an additional land on each of your turns." from permanents the seat controls (ADR-035). */
export function extraLandDrops(state: GameState, seat: Seat): number {
  let n = 0;
  for (const id of state.battlefield) {
    const o = state.objects[id];
    if (!o || o.controller !== seat) continue;
    for (const ab of faceOf(state, o).script?.abilities ?? []) {
      if (ab.kind === 'extraLandDrop' && (!ab.condition || evalCondition(state, ab.condition, envFor(seat, id)))) n += ab.count;
    }
  }
  return n + (state.players[seat]?.extraLandsThisTurn ?? 0);
}
