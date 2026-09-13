import { useState } from 'react';
import type { Seat } from '@mtg-runner/engine';
import { useTable, type TableSource } from './game/useTable';
import type { ReportKind } from './game/bugReport';
import { Table } from './ui/Table';
import { usePrompt } from './ui/usePrompt';
import { Controls } from './ui/Controls';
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
  const [reportOpen, setReportOpen] = useState(false);
  const [reportWhat, setReportWhat] = useState('');
  const [reportKind, setReportKind] = useState<ReportKind>('bug');
  const view = table.snapshot.view;

  const chooseSource = (s: TableSource) => {
    if (s.mode === 'network') setLastNetwork({ address: s.address, seat: s.seat });
    setSource(s);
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

  return (
    <>
      <Table
        table={table}
        interaction={interaction}
        prompt={node}
        yourMove={yourMove}
        onReportError={(msg) => openReport({ what: msg, kind: 'bug' })}
        controls={
          <>
            <Controls table={table} onChangeDeck={() => setSource(null)} onReport={() => openReport()} />
            <button className={manual ? 'btn--picked' : ''} onClick={() => setManual((m) => !m)}>
              atalhos
            </button>
          </>
        }
        aside={
          view && (
            <>
              {manual && <ManualPanel table={table} view={view} />}
              <GodPanel view={view} />
            </>
          )
        }
      />
      {report}
    </>
  );
}
