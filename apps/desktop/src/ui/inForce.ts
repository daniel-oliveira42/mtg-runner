/**
 * "Em vigor": what is in force on the table right now and goes away by itself
 * — pumps until end of turn, cards someone may play from another zone, who
 * holds the crown — plus the lasting modifiers nobody
 * should forget. Pure, read straight off the view: nothing here is tracked
 * separately, so it can never go stale.
 */
import type { Modifier, ObjectView, PlayerView, Seat } from '@mtg-runner/engine';
import { describeModifier } from './statusItems';

export type EffectKind = 'turn' | 'play' | 'designation' | 'lasting';

export const EFFECT_GROUP_LABEL: Record<EffectKind, string> = {
  turn: 'Até o fim do turno',
  play: 'Pode jogar de outra zona',
  designation: 'Mesa',
  lasting: 'Duradouro',
};

const ORDER: EffectKind[] = ['turn', 'play', 'designation', 'lasting'];

export interface ActiveEffect {
  key: string;
  kind: EffectKind;
  label: string;
  detail: string;
  /** the card it is about, for the inspector and the card menu */
  card?: ObjectView;
  hue: Seat;
}

const FROM_ZONE: Record<string, string> = {
  exile: 'do exílio',
  graveyard: 'do cemitério',
  library: 'da biblioteca',
  hand: 'da mão',
  command: 'da zona de comando',
};

function modifierText(mods: Modifier[]): string {
  // the group already says "até o fim do turno"
  return mods.map((m) => describeModifier({ ...m, until: null })).join(' · ');
}

export function activeEffects(view: PlayerView): ActiveEffect[] {
  const out: ActiveEffect[] = [];
  const nameOf = (seat: Seat) => view.players[seat]?.name ?? `assento ${seat}`;

  for (const o of view.battlefield) {
    const turn = o.modifiers.filter((m) => m.until === 'endOfTurn');
    const lasting = o.modifiers.filter((m) => m.until === null);
    if (turn.length) out.push({ key: `t${o.objectId}`, kind: 'turn', label: o.name, detail: modifierText(turn), card: o, hue: o.controller });
    if (lasting.length) out.push({ key: `l${o.objectId}`, kind: 'lasting', label: o.name, detail: modifierText(lasting), card: o, hue: o.controller });
  }

  for (const z of view.zones) {
    for (const c of [...z.exile, ...z.graveyard, ...z.hand, ...z.command]) {
      if ('hidden' in c || !c.mayPlay) continue;
      const { seat, until } = c.mayPlay;
      const when = until === 'endOfTurn' ? ' · até o fim do turno' : until === 'yourNextTurn' ? ` · até o próximo turno de ${nameOf(seat)}` : '';
      out.push({ key: `p${c.objectId}`, kind: 'play', label: c.name, detail: `${nameOf(seat)} pode jogar ${FROM_ZONE[c.zone] ?? ''}${when}`, card: c, hue: seat });
    }
  }

  if (view.designations.monarch !== null) {
    out.push({ key: 'monarch', kind: 'designation', label: `${nameOf(view.designations.monarch)} é o monarca`, detail: 'compra um card na própria etapa final', hue: view.designations.monarch });
  }
  if (view.designations.initiative !== null) {
    out.push({ key: 'initiative', kind: 'designation', label: `${nameOf(view.designations.initiative)} tem a iniciativa`, detail: 'explora o Undercity na própria manutenção', hue: view.designations.initiative });
  }

  return out.sort((a, b) => ORDER.indexOf(a.kind) - ORDER.indexOf(b.kind));
}
