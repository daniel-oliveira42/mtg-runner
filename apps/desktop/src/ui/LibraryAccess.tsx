import { tr } from '../i18n';
import type { PlayerView, Seat } from '@mtg-runner/engine';
import type { Table } from '../game/useTable';
import { Dialog } from './Dialog';
import { LibraryControls } from './LibraryControls';

/** The library chip's manual controls, shared with the Z kit — on yours, or at the table on another player's. */
export function LibraryAccess({ table, view, player = table.youSeat, onClose }: { table: Table; view: PlayerView; player?: Seat; onClose: () => void }) {
  const size = view.zones[player]?.librarySize ?? 0;
  const title = player === table.youSeat ? tr("Grimório") : tr("Grimório de {0}", [view.players[player]?.name ?? '']);
  return (
    <Dialog title={title} eyebrow={tr("Ações manuais · {0} carta{1}", [size, size === 1 ? '' : 's'])} onClose={onClose}>
      <LibraryControls table={table} view={view} player={player} onClose={onClose} />
    </Dialog>
  );
}
