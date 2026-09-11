import { useState } from 'react';
import { useTable } from './game/useTable';
import { Table } from './ui/Table';
import { usePrompt } from './ui/usePrompt';
import { Controls, GodPanel } from './ui/Controls';
import { ManualPanel } from './ui/ManualPanel';

export function App() {
  const table = useTable();
  const { node, interaction, yourMove } = usePrompt(table);
  const [manual, setManual] = useState(false);
  const view = table.snapshot.view;

  return (
    <Table
      table={table}
      interaction={interaction}
      prompt={node}
      yourMove={yourMove}
      controls={
        <>
          <Controls table={table} />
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
