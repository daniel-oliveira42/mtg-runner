import { useState, useSyncExternalStore } from 'react';
import { createPortal } from 'react-dom';
import { Award } from 'lucide-react';
import type { Emblem, EmblemSpec } from '@mtg-runner/engine';
import { artOf, artVersion, subscribeArt } from '../game/artRegistry';
import { tr } from '../i18n';
import { Dialog } from './Dialog';
import { Icon } from './Icon';

export function EmblemChip({ spec, on, onPick, onMake }: { spec: EmblemSpec; on?: boolean; onPick: () => void; onMake?: () => void }) {
  useSyncExternalStore(subscribeArt, artVersion);
  const art = spec.artId ? artOf(spec.artId) : undefined;
  return (
    <button type="button" className={`token-chip${on ? ' is-on' : ''}`} aria-pressed={on ?? false} title={spec.text} onClick={onPick} onDoubleClick={onMake}>
      {art ? <img className="token-chip__art" src={art} alt="" loading="lazy" draggable={false} /> : <Icon icon={Award} size={24} />}
      <span className="token-chip__text"><span className="token-chip__name">{spec.name}</span><span className="token-chip__detail">{tr("Emblema")}</span></span>
    </button>
  );
}

/** Public command-zone marker. Its detail panel is portalled outside clipped player bars. */
export function EmblemBadge({ emblem, onRemove }: { emblem: Emblem; onRemove?: (id: number) => void }) {
  const [open, setOpen] = useState(false);
  useSyncExternalStore(subscribeArt, artVersion);
  const art = emblem.artId ? artOf(emblem.artId) : undefined;
  return (
    <span className="emblem-badge" onClick={(e) => e.stopPropagation()}>
      <button type="button" className="emblem-badge__button" title={tr("emblema {0}{1}", [emblem.name, emblem.text ? `: ${emblem.text}` : ''])} aria-label={emblem.name} onClick={() => setOpen(true)}>
        {art ? <img src={art} alt="" draggable={false} /> : <Icon icon={Award} size={15} />}
        <span>{emblem.name}</span>
      </button>
      {open && createPortal(
        <Dialog title={emblem.name} eyebrow={tr("Emblema")} className="emblem-detail" onClose={() => setOpen(false)}>
          {art && <img className="emblem-detail__art" src={art} alt={emblem.name} />}
          <p className="emblem-detail__text">{emblem.text}</p>
          {onRemove && <button type="button" onClick={() => { onRemove(emblem.id); setOpen(false); }}>{tr("remover emblema")}</button>}
        </Dialog>, document.body,
      )}
    </span>
  );
}
