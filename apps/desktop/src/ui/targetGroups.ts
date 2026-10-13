import { tr } from '../i18n';
/**
 * Sorts the legal targets the engine enumerated into readable groups for the
 * targets prompt: players first, then each battlefield by controller (yours
 * first, then seat order), then anything off the battlefield. Presentation
 * only — every Target is passed through untouched, none is added or dropped
 * (ADR-003).
 */
import type { ObjectView, PlayerView, Seat, Target } from '@mtg-runner/engine';

export interface TargetGroup {
  key: string;
  label: string;
  /** the seat whose colour marks the group */
  hue?: Seat;
  targets: Target[];
}

const TYPE_ORDER = ['Creature', 'Planeswalker', 'Artifact', 'Enchantment', 'Land'];

function typeRank(o: ObjectView): number {
  const i = TYPE_ORDER.findIndex((t) => o.types.includes(t as ObjectView['types'][number]));
  return i === -1 ? TYPE_ORDER.length : i;
}

/** A visible card anywhere in the view, by object id. */
export function targetObject(view: PlayerView, objectId: number): ObjectView | null {
  return (
    view.battlefield.find((o) => o.objectId === objectId) ??
    view.stack.find((s) => s.spell?.objectId === objectId)?.spell ??
    view.zones
      .flatMap((z) => [...z.hand, ...z.command, ...z.graveyard, ...z.exile])
      .find((o): o is ObjectView => !('hidden' in o) && o.objectId === objectId) ??
    null
  );
}

export function groupTargets(view: PlayerView, legal: readonly Target[], you: Seat): TargetGroup[] {
  const players: Target[] = [];
  const bySeat = new Map<Seat, { target: Target; obj: ObjectView }[]>();
  const elsewhere: { target: Target; obj: ObjectView | null }[] = [];

  for (const t of legal) {
    if (t.kind === 'player') {
      players.push(t);
      continue;
    }
    const obj = targetObject(view, t.objectId);
    if (obj && obj.zone === 'battlefield') {
      const list = bySeat.get(obj.controller) ?? [];
      list.push({ target: t, obj });
      bySeat.set(obj.controller, list);
    } else {
      elsewhere.push({ target: t, obj });
    }
  }

  const byTypeThenName = (a: { obj: ObjectView }, b: { obj: ObjectView }) =>
    typeRank(a.obj) - typeRank(b.obj) || a.obj.name.localeCompare(b.obj.name, 'pt-BR');

  const groups: TargetGroup[] = [];
  if (players.length) {
    const seatOrder = (t: Target) => (t.kind === 'player' ? (t.seat === you ? -1 : t.seat) : 0);
    groups.push({ key: 'players', get label() { return tr("Jogadores"); }, targets: [...players].sort((a, b) => seatOrder(a) - seatOrder(b)) });
  }
  const seats = [...bySeat.keys()].sort((a, b) => (a === you ? -1 : b === you ? 1 : a - b));
  for (const seat of seats) {
    groups.push({
      key: `seat-${seat}`,
      get label() { return seat === you ? tr("Seu campo") : tr("Campo de {0}", [view.players[seat]?.name ?? `assento ${seat}`]); },
      hue: seat,
      targets: bySeat.get(seat)!.sort(byTypeThenName).map((x) => x.target),
    });
  }
  if (elsewhere.length) {
    groups.push({
      key: 'elsewhere',
      get label() { return tr("Outras zonas"); },
      targets: elsewhere
        .sort((a, b) => (a.obj?.name ?? '').localeCompare(b.obj?.name ?? '', 'pt-BR'))
        .map((x) => x.target),
    });
  }
  return groups;
}
