/**
 * Help overlay opened from the topbar CircleHelp button: teaches table gestures
 * and lists keyboard shortcuts. Distinct from ManualPanel (⚡ kit manual).
 */
import { useEffect } from 'react';

const GESTURES: { title: string; body: string }[] = [
  {
    title: 'Botão direito numa carta',
    body: 'Abre o menu da carta — mover zona, virar, marcadores, atalhos da carta e o resto do kit por carta.',
  },
  {
    title: 'Seleção múltipla',
    body: 'Ctrl/Cmd+clique alterna cartas na seleção. Arraste no espaço vazio da mesa para selecionar com retângulo (Ctrl/Cmd+arraste adiciona). Clique no vazio limpa. Com 2+ cartas, botão direito abre ações em lote.',
  },
  {
    title: 'Combate',
    body: 'Arraste da criatura até o defensor (ataque) ou do bloqueador até o atacante (bloqueio). Confirme no dock “Sua vez”.',
  },
  {
    title: 'Alt + mouse',
    body: 'Segure Alt sobre uma carta para ampliar a arte e ler o texto de oracle.',
  },
  {
    title: 'Carta na lateral',
    body: 'A seta no topo da sidebar recolhe a prévia grande para caber cemitério, exílio e zona de comando. Alt continua ampliando.',
  },
  {
    title: 'Kit manual (⚡)',
    body: 'Ações da mesa que não são de uma carta só: biblioteca, fichas, vida, dado, monarca, emblemas.',
  },
  {
    title: 'Sempre passar no turno alheio (⏩)',
    body: 'Botão na barra de cima — passa sua prioridade automaticamente enquanto não é seu turno. Se der ruim, Ctrl/Cmd+Z volta a fita.',
  },
];

const KEYS: { key: string; body: string }[] = [
  { key: 'Espaço', body: 'Passar prioridade' },
  { key: 'Shift+Espaço / F6', body: 'Passar o turno (até a próxima fase principal, pilha inclusive)' },
  { key: 'Enter', body: 'Confirmar o botão principal do prompt (Confirmar / Feito / manter mão)' },
  { key: 'M', body: 'Mulligan (quando a decisão estiver aberta)' },
  { key: 'H', body: 'Segurar prioridade — responder às próprias mágicas e parar em toda janela' },
  { key: 'F', body: 'Pular animações enfileiradas' },
  { key: 'Ctrl/Cmd+Z', body: 'Voltar a fita — desfaz sua última decisão (ADR-045)' },
  { key: 'Z', body: 'Abrir / fechar o kit manual' },
  { key: '? / F1', body: 'Abrir / fechar esta ajuda' },
  { key: 'Escape', body: 'Fechar menus; se nada estiver aberto, limpa a seleção múltipla' },
  { key: 'Alt', body: 'Ampliar a carta sob o ponteiro' },
];

export function HelpPanel({ onClose }: { onClose: () => void }) {
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onClose]);

  return (
    <div className="history-overlay" onClick={onClose}>
      <div
        className="history-overlay__panel help-modal"
        role="dialog"
        aria-modal="true"
        aria-label="Ajuda"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="history-overlay__head">
          <span>Ajuda</span>
          <button type="button" onClick={onClose}>
            Fechar
          </button>
        </div>

        <div className="help-modal__body">
          <section className="help-section">
            <h2 className="help-section__title">Gestos</h2>
            <ul className="help-list">
              {GESTURES.map((g) => (
                <li key={g.title}>
                  <strong>{g.title}</strong>
                  <span>{g.body}</span>
                </li>
              ))}
            </ul>
          </section>

          <section className="help-section">
            <h2 className="help-section__title">Teclado</h2>
            <dl className="help-keys">
              {KEYS.map((k) => (
                <div className="help-keys__row" key={k.key}>
                  <dt>
                    <kbd>{k.key}</kbd>
                  </dt>
                  <dd>{k.body}</dd>
                </div>
              ))}
            </dl>
          </section>
        </div>
      </div>
    </div>
  );
}
