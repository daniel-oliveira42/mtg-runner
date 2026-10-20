import { tr } from '../i18n';
import { getSettings } from '../game/settings';
/**
 * Past reveals archived in the seat-scoped narrative — what the table can still
 * consult after an end-of-turn grant expires (RevealSheet). Each moment is
 * exactly what this observer was shown; reload clears it (NarrativeStore).
 */
import type { Seat } from '@mtg-runner/engine';
import type { Fact, FactReveal, FactTurn, NarrativeSnapshot } from '../game/narrative';

export interface RevealMoment {
  id: number;
  turn: FactTurn;
  fact: Fact;
  reveal: FactReveal;
}

/** Reveals still standing (not undone by rewind), newest first. */
export function revealMoments(narrative: NarrativeSnapshot): RevealMoment[] {
  const out: RevealMoment[] = [];
  for (const turn of narrative.turns) {
    for (const fact of turn.facts) {
      if (fact.kind === 'revealed' && fact.reveal && !fact.undone) out.push({ id: fact.id, turn, fact, reveal: fact.reveal });
    }
  }
  return out.reverse();
}

const fold = (s: string) => s.toLocaleLowerCase(getSettings().language);

/** By who revealed and by card name, the fact's text or the turn number. */
export function filterMoments(
  moments: readonly RevealMoment[],
  { seat, query }: { seat: Seat | null; query: string },
): RevealMoment[] {
  const q = fold(query.trim());
  return moments.filter(
    (m) =>
      (seat === null || m.reveal.by === seat) &&
      (!q ||
        fold(m.fact.translations?.[getSettings().language]?.text ?? m.fact.text).includes(q) ||
        m.reveal.cards.some((c) => fold(c.name).includes(q)) ||
        tr("turno {0}", [m.turn.number]).includes(q)),
  );
}

/** Who revealed anything, in seat order, with how many cards each one showed. */
export function revealSeats(moments: readonly RevealMoment[]): { seat: Seat; cards: number }[] {
  const by = new Map<Seat, number>();
  for (const m of moments) by.set(m.reveal.by, (by.get(m.reveal.by) ?? 0) + m.reveal.cards.length + m.reveal.hidden);
  return [...by].sort(([a], [b]) => a - b).map(([seat, cards]) => ({ seat, cards }));
}

const ZONE: Record<string, string> = {
  get hand() { return tr("mão"); },
  get library() { return tr("grimório"); },
  get exile() { return tr("exílio"); },
  get graveyard() { return tr("cemitério"); },
  get battlefield() { return tr("campo"); },
  get command() { return tr("comando"); },
  get stack() { return tr("pilha"); },
};

/** Where the cards came from: "mão inteira", "topo do grimório", "mão + exílio"… */
export function revealZoneLabel(reveal: FactReveal): string | null {
  if (reveal.wholeHand) return tr("mão inteira");
  const zones = [...new Set(reveal.cards.map((c) => c.zone))];
  if (!zones.length) return null;
  if (zones.length === 1 && zones[0] === 'library') return tr("topo do grimório");
  return zones.map((z) => ZONE[z] ?? z).join(' + ');
}

/** Total cards across moments — the sheet's count and the sidebar badge. */
export function revealCardCount(moments: readonly RevealMoment[]): number {
  return moments.reduce((n, m) => n + m.reveal.cards.length + m.reveal.hidden, 0);
}
