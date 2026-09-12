import { useState } from 'react';
import { useTable } from './game/useTable';
import { deckOptions } from './game/setup';
import { Table } from './ui/Table';
import { usePrompt } from './ui/usePrompt';
import { Controls } from './ui/Controls';
import { GodPanel } from './ui/Inspector';
import { DeckPicker } from './ui/DeckPicker';
import { ManualPanel } from './ui/ManualPanel';

export function App() {
  const [chosenDeckIndex, setChosenDeckIndex] = useState<number | null>(null);
  const table = useTable(chosenDeckIndex);
  const { node, interaction, yourMove } = usePrompt(table);
  const [manual, setManual] = useState(false);
  const view = table.snapshot.view;

  if (chosenDeckIndex === null) {
    return <DeckPicker options={deckOptions()} onPick={setChosenDeckIndex} />;
  }

  return (
    <Table
      table={table}
      interaction={interaction}
      prompt={node}
      yourMove={yourMove}
      controls={
        <>
          <Controls table={table} onChangeDeck={() => setChosenDeckIndex(null)} />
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
