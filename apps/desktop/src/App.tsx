import { useState } from 'react';
import { useTable, type TableSource } from './game/useTable';
import { Table } from './ui/Table';
import { usePrompt } from './ui/usePrompt';
import { Controls } from './ui/Controls';
import { GodPanel } from './ui/Inspector';
import { Lobby } from './ui/Lobby';
import { ManualPanel } from './ui/ManualPanel';

export function App() {
  const [source, setSource] = useState<TableSource | null>(null);
  const table = useTable(source);
  const { node, interaction, yourMove } = usePrompt(table);
  const [manual, setManual] = useState(false);
  const view = table.snapshot.view;

  if (source === null) {
    return <Lobby onSource={setSource} />;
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
