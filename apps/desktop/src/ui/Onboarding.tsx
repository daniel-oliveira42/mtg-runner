import { tr } from '../i18n';
import { useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { ArrowRight, Check, Hand, Layers, MousePointer2, RotateCw, Sparkles, X } from 'lucide-react';
import { hasDismissLayer } from './useDismiss';
import { useTutorialAnchor } from './useTutorialAnchor';
import type { Table } from '../game/useTable';
import { exerciseComplete, type Exercise } from '../game/onboarding';
import { updateSettings } from '../game/settings';
import { useLanguage } from '../i18n';
import { Dialog } from './Dialog';

export function LanguagePicker() {
  const language = useLanguage();
  return <select className="language-select" aria-label="Idioma / Language" value={language}
    onChange={event => updateSettings({ language: event.target.value === 'en' ? 'en' : 'pt-BR' })}>
    <option value="pt-BR">Português</option><option value="en">English</option>
  </select>;
}

export function OnboardingInvite({ inGame, onStart, onClose }: { inGame: boolean; onStart: () => void; onClose: () => void }) {
  return <Dialog title={tr("Tutorial da mesa")} eyebrow={tr("Você já sabe Magic. Conheça os controles.")} onClose={onClose}>
    <LanguagePicker />
    <Gesture exercise="move" />
    <p>{inGame
      ? tr("O treino usa uma mesa local separada. Para preservar sua partida, volte ao lobby e abra o tutorial nas Configurações. Você pode continuar jogando agora.")
      : tr("Aprenda os controles numa mesa de treino: mover e virar cartas, ajustar vida, usar o Kit manual e desfazer. Não precisa conhecer todos os atalhos para começar.")}</p>
    <p>{tr("Na mesa manual, você resolve as regras e os efeitos, como numa mesa física. O app organiza as cartas e oferece ferramentas para executar suas decisões.")}</p>
    <div className="onboarding-actions">
      <button type="button" className="btn-ghost" onClick={onClose}>{inGame ? tr("Voltar à partida") : tr("Pular")}</button>
      {!inGame && <button type="button" className="btn-primary" onClick={onStart}>{tr("Fazer tutorial")}</button>}
    </div>
  </Dialog>;
}

type TrainingStep = { title: string; body: string; exercise: Exercise; target: string };
const STEPS: readonly TrainingStep[] = [
  { get title() { return tr("Como a mesa funciona"); }, get body() { return tr("Esta é uma mesa manual de treino. Você resolve as regras e os efeitos; o app registra suas ações. Mover uma carta não paga custos nem executa seu texto. Nada aqui altera uma partida real."); }, exercise: null, target: '.table' },
  { get title() { return tr("Conhecer uma carta"); }, get body() { return tr("Passe o mouse ou use o botão direito numa carta para inspecionar. Alt amplia a carta sob o ponteiro. O painel lateral mostra os detalhes; o botão direito oferece as ações da carta."); }, exercise: 'inspect', target: '.seat--you .card' },
  { get title() { return tr("Mover cartas"); }, get body() { return tr("Arraste uma carta da sua mão até o campo. Você também pode usar o botão direito → Mover para → Campo. A carta muda de zona; os efeitos ficam com você."); }, exercise: 'move', target: '.seat--you .row--hand .card[data-card-creature]' },
  { get title() { return tr("Virar e desvirar"); }, get body() { return tr("Clique numa permanente sua para virar e clique de novo para desvirar; T sobre a carta faz o mesmo. Virar um terreno com um só tipo de terreno básico soma a mana desse tipo na sua barra de jogador. As outras fontes de mana você ajusta à mão."); }, exercise: 'tap', target: '.seat--you .row--board .card' },
  { get title() { return tr("Resolver uma carta"); }, get body() { return tr("Mova uma carta sua do campo para o cemitério por arraste ou pelo botão direito. No modo manual, você decide quando uma carta deve mudar de zona."); }, exercise: 'graveyard', target: '.seat--you .row--board .card' },
  { get title() { return tr("Ajustar vida"); }, get body() { return tr("Clique no seu total de vida e faça um ajuste. O Kit manual também oferece ajustes de vida. Na mesa manual, você registra o dano e o ganho de vida."); }, exercise: 'life', target: '.seat--you .playerbar__crest' },
  { get title() { return tr("Marcadores"); }, get body() { return tr("Use o botão direito numa carta sua no campo e adicione um marcador +1/+1. Depois, os botões −/+ sobre a carta permitem ajustar os marcadores existentes."); }, exercise: 'counter', target: '.seat--you .row--board .card[data-card-creature]' },
  { get title() { return tr("Criar um token"); }, get body() { return tr("Abra o Kit manual no botão ⚡ ou com Z, ou aperte N direto. Crie um token. O kit reúne ferramentas para vida, tokens, dados, emblemas e outras ações da mesa."); }, exercise: 'token', target: '[data-tutorial="manual-tools"]' },
  { get title() { return tr("Comprar cartas"); }, get body() { return tr("Use Comprar 1 na sua barra de jogador, aperte D ou compre pelo Kit manual. Avançar o marcador de fase não compra cartas."); }, exercise: 'draw', target: '[data-tutorial="manual-tools"]' },
  { get title() { return tr("Consultar o grimório"); }, get body() { return tr("Abra o Kit manual e escolha Ver grimório inteiro ou Buscar no grimório. Essa consulta é privada. Termine ou feche a consulta antes de continuar."); }, exercise: 'library', target: '[data-tutorial="manual-tools"]' },
  { get title() { return tr("Embaralhar"); }, get body() { return tr("No Kit manual ou nos controles do grimório, escolha Embaralhar. Consultar ou mover cartas não embaralha o deck por conta própria."); }, exercise: 'shuffle', target: '[data-tutorial="manual-tools"]' },
  { get title() { return tr("Selecionar várias cartas"); }, get body() { return tr("Use Ctrl/Cmd+clique em duas cartas suas. Também pode arrastar no espaço vazio do campo para selecionar. O botão direito abre ações em lote; clicar no vazio limpa a seleção."); }, exercise: 'batch', target: '.seat--you .card' },
  { get title() { return tr("Combate à mão"); }, get body() { return tr("Shift+arraste (ou arraste com o botão direito) uma criatura sua até a barra do oponente para marcar um ataque, ou até um atacante para marcar um bloqueio. W sobre a carta faz o mesmo: depois clique no alvo. As setas são indicações: vocês resolvem a legalidade, o dano e os efeitos. Desenhar a mesma seta de novo a apaga."); }, exercise: null, target: '.seat--you .row--board .card[data-card-creature]' },
  { get title() { return tr("Passar o turno"); }, get body() { return tr("Passe o turno pelo botão na barra superior ou com F6. O próximo jogador começa o turno com U: desvira as permanentes dele e compra 1. Gatilhos e habilidades continuam sendo ações dos jogadores."); }, exercise: 'turn', target: '[data-tutorial="pass-turn"]' },
  { get title() { return tr("Corrigir e revisar"); }, get body() { return tr("Ctrl/Cmd+Z desfaz sua última decisão. O histórico permite revisar os acontecimentos. Numa mesa online, desfazer afeta a mesa inteira: combine a correção com os outros jogadores."); }, exercise: null, target: '.live-narrative' },
  { get title() { return tr("Ajuda e configurações"); }, get body() { return tr("Abra a Ajuda com ? ou F1 para consultar os gestos e as teclas da mesa manual. Nas Configurações, você troca o idioma e as teclas da mesa e repete o tutorial."); }, exercise: null, target: '[data-tutorial="help"], [data-tutorial="settings"]' },
];

export function TrainingGuide({ table, onExit, onReset }: { table: Table; onExit: () => void; onReset: () => void }) {
  const [index, setIndex] = useState(0);
  const [completed, setCompleted] = useState(false);
  const baseline = useRef(0);
  const wasReady = useRef(false);
  const ready = !!table.snapshot.view && table.snapshot.view.turn.number > 0;
  const step = STEPS[index]!;
  useLanguage();
  useEffect(() => {
    if (!ready) { wasReady.current = false; return; }
    if (!wasReady.current) { baseline.current = table.log.length; wasReady.current = true; }
  }, [ready, table.log]);
  useEffect(() => {
    baseline.current = table.log.length;
    setCompleted(false);
  }, [index]);
  useEffect(() => {
    if (!ready || !step.exercise) return;
    if (exerciseComplete(step.exercise, table.log.slice(baseline.current), table.snapshot.view)) setCompleted(true);
  }, [table.log, table.snapshot.view, ready, step]);
  useEffect(() => {
    const observe = (event: Event) => {
      const target = event.target instanceof Element ? event.target : null;
      if (ready && step.exercise === 'inspect' && target?.closest('.seat--you .card')) setCompleted(true);
    };
    const observer = new MutationObserver(() => {
      if (ready && step.exercise === 'batch' && document.querySelectorAll('.seat--you .card--batchpicked').length >= 2) setCompleted(true);
    });
    observer.observe(document.body, { subtree: true, attributes: true, attributeFilter: ['class'] });
    for (const name of ['mouseover', 'focusin', 'contextmenu']) document.addEventListener(name, observe);
    return () => { observer.disconnect(); for (const name of ['mouseover', 'focusin', 'contextmenu']) document.removeEventListener(name, observe); };
  }, [step, ready]);
  const [collapsed, setCollapsed] = useState(false);
  const [finished, setFinished] = useState(false);
  const [why, setWhy] = useState(false);
  const bubble = useRef<HTMLElement>(null);
  const primary = useRef<HTMLDivElement>(null);
  const destination = useRef<HTMLDivElement>(null);
  const modal = index === 0 || finished;
  const scene = useTutorialAnchor({ active: ready && !collapsed && !modal, stepKey: index, target: step.target,
    exercise: step.exercise, completed, bubble, primary, destination });
  useEffect(() => { setWhy(false); }, [index]);
  useEffect(() => { if (!collapsed && !modal) bubble.current?.focus({ preventScroll: true }); }, [collapsed]);
  useEffect(() => {
    const escape = (event: KeyboardEvent) => {
      if (event.key === 'Escape' && !event.defaultPrevented && !hasDismissLayer()) {
        event.preventDefault(); setCollapsed(true);
      }
    };
    window.addEventListener('keydown', escape);
    return () => window.removeEventListener('keydown', escape);
  }, []);
  const next = () => { if (index === STEPS.length - 1) setFinished(true); else setIndex(i => i + 1); };
  const back = () => { setFinished(false); setIndex(i => Math.max(0, i - 1)); onReset(); };
  const navigation = <div className="tutorial-nav">
    <button type="button" className="btn-ghost" disabled={index === 0} onClick={back}>{tr("Voltar")}</button>
    {step.exercise && !completed && <button type="button" className="btn-ghost tutorial-skip" onClick={next}>{tr("Pular exercício")}</button>}
    <button type="button" className="btn-primary" disabled={!ready || (!!step.exercise && !completed)} onClick={next}>{tr("Próximo")}</button>
  </div>;
  if (collapsed) return createPortal(<button type="button" autoFocus className="tutorial-resume" onClick={() => setCollapsed(false)}><Sparkles size={15} />{tr("Continuar tutorial")}</button>, document.body);
  if (modal) return <Dialog title={finished ? tr("Sua mesa, suas decisões") : step.title}
    eyebrow={`${tr("Tutorial da mesa")} · ${finished ? STEPS.length : 1}/${STEPS.length}`} onClose={() => setCollapsed(true)} className="tutorial-modal" width="narrow">
    <Gesture exercise={finished ? 'turn' : null} />
    <p className="tutorial-modal__lead">{finished ? tr("Você já conhece os controles. Use a mesa manual para jogar do seu jeito.") : tr("Você resolve as regras. O app organiza a mesa.")}</p>
    <p>{finished ? tr("O treino será descartado. Você pode refazê-lo em Ajuda e aprendizado, nas Configurações.") : tr("Mover cartas não paga custos nem executa efeitos. Experimente os controles numa mesa local, sem afetar suas partidas.")}</p>
    <div className="onboarding-actions">
      <button type="button" className="btn-ghost" onClick={finished ? () => setFinished(false) : onExit}>{finished ? tr("Voltar") : tr("Sair do treino")}</button>
      <button type="button" className="btn-primary" disabled={!ready} onClick={finished ? onExit : next}>{finished ? tr("Concluir tutorial") : tr("Próximo")}</button>
    </div>
  </Dialog>;
  const missingInstruction = scene.offscreen ? scene.panel ? tr("Role este painel para reencontrar o controle. Esc fecha o painel.") : tr("Role para reencontrar o alvo, ou use Voltar para restaurar a mesa.")
    : scene.panel ? tr("Feche este painel para voltar ao alvo do exercício.") : tr("O alvo não está visível. Volte uma etapa para preparar a mesa novamente.");
  const instruction = !ready ? tr("Preparando a mesa…") : scene.missing ? missingInstruction
    : scene.restoring ? tr("Reabra a consulta e feche-a para continuar.")
    : scene.closing ? tr("Feche este painel para continuar. Você também pode usar Esc.")
    : scene.menuMove ? tr("Abra Mover para e escolha o destino indicado.")
    : scene.panel && step.exercise ? panelInstruction(step.exercise) : shortInstruction(index);
  return createPortal(<div className="tutorial-layer" hidden={scene.hidden}>
    <div ref={primary} className="tutorial-highlight" aria-hidden />
    <div ref={destination} className="tutorial-highlight tutorial-highlight--destination" aria-hidden><span>{step.exercise === 'move' ? tr("Campo") : tr("Cemitério")}</span></div>
    <section ref={bubble} tabIndex={-1} className={`tutorial-bubble${scene.panel ? ' tutorial-bubble--panel' : ''}`} aria-label={tr("Tutorial da mesa")}>
      <div className="tutorial-heading"><span>{index + 1}/{STEPS.length}</span>
        {!scene.panel && <button type="button" className="btn-ghost" onClick={onExit} aria-label={tr("Sair do treino")} title={tr("Sair do treino")}><X size={14} /></button>}
      </div>
      <h2>{step.title}</h2>
      <div id="tutorial-instruction" className="tutorial-instruction" aria-live="polite"><p>{instruction}</p></div>
      {scene.panel && <span className="tutorial-gesture-inline" aria-hidden><MousePointer2 size={14} /><b>{scene.closing ? '×' : step.exercise === 'counter' ? '+1/+1' : step.exercise === 'life' ? '−/+' : '↗'}</b></span>}
      {!scene.panel && <Gesture exercise={step.exercise} />}
      {!scene.panel && <details open={why} onToggle={event => setWhy(event.currentTarget.open)}><summary>{tr("Por quê?")}</summary><p>{step.body}</p></details>}
      {completed && <div className="tutorial-success" role="status"><Check size={13} />{tr("Exercício concluído")}</div>}
      {!scene.panel && navigation}
    </section>
  </div>, document.body);
}

function shortInstruction(index: number): string {
  switch (index) {
    case 1: return tr("Passe o mouse na carta. Alt amplia; o botão direito abre suas ações.");
    case 2: return tr("Arraste esta carta da mão ao campo, ou use Mover para no menu.");
    case 3: return tr("Clique na carta para virar. Clique de novo para desvirar.");
    case 4: return tr("Mova esta carta para o cemitério, por arraste ou pelo menu.");
    case 5: return tr("Abra seu total de vida e ajuste um ponto.");
    case 6: return tr("Abra o menu desta criatura e adicione um marcador +1/+1.");
    case 7: return tr("Abra o Kit manual e crie um token de Urso.");
    case 8: return tr("Abra o Kit manual e use Comprar.");
    case 9: return tr("Abra o Kit manual e consulte seu grimório.");
    case 10: return tr("Abra o Kit manual e embaralhe seu grimório.");
    case 11: return tr("Use Ctrl/Cmd+clique em duas cartas suas para selecioná-las.");
    case 12: return tr("Shift+arraste uma criatura até o oponente, ou use W sobre ela, para marcar um ataque. Vocês resolvem o dano.");
    case 13: return tr("Use este botão ou F6 para passar o turno.");
    case 14: return tr("Revise o histórico. Ctrl/Cmd+Z desfaz a última ação disponível deste turno.");
    default: return tr("Ajuda reúne gestos e atalhos. Nas Configurações, você troca o idioma e refaz o treino.");
  }
}
function panelInstruction(exercise: Exercise): string {
  switch (exercise) {
    case 'move': return tr("Escolha Campo para mover a carta.");
    case 'graveyard': return tr("Escolha Cemitério para mover a carta.");
    case 'token': return tr("Clique em Nova ficha…, escolha Bear 2/2 e clique em Criar.");
    case 'counter': return tr("Use + para adicionar um marcador +1/+1.");
    case 'draw': return tr("Clique em Comprar para levar cartas à mão.");
    case 'library': return tr("Escolha Ver grimório inteiro. Só você vê esta consulta.");
    case 'shuffle': return tr("Clique em Embaralhar.");
    case 'tap': return tr("Use Virar ou Desvirar no menu.");
    case 'life': return tr("Use − ou + para ajustar sua vida.");
    default: return tr("Use a ação indicada neste menu.");
  }
}
function Gesture({ exercise }: { exercise: Exercise }) {
  const drag = exercise === 'move' || exercise === 'graveyard';
  return <div className={`tutorial-gesture${drag ? ' tutorial-gesture--drag' : ''}`} aria-hidden>
    {exercise === 'counter' ? <><span className="tutorial-mini-card" /><span className="tutorial-counter">+1/+1</span><MousePointer2 size={20} /></>
      : exercise === 'turn' ? <><RotateCw size={25} /><ArrowRight size={18} /><span className="tutorial-turn">F6</span></>
      : exercise === 'tap' ? <><span className="tutorial-mini-card tutorial-mini-card--tap" /><MousePointer2 size={20} /></>
      : drag ? <><span className="tutorial-mini-card" /><ArrowRight size={20} /><span className="tutorial-mini-zone"><Layers size={20} /></span><Hand className="tutorial-gesture__cursor" size={21} /></>
      : <><span className="tutorial-mini-card" /><MousePointer2 size={23} /><span className="tutorial-gesture__dots">···</span></>}
  </div>;
}
