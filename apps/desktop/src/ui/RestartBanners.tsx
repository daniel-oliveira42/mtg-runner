import type { PlayerView, Seat } from '@mtg-runner/engine';
import type { Table } from '../game/useTable';
import { tr } from '../i18n';

export function RestartBanners({ table, view }: { table: Table; view: PlayerView }) {
  const req = table.restartRequest;
  const notice = table.restartNotice;
  const name = (seat: Seat) => view.players[seat]?.name ?? tr("assento {0}", [seat]);
  const you = table.youSeat;
  return <>
    {req && <div className="banner banner--warning banner--undo" role={req.waiting.includes(you) ? 'alertdialog' : 'status'} data-restart-request={req.id}>
      <span className="undo-request">
        <span>{tr("{0} quer reiniciar a partida. Mesmos decks, novas mãos. Jogadores conectados e não eliminados precisam aceitar.", [name(req.by)])}</span>
        <span>{req.accepted.includes(you)
          ? tr("Você aceitou; esperando {0}…", [req.waiting.map(name).join(', ')])
          : tr("Esperando {0}…", [req.waiting.map(name).join(', ')])}</span>
      </span>
      <span className="banner__actions">
        {req.by === you && <button type="button" className="banner__report" disabled={!table.connected} onClick={() => table.respondRestart(req.id, false)}>{tr("Cancelar pedido")}</button>}
        {req.waiting.includes(you) && <>
          <button type="button" className="banner__report" disabled={!table.connected} onClick={() => table.respondRestart(req.id, true)}>{tr("Aceitar")}</button>
          <button type="button" className="banner__report" disabled={!table.connected} onClick={() => table.respondRestart(req.id, false)}>{tr("Recusar")}</button>
        </>}
      </span>
    </div>}
    {notice && <div className="banner banner--warning" role="status">
      <span>{notice.outcome === 'refused' && notice.seat !== undefined
        ? tr("{0} recusou o reinício da partida.", [name(notice.seat)])
        : notice.outcome === 'cancelled'
          ? tr("{0} cancelou o pedido de reinício.", [name(notice.by)])
          : tr("O pedido de reinício não está mais aberto.")}</span>
      <span className="banner__actions"><button type="button" className="banner__report" onClick={table.clearRestartNotice}>{tr("Ok")}</button></span>
    </div>}
  </>;
}
