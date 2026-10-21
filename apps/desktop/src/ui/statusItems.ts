import { tr } from '../i18n';
import { withLanguage, type Language } from '../i18n';
/**
 * What a permanent is showing right now: computed keywords, modifier flags,
 * temporary pumps and counters that are not already a keyword. Pure — the
 * overlay and the inspector both read this list.
 */
import { SUPPORTED_KEYWORDS, parsePtCounter, type Modifier, type ModifierFlag, type ObjectView } from '@mtg-runner/engine';
import { cardName } from './cardFaces';

export type StatusKind = 'keyword' | 'flag' | 'pump' | 'plus' | 'minus' | 'counter';

export interface StatusItem {
  id: string;
  kind: StatusKind;
  /** lookup key for the icon map (keyword, flag, '+1/+1', 'pump', …) */
  key: string;
  label: string;
  count?: number;
  text?: string;
}

export const STATUS_MAX = 4;
export const STATUS_MAX_COMPACT = 2;

export const KEYWORD_LABEL: Record<string, string> = {
  get flying() { return tr("voar"); },
  get reach() { return tr("alcance"); },
  get deathtouch() { return tr("toque mortal"); },
  get lifelink() { return tr("vínculo com a vida"); },
  get haste() { return tr("ímpeto"); },
  get vigilance() { return tr("vigilância"); },
  get defender() { return tr("defensor"); },
  get flash() { return tr("lampejo"); },
  get trample() { return tr("atropelar"); },
  get 'first strike'() { return tr("iniciativa"); },
  get 'double strike'() { return tr("golpe duplo"); },
  get menace() { return tr("ameaça"); },
  get indestructible() { return tr("indestrutível"); },
  get hexproof() { return tr("resistência a magia"); },
  get shroud() { return tr("manto"); },
};

export const FLAG_LABEL: Record<ModifierFlag, string> = {
  get doesntUntap() { return tr("não desvira"); },
  get cantAttack() { return tr("não ataca"); },
  get cantBlock() { return tr("não bloqueia"); },
  get losesAbilities() { return tr("perde habilidades"); },
  get unblockable() { return tr("não pode ser bloqueado"); },
};

const FLAG_ORDER: ModifierFlag[] = ['doesntUntap', 'cantAttack', 'cantBlock', 'losesAbilities', 'unblockable'];

/** Signed P/T chip: `+2/+2`, `−1/−1`, `+3/+0`. */
export function formatPump(power: number, toughness: number): string {
  const fmt = (n: number) => (n > 0 ? `+${n}` : n === 0 ? '+0' : `−${Math.abs(n)}`);
  return `${fmt(power)}/${fmt(toughness)}`;
}

export function describeModifier(m: Modifier, language?: Language): string {
  return language ? withLanguage(language, () => describeModifierText(m)) : describeModifierText(m);
}
function describeModifierText(m: Modifier): string {
  const bits: string[] = [];
  if (m.power !== undefined || m.toughness !== undefined) bits.push(formatPump(m.power ?? 0, m.toughness ?? 0));
  for (const k of m.keywords ?? []) bits.push(KEYWORD_LABEL[k.toLowerCase()] ?? k);
  for (const f of m.flags ?? []) bits.push(FLAG_LABEL[f]);
  const body = bits.join(', ') || m.note || tr("efeito");
  return m.until === 'endOfTurn' ? tr("{0} até o fim do turno", [body]) : body;
}

export function cardStatusItems(card: ObjectView): StatusItem[] {
  const items: StatusItem[] = [];
  const keywordSet = new Set(card.keywords.map((k) => k.toLowerCase()));

  for (const raw of card.keywords) {
    const key = raw.toLowerCase();
    items.push({ id: `kw:${key}`, kind: 'keyword', key, label: KEYWORD_LABEL[key] ?? raw });
  }

  const flags = new Set<ModifierFlag>();
  let pumpP = 0;
  let pumpT = 0;
  for (const m of card.modifiers) {
    for (const f of m.flags ?? []) flags.add(f);
    if (m.power !== undefined || m.toughness !== undefined) {
      pumpP += m.power ?? 0;
      pumpT += m.toughness ?? 0;
    }
  }
  for (const f of FLAG_ORDER) {
    if (!flags.has(f)) continue;
    items.push({ id: `flag:${f}`, kind: 'flag', key: f, label: FLAG_LABEL[f] });
  }
  if (pumpP !== 0 || pumpT !== 0) {
    const text = formatPump(pumpP, pumpT);
    items.push({ id: 'pump', kind: 'pump', key: 'pump', label: text, text });
  }

  const walker = card.types.includes('Planeswalker');
  for (const [name, n] of Object.entries(card.counters)) {
    if (n === 0) continue;
    if (name === 'loyalty' && walker) continue;
    const lower = name.toLowerCase();
    if (SUPPORTED_KEYWORDS.has(lower) && keywordSet.has(lower)) continue;
    const pt = parsePtCounter(name);
    if (pt) {
      const text = formatPump(pt.power * n, pt.toughness * n);
      items.push({ id: `c:${name}`, kind: pt.power < 0 || pt.toughness < 0 ? 'minus' : 'plus', key: name, label: `${name} ×${n} (${text})`, count: n, text });
    } else {
      items.push({ id: `c:${name}`, kind: 'counter', key: name, label: `${name} ${n}`, count: n, text: String(n) });
    }
  }

  return items;
}

export function visibleStatus(items: StatusItem[], max: number): { shown: StatusItem[]; overflow: number } {
  if (items.length <= max) return { shown: items, overflow: 0 };
  return { shown: items.slice(0, max), overflow: items.length - max };
}

export function statusTitle(card: ObjectView): string {
  const labels = cardStatusItems(card).map((i) => i.label);
  const name = cardName(card);
  return labels.length ? `${name}: ${labels.join(', ')}` : name;
}
