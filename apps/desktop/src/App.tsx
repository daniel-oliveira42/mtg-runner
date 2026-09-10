import { useTable } from './game/useTable';
import { Table } from './ui/Table';

export function App() {
  const table = useTable();
  return <Table table={table} />;
}
