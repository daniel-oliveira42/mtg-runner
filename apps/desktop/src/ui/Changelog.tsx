/**
 * "Novidades" modal (V1.6 fase 2, ADR-046): shown once per new build, listing
 * what changed since the version this browser last acknowledged. Closing it
 * marks the newest entry as seen so it doesn't reappear.
 */
import { X } from 'lucide-react';
import type { ChangelogEntry } from '../game/changelog';
import { Icon } from './Icon';

export interface ChangelogProps {
  entries: ChangelogEntry[];
  onClose: () => void;
}

export function Changelog({ entries, onClose }: ChangelogProps) {
  if (entries.length === 0) return null;
  return (
    <div className="history-overlay" onClick={onClose}>
      <div className="history-overlay__panel changelog" onClick={(e) => e.stopPropagation()}>
        <div className="history-overlay__head">
          <span>Novidades</span>
          <button type="button" onClick={onClose} title="fechar">
            <Icon icon={X} size={14} />
          </button>
        </div>
        <div className="changelog__body">
          {entries.map((entry) => (
            <div className="changelog__entry" key={entry.version}>
              <div className="changelog__entry-head">
                <strong>{entry.version}</strong>
                <time dateTime={entry.date}>{new Date(entry.date).toLocaleDateString('pt-BR')}</time>
              </div>
              <ul>
                {entry.notes.map((note, i) => (
                  <li key={i}>{note}</li>
                ))}
              </ul>
              {entry.compareUrl && (
                <a href={entry.compareUrl} target="_blank" rel="noreferrer">
                  ver diff
                </a>
              )}
            </div>
          ))}
        </div>
        <div className="changelog__actions">
          <button type="button" className="btn--primary" onClick={onClose}>
            entendi
          </button>
        </div>
      </div>
    </div>
  );
}
