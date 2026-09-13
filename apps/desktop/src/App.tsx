import { useState } from 'react';
import type { Seat } from '@mtg-runner/engine';
import { useTable, type TableSource } from './game/useTable';
import { Table } from './ui/Table';
import { usePrompt } from './ui/usePrompt';
import { Controls } from './ui/Controls';
import { GodPanel } from './ui/Inspector';
import { Lobby } from './ui/Lobby';
import { ManualPanel } from './ui/ManualPanel';

export function App() {
  const [source, setSource] = useState<TableSource | null>(null);
  // Survives setSource(null) (the "sair da partida" path) so a dropped connection's
  // host+seat can pre-fill NetworkJoin instead of making the player retype it (V1.2 passo 4).
  const [lastNetwork, setLastNetwork] = useState<{ address: string; seat: Seat } | null>(null);
  const table = useTable(source);
  const { node, interaction, yourMove } = usePrompt(table);
  const [manual, setManual] = useState(false);
  const view = table.snapshot.view;

  const chooseSource = (s: TableSource) => {
    if (s.mode === 'network') setLastNetwork({ address: s.address, seat: s.seat });
    setSource(s);
  };

  if (source === null) {
    return <Lobby onSource={chooseSource} initialNetwork={lastNetwork ?? undefined} />;
  }

  return (
    <Table
      table={table}
      interaction={interaction}
      prompt={node}
      yourMove={yourMove}
      controls={
        <>
          <Controls table={table} onChangeDeck={() => setSource(null)} />
          <button className={manual ? 'btn--picked' : ''} onClick={() => setManual((m) => !m)}>
            modo manual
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
  );
}
