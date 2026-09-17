/**
 * Modal for playtest feedback: bugs, rules quirks, UI issues, or suggestions.
 * Free-text "o que aconteceu" is required; diagnostics (seed/log) are an annex.
 * Sending files a GitHub issue through the edge Worker (ADR-044).
 */
import { useEffect, useMemo, useRef, useState } from 'react';
import type { GameEvent, Seat } from '@mtg-runner/engine';
import {
  APP_VERSION,
  REPORT_KINDS,
  REPORT_KIND_LABEL,
  buildFeedback,
  copyMarkdown,
  postFeedback,
  type ReportKind,
  type SendResult,
} from '../game/bugReport';
import { X } from 'lucide-react';
import { Icon } from './Icon';

const REPORTER_KEY = 'mesao.reporter';

function rememberedReporter(): string {
  try {
    return localStorage.getItem(REPORTER_KEY) ?? '';
  } catch {
    return '';
  }
}

function rememberReporter(value: string): void {
  try {
    localStorage.setItem(REPORTER_KEY, value);
  } catch {
    /* private mode — the name just won't stick */
  }
}

export interface ReportBugProps {
  open: boolean;
  onClose: () => void;
  /** Prefill the free-text box (e.g. banner error). Editable. */
  initialWhat?: string;
  /** Prefill kind — e.g. sugestão from a lobby link. */
  initialKind?: ReportKind;
  mode: 'solo' | 'network' | null;
  seat: Seat | null;
  error: string | null;
  log: GameEvent[];
  nameOf?: (seat: Seat) => string;
}

export function ReportBug({
  open,
  onClose,
  initialWhat = '',
  initialKind = 'bug',
  mode,
  seat,
  error,
  log,
  nameOf,
}: ReportBugProps) {
  const [kind, setKind] = useState<ReportKind>(initialKind);
  const [what, setWhat] = useState(initialWhat);
  const [reporter, setReporter] = useState(rememberedReporter);
  const [diagOpen, setDiagOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const [status, setStatus] = useState<string | null>(null);
  const [filed, setFiled] = useState<Extract<SendResult, { ok: true }> | null>(null);
  // Snapshot at open — in-game log ticks must not rebuild the report while typing.
  const [frozenLog, setFrozenLog] = useState(log);
  const [frozenError, setFrozenError] = useState(error);
  const logRef = useRef(log);
  const errorRef = useRef(error);
  const nameOfRef = useRef(nameOf);
  logRef.current = log;
  errorRef.current = error;
  nameOfRef.current = nameOf;

  useEffect(() => {
    if (!open) return;
    setKind(initialKind);
    setWhat(initialWhat);
    setStatus(null);
    setFiled(null);
    setBusy(false);
    setDiagOpen(false);
    setFrozenLog(logRef.current);
    setFrozenError(errorRef.current);
    // First report of this browser: the seat's table name is the best guess.
    setReporter((r) => r || (seat !== null ? (nameOfRef.current?.(seat) ?? '') : ''));
  }, [open, initialWhat, initialKind, seat]);

  const built = useMemo(
    () =>
      buildFeedback({
        kind,
        what,
        reporter,
        context: {
          mode,
          seat,
          error: frozenError,
          log: frozenLog,
          nameOf: nameOfRef.current,
        },
      }),
    [kind, what, reporter, mode, seat, frozenError, frozenLog],
  );

  if (!open) return null;

  const canSend = what.trim().length > 0 && !busy && !filed;

  const onSend = async () => {
    if (!what.trim()) return;
    setBusy(true);
    setStatus(null);
    rememberReporter(reporter.trim());
    const result = await postFeedback(built.payload, built.markdown);
    setBusy(false);
    if (result.ok) {
      setFiled(result);
      setStatus(null);
    } else {
      setStatus(
        result.copied
          ? `não deu pra registrar (${result.error}) — relatório copiado, cole no Discord`
          : `não deu pra registrar (${result.error}) — use Copiar`,
      );
    }
  };

  const onCopy = async () => {
    const ok = await copyMarkdown(built.markdown);
    setStatus(ok ? 'copiado' : 'não deu pra copiar — selecione o texto do diagnóstico');
  };

  return (
    <div className="history-overlay" onClick={onClose}>
      <div className="history-overlay__panel report-bug" onClick={(e) => e.stopPropagation()}>
        <div className="history-overlay__head">
          <span>Enviar feedback</span>
          <button type="button" onClick={onClose} title="fechar">
            <Icon icon={X} size={14} />
          </button>
        </div>

        <div className="report-bug__body">
          {filed ? (
            <div className="report-bug__filed">
              <p>
                Registrado como <strong>#{filed.issueNumber}</strong> — obrigado!
              </p>
              <p className="report-bug__hint">
                Você é avisado no Discord quando isto for corrigido.
              </p>
              <div className="report-bug__actions">
                {filed.threadUrl && (
                  <a
                    className="btn--primary"
                    href={filed.threadUrl}
                    target="_blank"
                    rel="noreferrer"
                  >
                    abrir no Discord
                  </a>
                )}
                <button type="button" onClick={onClose}>
                  fechar
                </button>
              </div>
            </div>
          ) : (
            <>
              <label className="report-bug__field">
                <span>tipo</span>
                <select value={kind} onChange={(e) => setKind(e.target.value as ReportKind)}>
                  {REPORT_KINDS.map((k) => (
                    <option key={k} value={k}>
                      {REPORT_KIND_LABEL[k]}
                    </option>
                  ))}
                </select>
              </label>

              <label className="report-bug__field">
                <span>o que aconteceu / sua ideia</span>
                <textarea
                  value={what}
                  onChange={(e) => setWhat(e.target.value)}
                  rows={5}
                  placeholder={
                    kind === 'sugestão'
                      ? 'o que você gostaria que existisse ou mudasse…'
                      : 'descreva o que aconteceu (ex.: bloqueei com 2 e o dano não passou)…'
                  }
                  autoFocus
                />
              </label>

              <label className="report-bug__field">
                <span>quem é você</span>
                <input
                  value={reporter}
                  onChange={(e) => setReporter(e.target.value)}
                  placeholder="seu nome"
                />
                <small className="report-bug__hint">
                  fica salvo neste navegador; é como você é avisado quando for corrigido
                </small>
              </label>

              <details
                className="report-bug__diag"
                open={diagOpen}
                onToggle={(e) => setDiagOpen((e.target as HTMLDetailsElement).open)}
              >
                <summary>diagnóstico (vai junto)</summary>
                <pre className="report-bug__pre">
                  {[
                    `versão ${APP_VERSION}`,
                    built.seed !== null ? `seed ${built.seed}` : 'sem seed',
                    `modo ${mode ?? 'lobby'}`,
                    seat !== null ? `assento ${seat}` : null,
                    frozenError ? `erro: ${frozenError}` : null,
                    built.logText || null,
                  ]
                    .filter(Boolean)
                    .join('\n')}
                </pre>
              </details>

              {status && <p className="report-bug__status">{status}</p>}

              <div className="report-bug__actions">
                <button type="button" className="btn--primary" disabled={!canSend} onClick={onSend}>
                  {busy ? 'enviando…' : 'enviar'}
                </button>
                <button type="button" disabled={!what.trim() || busy} onClick={onCopy}>
                  copiar
                </button>
                <button type="button" onClick={onClose}>
                  cancelar
                </button>
              </div>
            </>
          )}
        </div>
      </div>
    </div>
  );
}
