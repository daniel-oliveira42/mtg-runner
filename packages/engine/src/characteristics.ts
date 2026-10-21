/**
 * Computed characteristics of an object. M0 has NO layer system (CR 613):
 * P/T = base + counters + modifiers + statics from other permanents, summed.
 * Statics are matched against BASE characteristics to avoid recursion; statics
 * that depend on other statics are a M1 problem (documented in ROADMAP).
 */
import type { GameState, GameObject } from './state';
import type { CardDefinition, CardFace, CardType } from './cards';
import { manaValue, parseManaCost } from './cards';
import { SUPPORTED_KEYWORDS, type Ability, type Amount, type Selector } from './effects';
import type { ModifierFlag } from './state';
import { envFor, evalCondition, resolveAmount } from './conditions';
import type { ObjectId, Seat } from './ids';
import { PT_CORRECTION, parsePtCounter } from './ptCounters';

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

/**
 * A face-down permanent is a 2/2 creature with no name, no text, no subtypes
 * and no mana cost (CR 708.2) — morph, manifest, disguise, cloak alike. The
 * table plays the abilities its face-down form grants by hand.
 */
export const FACE_DOWN_FACE: CardFace = {
  name: '',
  typeLine: 'Creature',
  supertypes: [],
  types: ['Creature'],
  subtypes: [],
  colors: [],
  power: 2,
  toughness: 2,
  keywords: [],
  oracleText: '',
};

export function faceOf(state: GameState, obj: GameObject): CardFace {
  if (obj.faceDown && obj.zone === 'battlefield') return FACE_DOWN_FACE;
  const def = defOf(state, obj);
  const face = (def.faces[obj.faceIndex] ?? def.faces[0]) as CardFace;
  // Table mode reads no script: statics, keywords granted by script and the
  // scripted flag all fall away, and the card is its printed face.
  if (state.play === 'table' && face.script) {
    const { script: _script, ...printed } = face;
    return printed as CardFace;
  }
  return face;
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
  return computeWithPt(state, obj).ch;
}

/**
 * P/T a permanent would have, creature or not: printed (0 when none), statics,
 * P/T counters and modifiers. What a manual P/T edit is measured against.
 */
export function latentPowerToughness(state: GameState, obj: GameObject): { power: number; toughness: number } {
  const { p, t } = computeWithPt(state, obj);
  return { power: p, toughness: t };
}

function computeWithPt(state: GameState, obj: GameObject): { ch: Characteristics; p: number; t: number } {
  const ch = baseCharacteristics(state, obj);
  if (obj.zone !== 'battlefield') return { ch, p: ch.power ?? 0, t: ch.toughness ?? 0 };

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
      if (!staticHolds(state, ab, holder)) continue;
      if (ab.plus !== undefined) {
        const n = staticAmount(state, ab.plus, holder);
        p += n;
        if (ab.plusTo !== 'power') t += n;
      }
      p += ab.power ?? 0;
      t += ab.toughness ?? 0;
      ab.keywords?.forEach((k) => kw.add(k.toLowerCase()));
      for (const s of ab.subtypes ?? []) if (!ch.subtypes.includes(s)) ch.subtypes.push(s);
      for (const type of ab.addTypes ?? []) if (!ch.types.includes(type)) ch.types.push(type);
    }
  }

  // a keyword counter grants its keyword (CR 122.1b: deathtouch, flying… counters)
  for (const [name, n] of Object.entries(obj.counters)) if (n > 0 && SUPPORTED_KEYWORDS.has(name)) kw.add(name);

  for (const [name, count] of Object.entries(obj.counters)) {
    const pt = parsePtCounter(name);
    if (pt && count > 0) {
      p += pt.power * count;
      t += pt.toughness * count;
    }
  }

  for (const m of obj.modifiers) {
    p += m.power ?? 0;
    t += m.toughness ?? 0;
    m.keywords?.forEach((k) => kw.add(k.toLowerCase()));
    if (m.flags?.includes('losesAbilities')) loses = true;
  }
  if (loses) kw.clear();

  ch.keywords = [...kw];
  ch.isCreature = ch.types.includes('Creature');
  // a noncreature permanent shows P/T once someone annotated it at the table
  // (a P/T counter or a manual correction); it is still no creature (no combat, no 704.5f)
  const annotated = obj.modifiers.some((m) => m.note === PT_CORRECTION) ||
    Object.entries(obj.counters).some(([name, n]) => n > 0 && parsePtCounter(name));
  if (ch.isCreature || annotated) {
    ch.power = p;
    ch.toughness = t;
  }
  return { ch, p, t };
}

/**
 * A static with a condition or a counted `plus` reads the state while
 * characteristics are being computed. Nested reads skip those statics instead
 * of recursing (no layers, ADR-035): a count of creatures on the battlefield
 * inside a static sees them without other conditional statics.
 */
let evaluatingStatics = 0;

function staticHolds(state: GameState, ab: Extract<Ability, { kind: 'static' }>, holder: GameObject): boolean {
  if (!ab.condition && ab.plus === undefined) return true;
  if (evaluatingStatics > 0) return false;
  if (!ab.condition) return true;
  evaluatingStatics++;
  try {
    return evalCondition(state, ab.condition, envFor(holder.controller, holder.objectId));
  } finally {
    evaluatingStatics--;
  }
}

function staticAmount(state: GameState, amount: Amount, holder: GameObject): number {
  evaluatingStatics++;
  try {
    return resolveAmount(state, amount, envFor(holder.controller, holder.objectId));
  } finally {
    evaluatingStatics--;
  }
}

/** A flag from the object's own modifiers or from a static that applies to it ("This creature can't block."). */
export function hasFlag(state: GameState, obj: GameObject, flag: ModifierFlag): boolean {
  if (obj.modifiers.some((m) => m.flags?.includes(flag))) return true;
  if (obj.zone !== 'battlefield') return false;
  for (const hid of state.battlefield) {
    const holder = state.objects[hid];
    if (!holder || holder.modifiers.some((m) => m.flags?.includes('losesAbilities'))) continue;
    for (const ab of faceOf(state, holder).script?.abilities ?? []) {
      if (ab.kind !== 'static' || !ab.flags?.includes(flag)) continue;
      if (!matchesSelector(state, obj.objectId, ab.applies, holder.controller, holder.objectId, true)) continue;
      if (staticHolds(state, ab, holder)) return true;
    }
  }
  return false;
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
  if (sel.ownedBy === 'you' && state.cards[obj.cardId]?.owner !== you) return false;
  if (sel.isSelf && objectId !== self) return false;
  if (sel.attacking !== undefined && (obj.attacking !== null) !== sel.attacking) return false;
  if (sel.attackingPlayer !== undefined && (obj.attacking !== null && obj.attackingPlaneswalker == null) !== sel.attackingPlayer) return false;
  if (sel.attackingOpponent !== undefined && (obj.attacking !== null && obj.attacking !== you) !== sel.attackingOpponent) return false;
  if (sel.hostOfSelf && (self === null || state.objects[self]?.attachedTo !== objectId)) return false;
  if (sel.equipped !== undefined) {
    const equipped = state.battlefield.some((id) => {
      const a = state.objects[id];
      return a?.attachedTo === objectId && baseCharacteristics(state, a).subtypes.includes('Equipment');
    });
    if (equipped !== sel.equipped) return false;
  }
  if (sel.commander !== undefined && state.players.some((p) => p.commanders.includes(obj.cardId)) !== sel.commander) return false;
  if (sel.enteredThisTurn !== undefined && (obj.zone === 'battlefield' && obj.enteredTurn === state.turn.number) !== sel.enteredThisTurn) return false;
  if (sel.modified !== undefined) {
    // CR 700.9: counters, or an Equipment / an Aura its controller controls attached (ADR-036)
    const modified =
      Object.values(obj.counters).some((n) => n > 0) ||
      state.battlefield.some((id) => {
        const a = state.objects[id];
        if (a?.attachedTo !== objectId) return false;
        const sub = baseCharacteristics(state, a).subtypes;
        return sub.includes('Equipment') || (sub.includes('Aura') && a.controller === obj.controller);
      });
    if (modified !== sel.modified) return false;
  }
  const ch = useBase ? baseCharacteristics(state, obj) : computeCharacteristics(state, obj);
  if (sel.maxManaValueGraveyardCount) {
    const counted = sel.maxManaValueGraveyardCount;
    const count = (state.zones[you]?.graveyard ?? []).filter((id) => {
      const card = state.objects[id];
      return !!card && matchesCharacteristics(computeCharacteristics(state, card), counted, false, false);
    }).length;
    if (ch.manaValue > count) return false;
  }
  if (sel.greaterPowerThanSelf !== undefined) {
    const source = self !== null ? state.objects[self] : undefined;
    const sourcePower = source?.zone === 'battlefield' ? (computeCharacteristics(state, source).power ?? 0) : self !== null ? (state.departedSourcePower?.[self] ?? 0) : 0;
    if ((ch.power ?? 0) > sourcePower !== sel.greaterPowerThanSelf) return false;
  }
  return matchesCharacteristics(ch, sel, obj.tapped, state.cards[obj.cardId]?.isToken ?? false);
}

/** Selector against a characteristics snapshot (used for "last known information" of a dying object). */
export function matchesCharacteristics(ch: Characteristics, sel: Selector, tapped: boolean, isToken: boolean): boolean {
  if (sel.types && !sel.types.some((t) => ch.types.includes(t))) return false;
  if (sel.subtypes && !sel.subtypes.some((t) => ch.subtypes.includes(t))) return false;
  if (sel.supertypes && !sel.supertypes.some((t) => ch.supertypes.includes(t))) return false;
  if (sel.notTypes && sel.notTypes.some((t) => ch.types.includes(t))) return false;
  if (sel.colors && !sel.colors.some((c) => ch.colors.includes(c))) return false;
  if (sel.maxManaValue !== undefined && ch.manaValue > sel.maxManaValue) return false;
  if (sel.minManaValue !== undefined && ch.manaValue < sel.minManaValue) return false;
  if (sel.anyOf && !sel.anyOf.some((alt) => matchesCharacteristics(ch, alt, tapped, isToken))) return false;
  if (sel.notColors && sel.notColors.some((c) => ch.colors.includes(c))) return false;
  if (sel.notSupertypes && sel.notSupertypes.some((t) => ch.supertypes.includes(t))) return false;
  if (sel.keyword && !ch.keywords.includes(sel.keyword.toLowerCase())) return false;
  if (sel.tapped !== undefined && tapped !== sel.tapped) return false;
  if (sel.token !== undefined && isToken !== sel.token) return false;
  if (sel.minPower !== undefined && (ch.power ?? 0) < sel.minPower) return false;
  if (sel.maxPower !== undefined && (ch.power ?? 0) > sel.maxPower) return false;
  return true;
}
