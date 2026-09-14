import { useCallback, useEffect, useRef, useState } from 'react';
import type { Seat } from '@mtg-runner/engine';
import { useTable, type TableSource } from './game/useTable';
import type { ReportKind } from './game/bugReport';
import { Table } from './ui/Table';
import { usePrompt } from './ui/usePrompt';
import { Controls, type TableVista } from './ui/Controls';
import { GodPanel } from './ui/Inspector';
import { Lobby } from './ui/Lobby';
import { ManualPanel } from './ui/ManualPanel';
import { ReportBug } from './ui/ReportBug';

export function App() {
  const [source, setSource] = useState<TableSource | null>(null);
  // Survives setSource(null) (the "sair da partida" path) so a dropped connection's
  // host+seat can pre-fill NetworkJoin instead of making the player retype it (V1.2 passo 4).
  const [lastNetwork, setLastNetwork] = useState<{ address: string; seat: Seat } | null>(null);
  const table = useTable(source);
  const { node, interaction, yourMove } = usePrompt(table);
  const [manual, setManual] = useState(false);
  const closeManual = useCallback(() => setManual(false), []);
  const [asideOpen, setAsideOpen] = useState(true);
  const [vista, setVista] = useState<TableVista>({ kind: 'mesa' });
  const [reportOpen, setReportOpen] = useState(false);
  const [reportWhat, setReportWhat] = useState('');
  const [reportKind, setReportKind] = useState<ReportKind>('bug');
  const view = table.snapshot.view;
  const pending = table.snapshot.pending;

  // Combat needs every defender visible — snap back to the classic table.
  useEffect(() => {
    if (pending && (pending.kind === 'attackers' || pending.kind === 'blockers')) {
      setVista({ kind: 'mesa' });
    }
  }, [pending]);

  // Opening hand review (mulligan, then bottoming if you mulliganed — ADR-013)
  // focuses your own board. AnimationQueue holds the next pending and sets
  // snapshot.pending to null while steps play — stay in `you` across a reshape
  // (keep:false) so the table does not flash. Leaving is immediate when you
  // finish: keep with no bottom (`mulligans === 0`) or after `cardsBottomed`.
  // Someone else's mulligan (sequential by seat) never enters this flow.
  const inMulliganFlow = useRef(false);
  const animating = table.snapshot.event;
  useEffect(() => {
    const mine =
      !!pending &&
      (pending.kind === 'mulligan' || pending.kind === 'bottom') &&
      pending.seat === table.youSeat;
    if (mine) {
      setVista({ kind: 'you' });
      inMulliganFlow.current = true;
      return;
    }
    if (inMulliganFlow.current && pending === null) {
      const finished =
        (animating?.type === 'mulliganDecided' &&
          animating.seat === table.youSeat &&
          animating.keep &&
          animating.mulligans === 0) ||
        (animating?.type === 'cardsBottomed' && animating.seat === table.youSeat);
      if (!finished) return; // reshape (or keep→bottom) still animating
      inMulliganFlow.current = false;
      setVista({ kind: 'mesa' });
      return;
    }
    if (inMulliganFlow.current) {
      inMulliganFlow.current = false;
      setVista({ kind: 'mesa' });
    }
  }, [pending, table.youSeat, animating]);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== 'Escape') return;
      setVista({ kind: 'mesa' });
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, []);

  const chooseSource = (s: TableSource) => {
    if (s.mode === 'network') setLastNetwork({ address: s.address, seat: s.seat });
    setSource(s);
    setVista({ kind: 'mesa' });
    setAsideOpen(true);
    setManual(false);
  };

  const openReport = (opts?: { what?: string; kind?: ReportKind }) => {
    setReportWhat(opts?.what ?? '');
    setReportKind(opts?.kind ?? 'bug');
    setReportOpen(true);
  };

  const report = (
    <ReportBug
      open={reportOpen}
      onClose={() => setReportOpen(false)}
      initialWhat={reportWhat}
      initialKind={reportKind}
      mode={source?.mode ?? null}
      seat={source === null ? null : table.youSeat}
      error={table.error}
      log={table.log}
      nameOf={view ? (seat) => view.players[seat]?.name ?? `assento ${seat}` : undefined}
    />
  );

  if (source === null) {
    return (
      <>
        <Lobby onSource={chooseSource} initialNetwork={lastNetwork ?? undefined} onReport={openReport} />
        {report}
      </>
    );
  }

  const opponents =
    view?.players
      .filter((p) => p.seat !== table.youSeat)
      .map((p) => ({ seat: p.seat, name: p.name })) ?? [];

  return (
    <>
      <Table
        table={table}
        interaction={interaction}
        prompt={node}
        yourMove={yourMove}
        asideOpen={asideOpen}
        vista={vista}
        onVista={setVista}
        onReportError={(msg) => openReport({ what: msg, kind: 'bug' })}
        controls={
          <Controls
            table={table}
            onChangeDeck={() => setSource(null)}
            onReport={() => openReport()}
            manual={manual}
            onToggleManual={() => setManual((m) => !m)}
            asideOpen={asideOpen}
            onToggleAside={() => setAsideOpen((o) => !o)}
            vista={vista}
            onVista={setVista}
            opponents={opponents}
          />
        }
        aside={view && <GodPanel view={view} />}
      />
      {manual && view && <ManualPanel table={table} view={view} onClose={closeManual} />}
      {report}
    </>
  );
}
