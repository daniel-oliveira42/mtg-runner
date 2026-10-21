import { tr } from '../i18n';
/**
 * "Em vigor": what is in force on the table right now and goes away by itself
 * — pumps until end of turn, cards someone may play from another zone, who
 * holds the crown — plus the lasting modifiers nobody
 * should forget. Pure, read straight off the view: nothing here is tracked
 * separately, so it can never go stale.
 */
import type { Modifier, ObjectView, PlayerView, Seat } from '@mtg-runner/engine';
import { describeModifier } from './statusItems';
import { cardName } from './cardFaces';

export type EffectKind = 'turn' | 'play' | 'designation' | 'lasting';

export const EFFECT_GROUP_LABEL: Record<EffectKind, string> = {
  get turn() { return tr("Até o fim do turno"); },
  get play() { return tr("Pode jogar de outra zona"); },
  get designation() { return tr("Mesa"); },
  get lasting() { return tr("Duradouro"); },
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
  get exile() { return tr("do exílio"); },
  get graveyard() { return tr("do cemitério"); },
  get library() { return tr("da biblioteca"); },
  get hand() { return tr("da mão"); },
  get command() { return tr("da zona de comando"); },
};

function modifierText(mods: Modifier[]): string {
  // the group already says "até o fim do turno"
  return mods.map((m) => describeModifier({ ...m, until: null })).join(' · ');
}

export function activeEffects(view: PlayerView): ActiveEffect[] {
  const out: ActiveEffect[] = [];
  const nameOf = (seat: Seat) => view.players[seat]?.name ?? tr("assento {0}", [seat]);

  for (const o of view.battlefield) {
    const turn = o.modifiers.filter((m) => m.until === 'endOfTurn');
    const lasting = o.modifiers.filter((m) => m.until === null);
    if (turn.length) out.push({ key: `t${o.objectId}`, kind: 'turn', label: cardName(o), detail: modifierText(turn), card: o, hue: o.controller });
    if (lasting.length) out.push({ key: `l${o.objectId}`, kind: 'lasting', label: cardName(o), detail: modifierText(lasting), card: o, hue: o.controller });
  }

  for (const z of view.zones) {
    for (const c of [...z.exile, ...z.graveyard, ...z.hand, ...z.command]) {
      if ('hidden' in c || !c.mayPlay) continue;
      const { seat, until } = c.mayPlay;
      const when = until === 'endOfTurn' ? tr(" · até o fim do turno") : until === 'yourNextTurn' ? tr(" · até o próximo turno de {0}", [nameOf(seat)]) : '';
      out.push({ key: `p${c.objectId}`, kind: 'play', label: c.name, get detail() { return tr("{0} pode jogar {1}{2}", [nameOf(seat), FROM_ZONE[c.zone] ?? '', when]); }, card: c, hue: seat });
    }
  }

  if (view.designations.monarch !== null) {
    const monarch = view.designations.monarch;
    out.push({ key: 'monarch', kind: 'designation', get label() { return tr("{0} é o monarca", [nameOf(monarch)]); }, get detail() { return tr("compra um card na própria etapa final"); }, hue: monarch });
  }
  if (view.designations.initiative !== null) {
    const initiative = view.designations.initiative;
    out.push({ key: 'initiative', kind: 'designation', get label() { return tr("{0} tem a iniciativa", [nameOf(initiative)]); }, get detail() { return tr("explora o Undercity na própria manutenção"); }, hue: initiative });
  }

  return out.sort((a, b) => ORDER.indexOf(a.kind) - ORDER.indexOf(b.kind));
}
