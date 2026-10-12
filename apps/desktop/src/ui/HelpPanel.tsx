/**
 * Help overlay opened from the topbar CircleHelp button (or ? / F1): teaches
 * table gestures and lists keyboard shortcuts, side by side when there is
 * room. Distinct from ManualPanel (⚡ kit manual).
 */
import { Dialog } from './Dialog';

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
    body: 'Arraste da criatura até o defensor (ataque) ou do bloqueador até o atacante (bloqueio). Confirme no botão “Sua vez”, no canto de cima.',
  },
  {
    title: 'Encaixar equipamentos',
    body: 'Com ações manuais habilitadas, arraste um equipamento até uma criatura para anexar. Arraste a faixa do equipamento anexado até outra criatura para trocar, ou até um espaço vazio do campo para soltar. Esc cancela. É um ajuste manual; pague o custo de equipar separadamente. Com mais de três anexos, o campo mostra três e um +N; a lista completa fica no inspetor, e o botão direito num item dela solta ou troca o anexo.',
  },
  {
    title: 'Alt + mouse',
    body: 'Segure Alt sobre uma carta para ampliar a arte e ler o texto de oracle.',
  },
  {
    title: 'Carta na lateral',
    body: 'A seta no topo da lateral recolhe a prévia grande para caber cemitério, exílio e zona de comando. Alt continua ampliando. Em telas estreitas a lateral vira uma gaveta: abra e feche no botão de painel.',
  },
  {
    title: 'Kit manual (⚡)',
    body: 'Ações da mesa que não são de uma carta só: biblioteca, fichas, vida, dado, monarca, emblemas.',
  },
  {
    title: 'Sempre passar no turno alheio (⏩)',
    body: 'Botão na barra de cima — passa sua prioridade automaticamente enquanto não é seu turno. A seta abre os avanços até a etapa final, antes do seu turno ou até uma ação adversária. F6, Shift+Espaço ou o botão ⏭ ao lado passam o restante do turno atual até o início do próximo turno. Esc cancela o avanço. Se der ruim, Ctrl/Cmd+Z volta a fita.',
  },
  {
    title: 'Menu ⋯',
    body: 'Reiniciar, velocidade, enviar feedback e voltar ao lobby. Conceder pede um segundo clique para confirmar.',
  },
];

const KEYS: { key: string; body: string }[] = [
  { key: 'Espaço', body: 'Passar prioridade' },
  { key: 'Shift+Espaço / F6', body: 'Passar o restante do turno atual até o início do próximo turno' },
  { key: 'E', body: 'Avançar até sua prioridade na etapa final do turno atual' },
  { key: 'B', body: 'Avançar até a etapa final do último jogador antes do seu próximo turno' },
  { key: 'R', body: 'Avançar até uma mágica, habilidade na pilha ou ataque adversário, ou a etapa final mais próxima. Gerar mana sozinho não interrompe' },
  { key: 'Enter', body: 'Confirmar o botão principal do prompt (Confirmar / Feito / manter mão)' },
  { key: 'M', body: 'Mulligan (quando a decisão estiver aberta)' },
  { key: 'H', body: 'Segurar prioridade — responder às próprias mágicas e parar em toda janela' },
  { key: 'F', body: 'Pular animações enfileiradas' },
  { key: 'Ctrl/Cmd+Z', body: 'Voltar a fita — desfaz sua última decisão (ADR-045)' },
  { key: 'Z', body: 'Abrir / fechar o kit manual' },
  { key: 'C', body: 'Abrir / fechar o seu cemitério' },
  { key: 'X', body: 'Abrir / fechar o seu exílio. Com uma das duas abertas, a outra tecla troca de zona no mesmo jogador' },
  { key: '? / F1', body: 'Abrir / fechar esta ajuda' },
  { key: 'Escape', body: 'Cancela o avanço ativo e fecha o que abriu por último (menu, painel, janela). Sem avanço nem janela aberta, limpa a seleção múltipla' },
  { key: 'Alt', body: 'Ampliar a carta sob o ponteiro' },
  { key: 'Clique do meio', body: 'Apontar uma carta, pilha ou jogador para a mesa toda' },
];

export function HelpPanel({ onClose }: { onClose: () => void }) {
  return (
    <Dialog title="Ajuda" eyebrow="Gestos e atalhos" width="wide" className="help-modal" onClose={onClose}>
      <div className="help-modal__body">
        <section className="help-section">
          <h3 className="help-section__title">Gestos</h3>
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
          <h3 className="help-section__title">Teclado</h3>
          <dl className="help-keys">
            {KEYS.map((k) => (
              <div className="help-keys__row" key={k.key}>
                <dt>
                  {k.key.split(' / ').map((part, i) => (
                    <span key={part}>
                      {i > 0 && <i> ou </i>}
                      <kbd>{part}</kbd>
                    </span>
                  ))}
                </dt>
                <dd>{k.body}</dd>
              </div>
            ))}
          </dl>
        </section>
      </div>
    </Dialog>
  );
}
