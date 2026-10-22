import { tr } from '../i18n';
import { useEffect, useRef, useState, type PointerEvent as ReactPointerEvent } from 'react';
import { createPortal } from 'react-dom';
import { ArrowRight, Check, GripHorizontal, Hand, Layers, MousePointer2, RotateCw, Sparkles, X } from 'lucide-react';
import { hasDismissLayer } from './useDismiss';
import { useTutorialAnchor } from './useTutorialAnchor';
import type { Table } from '../game/useTable';
import { exerciseComplete, type CourseId, type Exercise } from '../game/onboarding';
import { getSettings, updateSettings } from '../game/settings';
import { useLanguage } from '../i18n';
import { Dialog } from './Dialog';

export function LanguagePicker() {
  const language = useLanguage();
  return <select className="language-select" aria-label="Idioma / Language" value={language}
    onChange={event => updateSettings({ language: event.target.value === 'en' ? 'en' : 'pt-BR' })}>
    <option value="pt-BR">Português</option><option value="en">English</option>
  </select>;
}

/**
 * With `onLearn`, the player first says whether they already play Magic: "Estou
 * aprendendo Magic" makes "Fazer tutorial" turn the learner mode on and start
 * the turn course instead of the controls one.
 */
export function OnboardingInvite({ inGame, course = 'mesa', onStart, onLearn, onClose }: { inGame: boolean; course?: CourseId; onStart: () => void; onLearn?: () => void; onClose: () => void }) {
  const [learner, setLearner] = useState(false);
  const choosing = !inGame && course === 'mesa' && !!onLearn;
  const turn = course === 'turno' || (choosing && learner);
  return <Dialog title={COURSES[turn ? 'turno' : 'mesa'].name} eyebrow={turn ? tr("Magic para quem está começando") : tr("Você já sabe Magic. Conheça os controles.")} onClose={onClose}>
    <LanguagePicker />
    {choosing && <div className="onboarding-choice" role="radiogroup" aria-label={tr("Sua experiência com Magic")}>
      {[false, true].map(value => <button key={String(value)} type="button" role="radio" aria-checked={learner === value}
        className={`onboarding-choice__option${learner === value ? ' is-on' : ''}`} onClick={() => setLearner(value)}>
        <b>{value ? tr("Estou aprendendo Magic") : tr("Já jogo Magic")}</b>
        <span>{value ? tr("Aprenda as regras jogando um turno: mana, mágicas, pilha e combate.") : tr("Aprenda só os controles desta mesa.")}</span>
      </button>)}
    </div>}
    {!turn && <Gesture exercise="move" />}
    <p>{inGame
      ? tr("O treino usa uma mesa local separada. Para preservar sua partida, volte ao lobby e abra o tutorial nas Configurações. Você pode continuar jogando agora.")
      : turn ? COURSES.turno.intro
      : tr("Aprenda os controles numa mesa de treino: mover e virar cartas, ajustar vida, usar o Kit manual e desfazer. Não precisa conhecer todos os atalhos para começar.")}</p>
    <p>{turn ? tr("Aqui, como numa mesa de verdade, quem aplica as regras são os jogadores. O app guarda as cartas e registra o que vocês decidem.") : tr("Na mesa manual, você resolve as regras e os efeitos, como numa mesa física. O app organiza as cartas e oferece ferramentas para executar suas decisões.")}</p>
    <div className="onboarding-actions">
      <button type="button" className="btn-ghost" onClick={onClose}>{inGame ? tr("Voltar à partida") : tr("Pular")}</button>
      {!inGame && <button type="button" className="btn-primary" onClick={choosing && learner ? onLearn : onStart}>{tr("Fazer tutorial")}</button>}
    </div>
  </Dialog>;
}

/** `short` is the bubble's one-line instruction; `report` keeps the history panel as this step's own panel. */
type TrainingStep = { title: string; body: string; short?: string; exercise: Exercise; target: string; report?: boolean };
/** `lesson`: the step's rule leads the bubble and its `short` follows as what to do at the table (turn course); otherwise the instruction leads and the rule waits under "Por quê?". */
type Course = { name: string; steps: readonly TrainingStep[]; lesson?: boolean; lead: string; intro: string; finishTitle: string; finishLead: string; finishBody: string };

const TABLE_COURSE: readonly TrainingStep[] = [
  { get title() { return tr("Como a mesa funciona"); }, get body() { return tr("Esta é uma mesa manual de treino. Você resolve as regras e os efeitos; o app registra suas ações. Mover uma carta não paga custos nem executa seu texto. Nada aqui altera uma partida real."); }, exercise: null, target: '.table' },
  { get title() { return tr("Conhecer uma carta"); }, get body() { return tr("Passe o mouse ou use o botão direito numa carta para inspecionar. Alt amplia a carta sob o ponteiro. O painel lateral mostra os detalhes; o botão direito oferece as ações da carta."); }, get short() { return tr("Passe o mouse na carta. Alt amplia; o botão direito abre suas ações."); }, exercise: 'inspect', target: '.seat--you .card' },
  { get title() { return tr("Mover cartas"); }, get body() { return tr("Arraste uma carta da sua mão até o campo. Você também pode usar o botão direito → Mover para → Campo. A carta muda de zona; os efeitos ficam com você."); }, get short() { return tr("Arraste esta carta da mão ao campo, ou use Mover para no menu."); }, exercise: 'move', target: '.seat--you .row--hand .card[data-card-creature]' },
  { get title() { return tr("Virar e desvirar"); }, get body() { return tr("Clique numa permanente sua para virar e clique de novo para desvirar; T sobre a carta faz o mesmo. Virar um terreno com um só tipo de terreno básico soma a mana desse tipo na sua barra de jogador. As outras fontes de mana você ajusta à mão."); }, get short() { return tr("Clique na carta para virar. Clique de novo para desvirar."); }, exercise: 'tap', target: '.seat--you .row--board .card' },
  { get title() { return tr("Resolver uma carta"); }, get body() { return tr("Mova uma carta sua do campo para o cemitério por arraste ou pelo botão direito. No modo manual, você decide quando uma carta deve mudar de zona."); }, get short() { return tr("Mova esta carta para o cemitério, por arraste ou pelo menu."); }, exercise: 'graveyard', target: '.seat--you .row--board .card' },
  { get title() { return tr("Ajustar vida"); }, get body() { return tr("Clique no seu total de vida e faça um ajuste. O Kit manual também oferece ajustes de vida. Na mesa manual, você registra o dano e o ganho de vida."); }, get short() { return tr("Abra seu total de vida e ajuste um ponto."); }, exercise: 'life', target: '.seat--you .playerbar__crest' },
  { get title() { return tr("Marcadores"); }, get body() { return tr("Use o botão direito numa carta sua no campo e adicione um marcador +1/+1. Depois, os botões −/+ sobre a carta permitem ajustar os marcadores existentes."); }, get short() { return tr("Abra o menu desta criatura e adicione um marcador +1/+1."); }, exercise: 'counter', target: '.seat--you .row--board .card[data-card-creature]' },
  { get title() { return tr("Criar um token"); }, get body() { return tr("Abra o Kit manual no botão ⚡ ou com Z, ou aperte N direto. Crie um token. O kit reúne ferramentas para vida, tokens, dados, emblemas e outras ações da mesa."); }, get short() { return tr("Abra o Kit manual e crie um token de Urso."); }, exercise: 'token', target: '[data-tutorial="manual-tools"]' },
  { get title() { return tr("Comprar cartas"); }, get body() { return tr("Use Comprar 1 na sua barra de jogador, aperte D ou compre pelo Kit manual. Avançar o marcador de fase não compra cartas."); }, get short() { return tr("Abra o Kit manual e use Comprar."); }, exercise: 'draw', target: '[data-tutorial="manual-tools"]' },
  { get title() { return tr("Consultar o grimório"); }, get body() { return tr("Abra o Kit manual e escolha Ver grimório inteiro ou Buscar no grimório. Essa consulta é privada. Termine ou feche a consulta antes de continuar."); }, get short() { return tr("Abra o Kit manual e consulte seu grimório."); }, exercise: 'library', target: '[data-tutorial="manual-tools"]' },
  { get title() { return tr("Embaralhar"); }, get body() { return tr("No Kit manual ou nos controles do grimório, escolha Embaralhar. Consultar ou mover cartas não embaralha o deck por conta própria."); }, get short() { return tr("Abra o Kit manual e embaralhe seu grimório."); }, exercise: 'shuffle', target: '[data-tutorial="manual-tools"]' },
  { get title() { return tr("Selecionar várias cartas"); }, get body() { return tr("Use Ctrl/Cmd+clique em duas cartas suas. Também pode arrastar no espaço vazio do campo para selecionar. O botão direito abre ações em lote; clicar no vazio limpa a seleção."); }, get short() { return tr("Use Ctrl/Cmd+clique em duas cartas suas para selecioná-las."); }, exercise: 'batch', target: '.seat--you .card' },
  { get title() { return tr("Combate à mão"); }, get body() { return tr("Shift+arraste (ou arraste com o botão direito) uma criatura sua até a barra do oponente para marcar um ataque, ou até um atacante para marcar um bloqueio. W sobre a carta faz o mesmo: depois clique no alvo. As setas são indicações: vocês resolvem a legalidade, o dano e os efeitos. Desenhar a mesma seta de novo a apaga."); }, get short() { return tr("Shift+arraste uma criatura até o oponente, ou use W sobre ela, para marcar um ataque. Vocês resolvem o dano."); }, exercise: null, target: '.seat--you .row--board .card[data-card-creature]' },
  { get title() { return tr("Passar o turno"); }, get body() { return tr("Passe o turno pelo botão na barra superior ou com F6. O próximo jogador começa o turno com U: desvira as permanentes dele e compra 1. Gatilhos e habilidades continuam sendo ações dos jogadores."); }, get short() { return tr("Use este botão ou F6 para passar o turno."); }, exercise: 'turn', target: '[data-tutorial="pass-turn"]' },
  { get title() { return tr("Corrigir e revisar"); }, get body() { return tr("Ctrl/Cmd+Z desfaz sua última decisão. O histórico permite revisar os acontecimentos. Numa mesa online, desfazer afeta a mesa inteira: combine a correção com os outros jogadores."); }, get short() { return tr("Revise o histórico. Ctrl/Cmd+Z desfaz a última ação disponível deste turno."); }, exercise: null, target: '.live-narrative', report: true },
  { get title() { return tr("Ajuda e configurações"); }, get body() { return tr("Abra a Ajuda com ? ou F1 para consultar os gestos e as teclas da mesa manual. Nas Configurações, você troca o idioma e as teclas da mesa e repete o tutorial."); }, get short() { return tr("Ajuda reúne gestos e atalhos. Nas Configurações, você troca o idioma e refaz o treino."); }, exercise: null, target: '[data-tutorial="help"], [data-tutorial="settings"]' },
];

/**
 * The turn course teaches Magic, not the app: each step's `body` is the rule
 * (shown first, as the lesson), its `short` how to do it at this table. Order
 * and wording follow Wizards' "How to Play" (magic.wizards.com/en/how-to-play)
 * and the Comprehensive Rules: 103.8, 117, 302.6, 305, 500–514 and 903 (Commander).
 */
const TURN_COURSE: readonly TrainingStep[] = [
  { get title() { return tr("O objetivo do jogo"); }, get body() { return tr("No Commander, cada jogador começa com 40 de vida e tem um comandante, em geral uma criatura lendária, que começa na zona de comando. Você perde se sua vida chegar a 0 ou se levar 21 de dano de combate do mesmo comandante. Os turnos seguem em sentido horário, e cada turno tem cinco fases: início, primeira fase principal, combate, segunda fase principal e final."); }, exercise: null, target: '.table' },
  { get title() { return tr("Início: desvirar e manutenção"); }, get body() { return tr("Seu turno começa desvirando tudo o que é seu: os terrenos e as criaturas que você usou voltam a ficar disponíveis. Nessa etapa ninguém joga mágicas. Depois vem a manutenção, quando resolvem as cartas que dizem “no início da sua manutenção”."); }, get short() { return tr("Avance para a manutenção: clique em Manutenção, na barra de fases lá em cima."); }, exercise: 'step:upkeep', target: '[data-tutorial="step-upkeep"]' },
  { get title() { return tr("Início: compra"); }, get body() { return tr("Na etapa de compra, você compra uma carta do seu grimório. Com três ou mais jogadores, até quem começa a partida compra no primeiro turno; só num duelo quem começa pula essa compra."); }, get short() { return tr("Marque Compra na barra de fases e compre sua carta: Comprar 1, na sua barra de jogador, ou a tecla D."); }, exercise: 'draw', target: '[data-tutorial="draw-one"]' },
  { get title() { return tr("Terrenos: sua fonte de mana"); }, get body() { return tr("Na sua fase principal, você pode baixar um terreno da mão, só um por turno. Terrenos geram mana, o recurso que paga as mágicas. Baixar um terreno não usa a pilha, então ninguém pode responder a isso."); }, get short() { return tr("Marque Principal 1 na barra de fases e arraste uma Forest (Floresta) da sua mão para o campo."); }, exercise: 'land', target: '.seat--you .row--hand .card[data-card-land]' },
  { get title() { return tr("Gerar mana"); }, get body() { return tr("Para gerar mana, você vira um terreno: cada Forest gera uma mana verde. Uma carta virada já foi usada e só volta no seu próximo desvirar. A mana que você não gastar se perde quando a etapa ou a fase termina."); }, get short() { return tr("Clique numa Forest sua no campo para virá-la. A mana gerada aparece na sua barra de jogador."); }, exercise: 'mana', target: '.seat--you .row--board .card[data-card-land]' },
  { get title() { return tr("Conjurar uma criatura"); }, get body() { return tr("O custo de uma mágica fica no canto de cima da carta. O Test Bear custa duas manas: o símbolo verde pede uma mana verde, e o número 1 pede mais uma de qualquer tipo. Criaturas e feitiços só são conjurados na sua fase principal, com a pilha vazia. Criatura que acabou de chegar não ataca neste turno: é o “enjoo de invocação”."); }, get short() { return tr("Vire a outra Forest para completar o custo e arraste um Test Bear da mão para o campo. Quem confere o custo são vocês, não o app."); }, exercise: 'cast', target: '.seat--you .row--hand .card[data-card-creature]' },
  { get title() { return tr("A pilha: responder antes de resolver"); }, get body() { return tr("Toda mágica, como o Test Bear que você conjurou, e toda habilidade passa pela pilha antes de fazer efeito. Enquanto está lá, qualquer jogador pode responder com uma mágica instantânea ou uma habilidade, que entra por cima e resolve primeiro. Quando todos passam sem fazer nada, o item do topo resolve."); }, get short() { return tr("Simule uma habilidade: abra a Pilha, use Pôr na pilha…, pergunte “alguém responde?” e tire o item, como se resolvesse."); }, exercise: 'stack', target: '[data-tutorial="stack"]' },
  { get title() { return tr("Combate: atacar"); }, get body() { return tr("Na fase de combate, você escolhe quais criaturas atacam e quem cada uma ataca: no Commander, qualquer oponente ou planeswalker. Atacar vira a criatura. O Test Bear que acabou de chegar está com enjoo de invocação; o que já estava no campo desde o início do turno pode atacar."); }, get short() { return tr("Marque Combate na barra de fases. Depois Shift+arraste o Test Bear que já estava no campo até Sam, ou passe o mouse nele e aperte W."); }, exercise: 'attack', target: '.seat--you .row--board .card[data-card-creature]' },
  { get title() { return tr("Combate: bloqueio e dano"); }, get body() { return tr("Quem é atacado pode bloquear com criaturas desviradas, cada uma bloqueando um atacante. Toda criatura causa dano igual ao seu poder, o primeiro número no canto da carta. Atacante bloqueado causa dano ao bloqueador, e criatura com dano igual ou maior que sua resistência morre. Atacante sem bloqueio causa dano ao jogador."); }, get short() { return tr("Sam não bloqueou, então o Test Bear causa 2 de dano. Abra o Kit manual (Z) e tire 2 de vida de Sam."); }, exercise: 'damage', target: '[data-tutorial="manual-tools"]' },
  { get title() { return tr("Segunda fase principal"); }, get body() { return tr("Depois do combate vem a segunda fase principal, igual à primeira: você pode conjurar o que guardou. Se já baixou um terreno neste turno, não pode baixar outro. Muitos jogadores guardam criaturas para depois do combate, para não revelar o plano antes da hora."); }, get short() { return tr("Marque Principal 2 na barra de fases."); }, exercise: 'step:main2', target: '[data-tutorial="step-main2"]' },
  { get title() { return tr("Fase final"); }, get body() { return tr("Na etapa final resolvem as cartas que dizem “no início da etapa final”. Depois vem a limpeza: quem está com mais de sete cartas na mão descarta até ficar com sete, o dano marcado nas criaturas é removido e os efeitos “até o fim do turno” acabam."); }, get short() { return tr("Marque Final na barra de fases."); }, exercise: 'step:end', target: '[data-tutorial="step-end"]' },
  { get title() { return tr("Passar a vez"); }, get body() { return tr("Com o turno encerrado, a vez passa para o jogador à sua esquerda, que começa o turno dele desvirando, resolvendo a manutenção e comprando."); }, get short() { return tr("Passe o turno com o botão na barra de cima ou com F6."); }, exercise: 'turn', target: '[data-tutorial="pass-turn"]' },
  { get title() { return tr("No turno dos outros"); }, get body() { return tr("Fora do seu turno você não baixa terrenos nem conjura criaturas ou feitiços, mas pode jogar mágicas instantâneas, cartas com lampejo e ativar habilidades. Quando atacarem você, é você quem decide como bloquear. Se quiser responder, fale antes que a fase mude."); }, get short() { return getSettings().rulesAssistant ? tr("Esta dica acompanha cada fase da partida. Clique nela quando quiser ler mais.") : tr("Passe o mouse numa fase para ler o que se faz nela. O assistente de regras, nas Configurações, mostra uma dica por fase."); },
    // the tip pill exists only with the assistant on; without it, the phase strip
    exercise: null, get target() { return getSettings().rulesAssistant ? '[data-tutorial="rules-hint"]' : '[data-tutorial="step-bar"]'; } },
];

const COURSES: Record<CourseId, Course> = {
  mesa: {
    steps: TABLE_COURSE,
    get name() { return tr("Tutorial da mesa"); },
    get lead() { return tr("Você resolve as regras. O app organiza a mesa."); },
    get intro() { return tr("Mover cartas não paga custos nem executa efeitos. Experimente os controles numa mesa local, sem afetar suas partidas."); },
    get finishTitle() { return tr("Sua mesa, suas decisões"); },
    get finishLead() { return tr("Você já conhece os controles. Use a mesa manual para jogar do seu jeito."); },
    get finishBody() { return tr("O treino será descartado. Você pode refazê-lo em Ajuda e aprendizado, nas Configurações."); },
  },
  turno: {
    steps: TURN_COURSE,
    lesson: true,
    get name() { return tr("Aprenda a jogar"); },
    get lead() { return tr("Reduza a vida dos oponentes a 0. Quem sobrar vence."); },
    get intro() { return tr("Numa mesa de treino, você joga um turno completo de Magic contra Sam: compra, baixa um terreno, gera mana, conjura uma criatura, ataca e passa a vez. Cada passo explica a regra antes de você agir."); },
    get finishTitle() { return tr("Você jogou um turno completo"); },
    get finishLead() { return tr("Desvirar, comprar, baixar terreno, conjurar, atacar e passar a vez: a partida é isso, turno após turno, com cartas diferentes."); },
    get finishBody() { return tr("Quando o texto de uma carta contradiz uma regra, vale o texto da carta. Leia cada carta com calma. As dicas de regras continuam na sua barra de jogador enquanto o assistente estiver ligado."); },
  },
};

export function TrainingGuide({ table, course: courseId = 'mesa', onExit, onReset }: { table: Table; course?: CourseId; onExit: () => void; onReset: () => void }) {
  const course = COURSES[courseId];
  const STEPS = course.steps;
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
  // dragged by its heading, the bubble stays put until the next step
  const pinned = useRef<{ left: number; top: number } | null>(null);
  useEffect(() => { pinned.current = null; }, [index]);
  const startDrag = (event: ReactPointerEvent<HTMLElement>) => {
    const target = event.target as Element;
    if (event.button !== 0 || target.closest('button') || !target.closest('.tutorial-heading, h2')) return;
    const bubbleEl = event.currentTarget;
    const box = bubbleEl.getBoundingClientRect();
    const dx = event.clientX - box.left, dy = event.clientY - box.top;
    event.preventDefault();
    bubbleEl.setPointerCapture(event.pointerId);
    const move = (e: PointerEvent) => { pinned.current = { left: e.clientX - dx, top: e.clientY - dy }; };
    const stop = () => {
      bubbleEl.removeEventListener('pointermove', move);
      bubbleEl.removeEventListener('pointerup', stop);
      bubbleEl.removeEventListener('pointercancel', stop);
    };
    bubbleEl.addEventListener('pointermove', move);
    bubbleEl.addEventListener('pointerup', stop);
    bubbleEl.addEventListener('pointercancel', stop);
  };
  const modal = index === 0 || finished;
  const scene = useTutorialAnchor({ active: ready && !collapsed && !modal, stepKey: index, target: step.target, report: !!step.report,
    exercise: step.exercise, completed, bubble, primary, destination, pinned });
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
  if (modal) return <Dialog title={finished ? course.finishTitle : step.title}
    eyebrow={`${course.name} · ${finished ? STEPS.length : 1}/${STEPS.length}`} onClose={() => setCollapsed(true)} className="tutorial-modal" width="narrow">
    {!course.lesson && <Gesture exercise={finished ? 'turn' : null} />}
    <p className="tutorial-modal__lead">{finished ? course.finishLead : course.lead}</p>
    <p>{finished ? course.finishBody : course.lesson ? step.body : course.intro}</p>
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
    : scene.panel && step.exercise ? panelInstruction(step.exercise) : step.short ?? '';
  return createPortal(<div className="tutorial-layer" hidden={scene.hidden}>
    <div ref={primary} className="tutorial-highlight" aria-hidden />
    <div ref={destination} className="tutorial-highlight tutorial-highlight--destination" aria-hidden><span>{step.exercise === 'graveyard' ? tr("Cemitério") : tr("Campo")}</span></div>
    <section ref={bubble} tabIndex={-1} className={`tutorial-bubble${scene.panel ? ' tutorial-bubble--panel' : course.lesson ? ' tutorial-bubble--lesson' : ''}`} aria-label={course.name} onPointerDown={startDrag}>
      <div className="tutorial-heading" title={tr("Arraste para mover")}><span><GripHorizontal size={13} aria-hidden className="tutorial-grip" />{index + 1}/{STEPS.length}</span>
        {!scene.panel && <button type="button" className="btn-ghost" onClick={onExit} aria-label={tr("Sair do treino")} title={tr("Sair do treino")}><X size={14} /></button>}
      </div>
      <h2>{step.title}</h2>
      {course.lesson && !scene.panel && <p className="tutorial-lesson">{step.body}</p>}
      <div id="tutorial-instruction" className={`tutorial-instruction${course.lesson ? ' tutorial-instruction--do' : ''}`} aria-live="polite">
        {course.lesson && <span className="tutorial-instruction__label">{tr("Na mesa")}</span>}<p>{instruction}</p>
      </div>
      {scene.panel && <span className="tutorial-gesture-inline" aria-hidden><MousePointer2 size={14} /><b>{scene.closing ? '×' : step.exercise === 'counter' ? '+1/+1' : step.exercise === 'life' ? '−/+' : '↗'}</b></span>}
      {!scene.panel && !course.lesson && <Gesture exercise={step.exercise} />}
      {!scene.panel && !course.lesson && <details open={why} onToggle={event => setWhy(event.currentTarget.open)}><summary>{tr("Por quê?")}</summary><p>{step.body}</p></details>}
      {completed && <div className="tutorial-success" role="status"><Check size={13} />{tr("Exercício concluído")}</div>}
      {!scene.panel && navigation}
    </section>
  </div>, document.body);
}

function panelInstruction(exercise: Exercise): string {
  switch (exercise) {
    case 'move': case 'land': case 'cast': return tr("Escolha Campo para mover a carta.");
    case 'graveyard': return tr("Escolha Cemitério para mover a carta.");
    case 'token': return tr("Clique em Nova ficha…, escolha Bear 2/2 e clique em Criar.");
    case 'counter': return tr("Use + para adicionar um marcador +1/+1.");
    case 'draw': return tr("Clique em Comprar para levar cartas à mão.");
    case 'library': return tr("Escolha Ver grimório inteiro. Só você vê esta consulta.");
    case 'shuffle': return tr("Clique em Embaralhar.");
    case 'tap': case 'mana': return tr("Use Virar ou Desvirar no menu.");
    case 'life': return tr("Use − ou + para ajustar sua vida.");
    case 'damage': return tr("Use − na linha do oponente para tirar a vida dele.");
    case 'stack': return tr("Ponha um item com Pôr na pilha… e Enter. Depois tire-o no ×, como se resolvesse.");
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
