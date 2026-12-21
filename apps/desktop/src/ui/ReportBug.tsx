import { tr, useLanguage } from '../i18n';
import { feedbackPrivacyNotice, feedbackTriageReceipt } from '../i18n/feedback';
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
import { Dialog } from './Dialog';
import { displayVersion } from '../game/changelog';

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
  seed?: number | null;
  diagnosticLines?: readonly string[];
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
  seed,
  diagnosticLines,
  nameOf,
}: ReportBugProps) {
  const language = useLanguage();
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
  const [frozenDiagnostic, setFrozenDiagnostic] = useState({ seed, diagnosticLines });
  const diagnosticRef = useRef({ seed, diagnosticLines });
  diagnosticRef.current = { seed, diagnosticLines };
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
    setFrozenDiagnostic(diagnosticRef.current);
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
          ...frozenDiagnostic,
          nameOf: nameOfRef.current,
        },
      }),
    [kind, what, reporter, mode, seat, frozenError, frozenLog, frozenDiagnostic, language],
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
          ? tr("Não deu para registrar ({0}) — relatório copiado, cole no Discord", [result.error])
          : tr("Não deu para registrar ({0}) — use Copiar", [result.error]),
      );
    }
  };

  const onCopy = async () => {
    const ok = await copyMarkdown(built.markdown);
    setStatus(ok ? tr("Copiado") : tr("Não deu para copiar — selecione o texto do diagnóstico"));
  };

  return (
    <Dialog eyebrow="Feedback" title={tr("Enviar feedback")} className="report-bug" onClose={onClose}>
        <div className="report-bug__body">
          {filed ? (
            <div className="report-bug__filed">
              {'triageId' in filed ? (
                <p>{feedbackTriageReceipt[language]} <strong>#{filed.triageId}</strong></p>
              ) : (
                <>
                  <p>{tr("Registrado como")}{' '}<strong>#{filed.issueNumber}</strong>{' '}{tr("— obrigado!")}</p>
                  {filed.threadUrl && <p className="report-bug__hint">{tr("Você é avisado no Discord quando isto for corrigido.")}</p>}
                </>
              )}
              <div className="report-bug__actions">
                {'threadUrl' in filed && filed.threadUrl && (
                  <a
                    className="btn-gold"
                    href={filed.threadUrl}
                    target="_blank"
                    rel="noreferrer"
                  >{tr("Abrir no Discord")}</a>
                )}
                <button type="button" className="btn-ghost" onClick={onClose}>{tr("Fechar")}</button>
              </div>
            </div>
          ) : (
            <>
              <label className="report-bug__field">
                <span>{tr("Tipo")}</span>
                <select value={kind} onChange={(e) => setKind(e.target.value as ReportKind)}>
                  {REPORT_KINDS.map((k) => (
                    <option key={k} value={k}>
                      {REPORT_KIND_LABEL[k].replace(/^./u, (c) => c.toUpperCase())}
                    </option>
                  ))}
                </select>
              </label>

              <label className="report-bug__field">
                <span>{tr("O que aconteceu ou sua ideia")}</span>
                <textarea
                  value={what}
                  onChange={(e) => setWhat(e.target.value)}
                  rows={5}
                  placeholder={
                    kind === 'sugestão'
                      ? tr("O que você gostaria que existisse ou mudasse…")
                      : tr("Descreva o que aconteceu (ex.: bloqueei com 2 e o dano não passou)…")
                  }
                  autoFocus
                />
              </label>

              <label className="report-bug__field">
                <span>{tr("Seu nome")}</span>
                <input
                  value={reporter}
                  onChange={(e) => setReporter(e.target.value)}
                  placeholder={tr("Seu nome")}
                />
                <small className="report-bug__hint">{feedbackPrivacyNotice[language]}</small>
              </label>

              <details
                className="report-bug__diag"
                open={diagOpen}
                onToggle={(e) => setDiagOpen((e.target as HTMLDetailsElement).open)}
              >
                <summary>{tr("Diagnóstico anexado")}</summary>
                <pre className="report-bug__pre">
                  {[
                    tr("versão {0}", [displayVersion(APP_VERSION)]),
                    built.seed !== null ? `seed ${built.seed}` : tr("sem seed"),
                    tr("modo {0}", [mode ?? 'lobby']),
                    seat !== null ? tr("assento {0}", [seat]) : null,
                    frozenError ? tr("erro: {0}", [frozenError]) : null,
                    built.logText || null,
                  ]
                    .filter(Boolean)
                    .join('\n')}
                </pre>
              </details>

              {status && <p className="report-bug__status" role="status">{status}</p>}

              <div className="report-bug__actions">
                <button type="button" className="btn-gold" disabled={!canSend} onClick={onSend}>
                  {busy ? tr("Enviando…") : tr("Enviar")}
                </button>
                <button type="button" className="btn-ghost" disabled={!what.trim() || busy} onClick={onCopy}>{tr("Copiar")}</button>
                <button type="button" className="btn-ghost" onClick={onClose}>{tr("Cancelar")}</button>
              </div>
            </>
          )}
        </div>
    </Dialog>
  );
}
