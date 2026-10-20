import { tr } from '../i18n';
/**
 * The Goldfish button, the same in the solo gallery and the Oficina: one look,
 * one tooltip, and a spinner while the deck is being prepared (a workshop
 * deck waits on the edge; a catalog one starts at once).
 */
import { useState } from 'react';
import { Fish, Loader2 } from 'lucide-react';
import { Icon } from './Icon';

export function GoldfishButton({ onStart, disabled = false }: { onStart: () => void | Promise<unknown>; disabled?: boolean }) {
  const [busy, setBusy] = useState(false);
  const start = async () => {
    setBusy(true);
    try {
      await onStart();
    } finally {
      setBusy(false);
    }
  };
  return (
    <button
      type="button"
      className="btn-ghost"
      disabled={disabled || busy}
      aria-busy={busy}
      title={tr("Só você e o deck, na mesa à mão: sem bot, sem oponente")}
      onClick={start}
    >
      <Icon icon={busy ? Loader2 : Fish} size={14} className={busy ? 'builder__spin' : undefined} />
      Goldfish
    </button>
  );
}
