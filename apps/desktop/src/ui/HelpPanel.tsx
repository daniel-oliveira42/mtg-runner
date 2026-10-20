import { tr } from '../i18n';
/**
 * Help overlay opened from the topbar CircleHelp button (or ? / F1): teaches
 * table gestures and lists keyboard shortcuts, side by side when there is
 * room. Distinct from ManualPanel (⚡ kit manual).
 */
import { Dialog } from './Dialog';
import { tableKeyHelp } from './tableKeymap';
import { useKeyPrefs } from '../game/keyPrefs';

type Gesture = { title: string; body: string; mode?: 'table' | 'scripted' };

const GESTURES: Gesture[] = [
  {
    get title() { return tr("Botão direito numa carta"); },
    get body() { return tr("Abre o menu da carta — mover zona, virar, marcadores, atalhos da carta e o resto do kit por carta."); },
  },
  {
    get title() { return tr("Seleção múltipla"); },
    get body() { return tr("Ctrl/Cmd+clique alterna cartas na seleção. Arraste no espaço vazio da mesa para selecionar com retângulo (Ctrl/Cmd+arraste adiciona). Clique no vazio limpa. Com 2+ cartas, botão direito abre ações em lote."); },
  },
  {
    mode: 'table',
    get title() { return tr("Mover cartas"); },
    get body() { return tr("Arraste a carta até outra zona: campo, mão, cemitério, exílio, zona de comando ou grimório. Mover não paga custos nem executa o texto da carta."); },
  },
  {
    mode: 'table',
    get title() { return tr("Setas: ataque, bloqueio e apontar"); },
    get body() { return tr("Shift+arraste (ou arraste com o botão direito) de uma permanente até um jogador ou outra permanente. W faz o mesmo sobre a carta sob o mouse: clique no alvo, Esc cancela. Até um jogador ou planeswalker é ataque, até um atacante é bloqueio, até o resto é só apontar. Desenhar a mesma seta de novo a apaga. As setas são indicações: vocês resolvem o dano e os efeitos."); },
  },
  {
    mode: 'table',
    get title() { return tr("Mana de terreno básico"); },
    get body() { return tr("Virar um terreno com um só tipo de terreno básico soma 1 da mana desse tipo na sua barra de jogador. Gaste com − ali ou no kit. Outras fontes de mana você ajusta à mão."); },
  },
  {
    mode: 'scripted',
    get title() { return tr("Combate"); },
    get body() { return tr("Arraste da criatura até o defensor (ataque) ou do bloqueador até o atacante (bloqueio). Confirme no botão “Sua vez”, no canto de cima."); },
  },
  {
    mode: 'scripted',
    get title() { return tr("Encaixar equipamentos"); },
    get body() { return tr("Com ações manuais habilitadas, arraste um equipamento até uma criatura para anexar. Arraste a faixa do equipamento anexado até outra criatura para trocar, ou até um espaço vazio do campo para soltar. Esc cancela. É um ajuste manual; pague o custo de equipar separadamente. Com mais de três anexos, o campo mostra três e um +N; a lista completa fica no inspetor, e o botão direito num item dela solta ou troca o anexo."); },
  },
  {
    mode: 'table',
    get title() { return tr("Anexar"); },
    get body() { return tr("A sobre um equipamento ou aura e clique na permanente que o recebe; Esc cancela. Pague o custo de equipar à parte. Com mais de três anexos, o campo mostra três e um +N; a lista completa fica no inspetor."); },
  },
  {
    title: 'Alt + mouse',
    get body() { return tr("Segure Alt sobre uma carta para ampliar a arte e ler o texto de oracle."); },
  },
  {
    get title() { return tr("Carta na lateral"); },
    get body() { return tr("A seta no topo da lateral recolhe a prévia grande para caber cemitério, exílio e zona de comando. Alt continua ampliando. Em telas estreitas a lateral vira uma gaveta: abra e feche no botão de painel."); },
  },
  {
    get title() { return tr("Kit manual (⚡)"); },
    get body() { return tr("Ações da mesa que não são de uma carta só: biblioteca, fichas, vida, dado, monarca, emblemas."); },
  },
  {
    mode: 'scripted',
    get title() { return tr("Sempre passar no turno alheio (⏩)"); },
    get body() { return tr("Botão na barra de cima — passa sua prioridade automaticamente enquanto não é seu turno. A seta abre os avanços até a etapa final, antes do seu turno ou até uma ação adversária. F6, Shift+Espaço ou o botão ⏭ ao lado passam o restante do turno atual até o início do próximo turno. Esc cancela o avanço. Se der ruim, Ctrl/Cmd+Z volta a fita."); },
  },
  {
    title: 'Menu ⋯',
    get body() { return tr("Reiniciar, velocidade, enviar feedback e voltar ao lobby. Conceder pede um segundo clique para confirmar."); },
  },
];

/** The gestures the help lists: shared ones plus those of the table you are at. */
export function helpGestures(tableMode: boolean): Gesture[] {
  return GESTURES.filter(g => !g.mode || g.mode === (tableMode ? 'table' : 'scripted'));
}

const KEYS: { key: string; body: string }[] = [
  { get key() { return tr("Espaço"); }, get body() { return tr("Passar prioridade"); } },
  { get key() { return tr("Shift+Espaço / F6"); }, get body() { return tr("Passar o restante do turno atual até o início do próximo turno"); } },
  { key: 'E', get body() { return tr("Avançar até sua prioridade na etapa final do turno atual"); } },
  { key: 'B', get body() { return tr("Avançar até a etapa final do último jogador antes do seu próximo turno"); } },
  { key: 'R', get body() { return tr("Avançar até uma mágica, habilidade na pilha ou ataque adversário, ou a etapa final mais próxima. Gerar mana sozinho não interrompe"); } },
  { key: 'Enter', get body() { return tr("Confirmar o botão principal do prompt (Confirmar / Feito / manter mão)"); } },
  { key: 'M', get body() { return tr("Mulligan (quando a decisão estiver aberta)"); } },
  { key: 'H', get body() { return tr("Segurar prioridade — responder às próprias mágicas e parar em toda janela"); } },
  { key: 'F', get body() { return tr("Pular animações enfileiradas"); } },
  { key: 'Ctrl/Cmd+Z', get body() { return tr("Voltar a fita — desfaz sua última decisão (ADR-045)"); } },
  { key: 'Z', get body() { return tr("Abrir / fechar o kit manual"); } },
  { key: 'N', get body() { return tr("Nova ficha: sugestões do deck, recentes ou livre"); } },
  { key: 'C', get body() { return tr("Abrir / fechar o seu cemitério"); } },
  { key: 'X', get body() { return tr("Abrir / fechar o seu exílio. Com uma das duas abertas, a outra tecla troca de zona no mesmo jogador"); } },
  { key: '1 / 2 / 3 / 4', get body() { return tr("Foco: 1 é o seu campo; 2 a 4, os oponentes na ordem das faixas"); } },
  { key: '0', get body() { return tr("Volta à mesa inteira (Esc também)"); } },
  { key: '= / −', get body() { return tr("Cartas do seu campo maiores (=) ou menores (−)"); } },
  { key: '? / F1', get body() { return tr("Abrir / fechar esta ajuda"); } },
  { key: 'Escape', get body() { return tr("Cancela o avanço ativo e fecha o que abriu por último (menu, painel, janela). Sem avanço nem janela aberta, limpa a seleção múltipla"); } },
  { key: 'Alt', get body() { return tr("Ampliar a carta sob o ponteiro"); } },
  { get key() { return tr("Clique do meio"); }, get body() { return tr("Apontar uma carta, pilha ou jogador para a mesa toda"); } },
];

function KeyList({ keys }: { keys: { key: string; body: string }[] }) {
  return (
    <dl className="help-keys">
      {keys.map((k) => (
        <div className="help-keys__row" key={`${k.key}:${k.body}`}>
          <dt>
            {k.key.split(' / ').map((part, i) => (
              <span key={part}>
                {i > 0 && <i>{' '}{tr("ou")}{' '}</i>}
                <kbd>{part}</kbd>
              </span>
            ))}
          </dt>
          <dd>{k.body}</dd>
        </div>
      ))}
    </dl>
  );
}

export function HelpPanel({ onClose, onTutorial, tableMode = false }: { onClose: () => void; onTutorial?: () => void; tableMode?: boolean }) {
  // the hand-played table has its own map (tableKeymap.ts); the scripted game keeps this one
  const keyPrefs = useKeyPrefs();
  const tableKeys = tableMode ? tableKeyHelp(keyPrefs) : null;
  return (
    <Dialog title={tr("Ajuda")} eyebrow={tr("Gestos e atalhos")} width="wide" className="help-modal" onClose={onClose}>
      <div className="help-modal__body">
        <section className="help-section">
          <h3 className="help-section__title">{tr("Gestos")}</h3>
          <ul className="help-list">
            {helpGestures(tableMode).map((g) => (
              <li key={g.title}>
                <strong>{g.title}</strong>
                <span>{g.body}</span>
              </li>
            ))}
          </ul>
        </section>

        {tableKeys && (
          <section className="help-section">
            <h3 className="help-section__title">{tr("Sobre a carta")}</h3>
            <p className="help-section__lede">{tr("A tecla age na carta sob o mouse — ou na seleção inteira, se a carta faz parte dela.")}</p>
            <KeyList keys={tableKeys.card} />
          </section>
        )}

        <section className="help-section">
          <h3 className="help-section__title">{tr("Teclado")}</h3>
          <KeyList keys={tableKeys?.global ?? KEYS} />
        </section>

        {tableKeys && tableKeys.macros.length > 0 && (
          <section className="help-section">
            <h3 className="help-section__title">{tr("Suas macros")}</h3>
            <p className="help-section__lede">{tr("Também no kit (Z). Troque teclas e macros em Configurações.")}</p>
            <KeyList keys={tableKeys.macros} />
          </section>
        )}
      </div>
      {onTutorial && (
        <section className="help-section help-modal__tutorial" aria-labelledby="help-tutorial-title">
          <h3 id="help-tutorial-title" className="help-section__title">{tr("Ajuda e aprendizado")}</h3>
          <button type="button" className="btn-ghost" onClick={onTutorial}>{tr("Tutorial da mesa")}</button>
        </section>
      )}
    </Dialog>
  );
}
