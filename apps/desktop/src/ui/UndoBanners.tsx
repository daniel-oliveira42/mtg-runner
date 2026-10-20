import { plural, tr, useLanguage } from '../i18n';
/**
 * Undo with consent (§4.5): the open request as each seat sees it — the
 * requester can cancel, the seats it waits on accept or refuse, everyone else
 * just watches — then how it ended, and the "fulano desfez: …" line once a
 * rewind went through.
 */
import type { PlayerView, Seat } from '@mtg-runner/engine';
import type { Table } from '../game/useTable';
import { summarizeUndo, type UndoNotice } from '../game/undo';

export function UndoBanners({ table, view }: { table: Table; view: PlayerView }) {
  const language = useLanguage();
  const name = (s: Seat) => view.players[s]?.name ?? tr("assento {0}", [s]);
  const names = (seats: readonly Seat[]) => seats.map(name).join(', ');
  const you = table.youSeat;
  const req = table.rewindRequest;
  const summary = req ? summarizeUndo(table.undoFacts(req.to), req.by) : null;

  return (
    <>
      {req && summary && (
        <div className="banner banner--warning banner--undo" role={req.waiting.includes(you) ? 'alertdialog' : 'status'} data-undo-request={req.id}>
          <span className="undo-request">
            <span>
              {req.by === you
                ? summary.first ? tr("Desfazer até “{0}”?", [summary.first]) : tr("Desfazer sua última ação?")
                : req.waiting.includes(you) || req.accepted.includes(you)
                  ? summary.first ? tr("{0} quer desfazer até “{1}”.", [name(req.by), summary.first]) : tr("{0} quer desfazer a última ação.", [name(req.by)])
                  : summary.first ? tr("{0} pediu para desfazer até “{1}”; esperando {2}…", [name(req.by), summary.first, names(req.waiting)])
                    : tr("{0} pediu para desfazer; esperando {1}…", [name(req.by), names(req.waiting)])}
            </span>
            {summary.others.length > 0 && (req.by === you || req.waiting.includes(you)) && (
              <span className="undo-request__also">
                {tr("Também volta:")}
                <ul>
                  {summary.others.map((f) => <li key={f.id}>{f.translations?.[language]?.text ?? f.text}</li>)}
                </ul>
              </span>
            )}
            {req.by === you && <span>{tr("Esperando {0}…", [names(req.waiting)])}</span>}
            {req.accepted.includes(you) && <span>{tr("Você aceitou; esperando {0}…", [names(req.waiting)])}</span>}
          </span>
          <span className="banner__actions">
            {req.by === you && (
              <button type="button" className="banner__report" onClick={() => table.respondRewind(req.id, false)}>{tr("Cancelar pedido")}</button>
            )}
            {req.waiting.includes(you) && (
              <>
                <button type="button" className="banner__report" onClick={() => table.respondRewind(req.id, true)}>{tr("Aceitar")}</button>
                <button type="button" className="banner__report" onClick={() => table.respondRewind(req.id, false)}>{tr("Recusar")}</button>
              </>
            )}
          </span>
        </div>
      )}
      {table.rewindNotice && noticeText(table.rewindNotice, you, name) && (
        <div className="banner banner--warning" role="status">
          <span>{noticeText(table.rewindNotice, you, name)}</span>
        </div>
      )}
      {table.rewound && (
        <div className="banner banner--warning" role="status">
          <span>
            {table.rewound.facts.length > 0
              ? <>
                  {tr("{0} desfez: {1}", [name(table.rewound.by), table.rewound.facts[0]!])}
                  {table.rewound.facts.length > 1 && <>{' '}{plural(table.rewound.facts.length - 1, "e mais 1", "e mais {0}")}</>}
                </>
              : <>
                  {name(table.rewound.by)}{' '}{tr("voltou a fita — desfez")}{' '}
                  {table.rewound.undone.length} {table.rewound.undone.length === 1 ? tr("evento") : tr("eventos")}
                </>}
          </span>
          <span className="banner__actions">
            <button type="button" className="banner__report" onClick={() => table.clearRewound()}>{tr("Ok")}</button>
          </span>
        </div>
      )}
    </>
  );
}

/** One line for a request that did not go through; the requester already knows they cancelled. */
export function noticeText(n: UndoNotice, you: Seat, name: (s: Seat) => string): string | null {
  switch (n.outcome) {
    case 'refused':
      if (n.seat === undefined) return null;
      return n.by === you ? tr("{0} recusou o desfazer.", [name(n.seat)]) : tr("{0} recusou o desfazer de {1}.", [name(n.seat), name(n.by)]);
    case 'stale':
      return n.by === you ? tr("A mesa mudou — seu pedido de desfazer caiu.") : tr("A mesa mudou — o pedido de desfazer de {0} caiu.", [name(n.by)]);
    case 'cancelled':
      return n.by === you ? null : tr("{0} cancelou o pedido de desfazer.", [name(n.by)]);
  }
}
