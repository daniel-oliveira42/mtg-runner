import type { GameState } from './state';
import type { PriorityOption } from './decisions';
import type { Ability } from './effects';
import type { ObjectId, Seat } from './ids';
import { BASIC_TYPE_COLOR, COLORS, manaValue, parseManaCost, type Color, type ManaCost } from './cards';
import { computeCharacteristics, faceOf, type Characteristics } from './characteristics';
import { legalTargets } from './interpreter';

interface ManaSource {
  id: ObjectId;
  colors: Color[];
}

/**
 * Untapped mana the seat controls: basic land types (ADR-008), plus permanents
 * with a simple `{T}: Add <color>.` ability (ADR-013 supersedes the "lands
 * only" part) — Llanowar Elves, Elvish Mystic and the like. A mana-dork
 * creature respects summoning sickness like any other `{T}` ability (CR
 * 302.6); a mana artifact does not, since it isn't a creature.
 *
 * Multi-mana rocks (Sol Ring) are excluded by `validateScriptForM0` before a
 * game with one can even start — this function only ever sees sources that
 * produce exactly one mana per tap, so "one source, one mana" stays true.
 */
export function manaSources(state: GameState, seat: Seat): ManaSource[] {
  const out: ManaSource[] = [];
  for (const id of state.battlefield) {
    const o = state.objects[id];
    if (!o || o.controller !== seat || o.tapped) continue;
    const ch = computeCharacteristics(state, o);
    if (ch.isLand) {
      const colors = ch.subtypes.map((s) => BASIC_TYPE_COLOR[s]).filter((c): c is Color => !!c);
      if (colors.length) out.push({ id, colors: [...new Set(colors)] });
      continue;
    }
    if (ch.isCreature && o.summoningSick && !ch.keywords.includes('haste')) continue;
    const mana = faceOf(state, o).script?.abilities.find(
      (a): a is Extract<Ability, { kind: 'mana' }> => a.kind === 'mana' && a.cost.tap === true,
    );
    if (mana) out.push({ id, colors: [...new Set(mana.produces)] });
  }
  return out;
}

/** Greedy payment: scarce colors first, mono-producers before multi-producers, generic last. */
export function autoPay(state: GameState, seat: Seat, cost: ManaCost): ObjectId[] | null {
  if (cost.unsupported.length) return null;
  const sources = manaSources(state, seat).sort((a, b) => a.colors.length - b.colors.length);
  const chosen = new Set<ObjectId>();
  const need: Record<Color, number> = { ...cost.pips };
  const producers = (c: Color) => sources.filter((l) => l.colors.includes(c) && !chosen.has(l.id)).length;
  const colorsNeeded = COLORS.filter((c) => need[c] > 0).sort((a, b) => producers(a) - producers(b));
  for (const c of colorsNeeded) {
    while (need[c] > 0) {
      const source = sources.find((l) => l.colors.includes(c) && !chosen.has(l.id));
      if (!source) return null;
      chosen.add(source.id);
      need[c]--;
    }
  }
  let generic = cost.generic;
  for (const source of sources) {
    if (generic === 0) break;
    if (chosen.has(source.id)) continue;
    chosen.add(source.id);
    generic--;
  }
  if (generic > 0) return null;
  return [...chosen];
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
    if (!autoPay(state, seat, cost)) return null;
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
