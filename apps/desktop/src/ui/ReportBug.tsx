/**
 * Modal for playtest feedback: bugs, rules quirks, UI issues, or suggestions.
 * Free-text "o que aconteceu" is required; diagnostics (seed/log) are an annex.
 */
import { useEffect, useMemo, useRef, useState } from 'react';
import type { GameEvent, Seat } from '@mtg-runner/engine';
import {
  APP_VERSION,
  REPORT_KINDS,
  REPORT_KIND_LABEL,
  buildBugReport,
  copyMarkdown,
  envWebhookUrl,
  postWebhook,
  type ReportKind,
} from '../game/bugReport';
import { X } from 'lucide-react';
import { Icon } from './Icon';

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
  const [name, setName] = useState('');
  const [diagOpen, setDiagOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const [status, setStatus] = useState<string | null>(null);
  // Snapshot at open — in-game log ticks must not rebuild the report while typing.
  const [frozenLog, setFrozenLog] = useState(log);
  const [frozenError, setFrozenError] = useState(error);
  const logRef = useRef(log);
  const errorRef = useRef(error);
  const nameOfRef = useRef(nameOf);
  logRef.current = log;
  errorRef.current = error;
  nameOfRef.current = nameOf;

  const webhookUrl = envWebhookUrl();

  useEffect(() => {
    if (!open) return;
    setKind(initialKind);
    setWhat(initialWhat);
    setStatus(null);
    setBusy(false);
    setDiagOpen(false);
    setFrozenLog(logRef.current);
    setFrozenError(errorRef.current);
  }, [open, initialWhat, initialKind]);

  const built = useMemo(
    () =>
      buildBugReport({
        kind,
        what,
        name,
        context: {
          mode,
          seat,
          error: frozenError,
          log: frozenLog,
          nameOf: nameOfRef.current,
        },
      }),
    [kind, what, name, mode, seat, frozenError, frozenLog],
  );

  if (!open) return null;

  const canSend = what.trim().length > 0 && !busy;

  const onSend = async () => {
    if (!what.trim()) return;
    const url = webhookUrl;
    if (!url) {
      const ok = await copyMarkdown(built.markdown);
      setStatus(
        ok
          ? 'webhook não configurado — relatório copiado; cole no Discord'
          : 'webhook não configurado — use Copiar e cole no Discord',
      );
      return;
    }
    setBusy(true);
    setStatus(null);
    const result = await postWebhook(url, built.body, built.markdown);
    setBusy(false);
    if (result.ok) {
      setStatus('enviado — obrigado!');
      setTimeout(onClose, 800);
    } else {
      setStatus(
        result.copied
          ? `falhou o envio (${result.error}) — relatório copiado; cole no Discord`
          : `falhou o envio (${result.error}) — use Copiar`,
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
            <span>seu nome (opcional)</span>
            <input value={name} onChange={(e) => setName(e.target.value)} placeholder="opcional" />
          </label>

          <details className="report-bug__diag" open={diagOpen} onToggle={(e) => setDiagOpen((e.target as HTMLDetailsElement).open)}>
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
        </div>
      </div>
    </div>
  );
}
