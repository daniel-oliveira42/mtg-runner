/**
 * "Novidades" modal (V1.6 fase 2, ADR-046): shown once per new build, listing
 * what changed since the version this browser last acknowledged. Closing it
 * marks the newest entry as seen so it doesn't reappear.
 */
import { Component, type ReactNode } from 'react';
import { X } from 'lucide-react';
import { displayVersion, type ChangelogEntry } from '../game/changelog';
import { Icon } from './Icon';

export interface ChangelogProps {
  entries: ChangelogEntry[];
  onClose: () => void;
}

function list(value: unknown): string[] {
  return Array.isArray(value) ? value.filter((n): n is string => typeof n === 'string') : [];
}

export function Changelog({ entries, onClose }: ChangelogProps) {
  if (entries.length === 0) return null;
  return (
    <NewsGuard>
      <div className="history-overlay" onClick={onClose}>
        <div className="history-overlay__panel changelog" onClick={(e) => e.stopPropagation()}>
          <div className="history-overlay__head">
            <span>Novidades</span>
            <button type="button" onClick={onClose} title="fechar">
              <Icon icon={X} size={14} />
            </button>
          </div>
          <div className="changelog__body">
            {entries.map((entry) => {
              const highlights = list(entry.highlights);
              const fixes = list(entry.fixes);
              return (
                <div className="changelog__entry" key={entry.version}>
                  <div className="changelog__entry-head">
                    <strong>{displayVersion(entry.version)}</strong>
                    <time dateTime={entry.date}>{new Date(entry.date).toLocaleDateString('pt-BR')}</time>
                  </div>
                  {highlights.length > 0 && (
                    <div className="changelog__topic">
                      <h4>Novidades</h4>
                      <ul>
                        {highlights.map((note, i) => (
                          <li key={i}>{note}</li>
                        ))}
                      </ul>
                    </div>
                  )}
                  {fixes.length > 0 && (
                    <div className="changelog__topic">
                      <h4>Correções</h4>
                      <ul>
                        {fixes.map((note, i) => (
                          <li key={i}>{note}</li>
                        ))}
                      </ul>
                    </div>
                  )}
                  {entry.compareUrl && (
                    <a href={entry.compareUrl} target="_blank" rel="noreferrer">
                      ver diff
                    </a>
                  )}
                </div>
              );
            })}
          </div>
          <div className="changelog__actions">
            <button type="button" className="btn--primary" onClick={onClose}>
              entendi
            </button>
          </div>
        </div>
      </div>
    </NewsGuard>
  );
}

/** A stale changelog entry must never blank the landing. */
class NewsGuard extends Component<{ children: ReactNode }, { failed: boolean }> {
  state = { failed: false };
  static getDerivedStateFromError() {
    return { failed: true };
  }
  render() {
    return this.state.failed ? null : this.props.children;
  }
}
