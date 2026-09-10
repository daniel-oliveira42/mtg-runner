import { useTable } from './game/useTable';
import { Table } from './ui/Table';
import { usePrompt } from './ui/usePrompt';

export function App() {
  const table = useTable();
  const { node, interaction } = usePrompt(table);
  return <Table table={table} interaction={interaction} prompt={node} />;
}
