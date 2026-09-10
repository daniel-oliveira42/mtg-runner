import type { GameState } from './state';
import type { PriorityOption } from './decisions';
import type { ObjectId, Seat } from './ids';
import { BASIC_TYPE_COLOR, COLORS, manaValue, parseManaCost, type Color, type ManaCost } from './cards';
import { computeCharacteristics, faceOf, type Characteristics } from './characteristics';
import { legalTargets } from './interpreter';

interface ManaLand {
  id: ObjectId;
  colors: Color[];
}

/** Untapped lands the seat controls and the colors they can produce (M0: basic land types only). */
export function manaLands(state: GameState, seat: Seat): ManaLand[] {
  const out: ManaLand[] = [];
  for (const id of state.battlefield) {
    const o = state.objects[id];
    if (!o || o.controller !== seat || o.tapped) continue;
    const ch = computeCharacteristics(state, o);
    if (!ch.isLand) continue;
    const colors = ch.subtypes.map((s) => BASIC_TYPE_COLOR[s]).filter((c): c is Color => !!c);
    if (colors.length) out.push({ id, colors: [...new Set(colors)] });
  }
  return out;
}

/** Greedy payment: scarce colors first, mono-producers before multi-producers, generic last. */
export function autoPay(state: GameState, seat: Seat, cost: ManaCost): ObjectId[] | null {
  if (cost.unsupported.length) return null;
  const lands = manaLands(state, seat).sort((a, b) => a.colors.length - b.colors.length);
  const chosen = new Set<ObjectId>();
  const need: Record<Color, number> = { ...cost.pips };
  const producers = (c: Color) => lands.filter((l) => l.colors.includes(c) && !chosen.has(l.id)).length;
  const colorsNeeded = COLORS.filter((c) => need[c] > 0).sort((a, b) => producers(a) - producers(b));
  for (const c of colorsNeeded) {
    while (need[c] > 0) {
      const land = lands.find((l) => l.colors.includes(c) && !chosen.has(l.id));
      if (!land) return null;
      chosen.add(land.id);
      need[c]--;
    }
  }
  let generic = cost.generic;
  for (const land of lands) {
    if (generic === 0) break;
    if (chosen.has(land.id)) continue;
    chosen.add(land.id);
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
  return options;
}
