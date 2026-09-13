/**
 * Computed characteristics of an object. M0 has NO layer system (CR 613):
 * P/T = base + counters + modifiers + statics from other permanents, summed.
 * Statics are matched against BASE characteristics to avoid recursion; statics
 * that depend on other statics are a M1 problem (documented in ROADMAP).
 */
import type { GameState, GameObject } from './state';
import type { CardDefinition, CardFace, CardType } from './cards';
import { manaValue, parseManaCost } from './cards';
import type { Selector } from './effects';
import type { ObjectId, Seat } from './ids';

export interface Characteristics {
  name: string;
  types: CardType[];
  supertypes: string[];
  subtypes: string[];
  colors: string[];
  keywords: string[];
  power: number | null;
  toughness: number | null;
  manaValue: number;
  isCreature: boolean;
  isLand: boolean;
  isPermanent: boolean;
  scripted: boolean;
}

const PERMANENT_TYPES: readonly CardType[] = ['Creature', 'Land', 'Artifact', 'Enchantment', 'Planeswalker', 'Battle'];

export function defOf(state: GameState, obj: GameObject): CardDefinition {
  const card = state.cards[obj.cardId];
  if (!card) throw new Error(`no card ${obj.cardId}`);
  const def = state.defs[card.oracleId];
  if (!def) throw new Error(`missing definition ${card.oracleId}`);
  return def;
}

export function faceOf(state: GameState, obj: GameObject): CardFace {
  const def = defOf(state, obj);
  return (def.faces[obj.faceIndex] ?? def.faces[0]) as CardFace;
}

export function baseCharacteristics(state: GameState, obj: GameObject): Characteristics {
  const f = faceOf(state, obj);
  const types = [...f.types];
  const subtypes = [...f.subtypes];
  let power = f.power ?? null;
  let toughness = f.toughness ?? null;
  // "As long as this isn't on the battlefield, it's a 1/1 Insect creature in addition to its other types." (ADR-033)
  if (obj.zone !== 'battlefield') {
    for (const ab of f.script?.abilities ?? []) {
      if (ab.kind !== 'whileOffBattlefield') continue;
      for (const t of ab.types ?? []) if (!types.includes(t)) types.push(t);
      for (const s of ab.subtypes ?? []) if (!subtypes.includes(s)) subtypes.push(s);
      if (ab.power !== undefined) power = ab.power;
      if (ab.toughness !== undefined) toughness = ab.toughness;
    }
  }
  return {
    name: f.name,
    types,
    supertypes: [...f.supertypes],
    subtypes,
    colors: [...f.colors],
    keywords: f.keywords.map((k) => k.toLowerCase()),
    power,
    toughness,
    manaValue: manaValue(parseManaCost(f.manaCost)),
    isCreature: types.includes('Creature'),
    isLand: types.includes('Land'),
    isPermanent: types.some((t) => PERMANENT_TYPES.includes(t)),
    scripted: !!f.script && !f.script.manualOnly,
  };
}

export function computeCharacteristics(state: GameState, obj: GameObject): Characteristics {
  const ch = baseCharacteristics(state, obj);
  if (obj.zone !== 'battlefield') return ch;

  let p = ch.power ?? 0;
  let t = ch.toughness ?? 0;
  const kw = new Set(ch.keywords);
  let loses = false;

  for (const hid of state.battlefield) {
    const holder = state.objects[hid];
    if (!holder) continue;
    if (holder.modifiers.some((m) => m.flags?.includes('losesAbilities'))) continue;
    const script = faceOf(state, holder).script;
    if (!script) continue;
    for (const ab of script.abilities) {
      if (ab.kind !== 'static') continue;
      if (!matchesSelector(state, obj.objectId, ab.applies, holder.controller, holder.objectId, true)) continue;
      p += ab.power ?? 0;
      t += ab.toughness ?? 0;
      ab.keywords?.forEach((k) => kw.add(k.toLowerCase()));
      for (const s of ab.subtypes ?? []) if (!ch.subtypes.includes(s)) ch.subtypes.push(s);
    }
  }

  const plus = obj.counters['+1/+1'] ?? 0;
  const minus = obj.counters['-1/-1'] ?? 0;
  p += plus - minus;
  t += plus - minus;

  for (const m of obj.modifiers) {
    p += m.power ?? 0;
    t += m.toughness ?? 0;
    m.keywords?.forEach((k) => kw.add(k.toLowerCase()));
    if (m.flags?.includes('losesAbilities')) loses = true;
  }
  if (loses) kw.clear();

  ch.keywords = [...kw];
  if (ch.isCreature) {
    ch.power = p;
    ch.toughness = t;
  }
  return ch;
}

export function matchesSelector(
  state: GameState,
  objectId: ObjectId,
  sel: Selector,
  you: Seat,
  self: ObjectId | null,
  useBase = false,
): boolean {
  const obj = state.objects[objectId];
  if (!obj) return false;
  const zone = sel.zone ?? 'battlefield';
  if (obj.zone !== zone) return false;
  if (sel.controller === 'you' && obj.controller !== you) return false;
  if (sel.controller === 'opponent' && obj.controller === you) return false;
  if (sel.excludeSelf && objectId === self) return false;
  if (sel.attacking !== undefined && (obj.attacking !== null) !== sel.attacking) return false;
  if (sel.hostOfSelf && (self === null || state.objects[self]?.attachedTo !== objectId)) return false;
  if (sel.equipped !== undefined) {
    const equipped = state.battlefield.some((id) => {
      const a = state.objects[id];
      return a?.attachedTo === objectId && baseCharacteristics(state, a).subtypes.includes('Equipment');
    });
    if (equipped !== sel.equipped) return false;
  }
  const ch = useBase ? baseCharacteristics(state, obj) : computeCharacteristics(state, obj);
  return matchesCharacteristics(ch, sel, obj.tapped, state.cards[obj.cardId]?.isToken ?? false);
}

/** Selector against a characteristics snapshot (used for "last known information" of a dying object). */
export function matchesCharacteristics(ch: Characteristics, sel: Selector, tapped: boolean, isToken: boolean): boolean {
  if (sel.types && !sel.types.some((t) => ch.types.includes(t))) return false;
  if (sel.subtypes && !sel.subtypes.some((t) => ch.subtypes.includes(t))) return false;
  if (sel.supertypes && !sel.supertypes.some((t) => ch.supertypes.includes(t))) return false;
  if (sel.keyword && !ch.keywords.includes(sel.keyword.toLowerCase())) return false;
  if (sel.tapped !== undefined && tapped !== sel.tapped) return false;
  if (sel.token !== undefined && isToken !== sel.token) return false;
  if (sel.minPower !== undefined && (ch.power ?? 0) < sel.minPower) return false;
  return true;
}
