import { tr } from '../i18n';
import type { PlayerView } from '@mtg-runner/engine';
import type { Table } from '../game/useTable';
import { Dialog } from './Dialog';
import { LibraryControls } from './LibraryControls';

/** The library chip's manual controls, shared with the Z kit. */
export function LibraryAccess({ table, view, onClose }: { table: Table; view: PlayerView; onClose: () => void }) {
  const size = view.zones[table.youSeat]?.librarySize ?? 0;
  return (
    <Dialog title={tr("Grimório")} eyebrow={tr("Ações manuais · {0} carta{1}", [size, size === 1 ? '' : 's'])} onClose={onClose}>
      <LibraryControls table={table} view={view} onClose={onClose} />
    </Dialog>
  );
}
