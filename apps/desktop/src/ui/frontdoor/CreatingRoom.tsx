import { tr } from '../../i18n';
/**
 * While the room is being created: the table seen from above, a gold sweep
 * around its rim and the four seats lighting up in their hues, the way the
 * waiting room will show them. Intensity `off` leaves the seats lit and still.
 */
import type { CSSProperties } from 'react';
import { ChevronLeft, DoorOpen, UserRound } from 'lucide-react';
import { Icon } from '../Icon';

const SEATS = [0, 1, 2, 3] as const;

export function CreatingRoom({ mode, onBack }: { mode: string; onBack: () => void }) {
  return (
    <div className="roomforge">
      <div className="roomforge__table" aria-hidden="true">
        <span className="roomforge__rim" />
        <span className="roomforge__felt">
          <Icon icon={DoorOpen} size={28} />
        </span>
        {SEATS.map((seat) => (
          <span key={seat} className={`roomforge__seat roomforge__seat--${seat}`} data-hue={seat} style={{ '--i': seat } as CSSProperties}>
            <Icon icon={UserRound} size={18} />
          </span>
        ))}
      </div>
      <div className="loading__caption roomforge__caption" role="status">{tr("Criando a sala…")}</div>
      <p className="roomforge__mode">{mode}</p>
      <button type="button" className="btn-ghost loading__leave" onClick={onBack}>
        <Icon icon={ChevronLeft} size={14} /> {tr("Voltar")}
      </button>
    </div>
  );
}
