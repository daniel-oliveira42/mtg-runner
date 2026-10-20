import { tr, type MessageKey } from '../i18n';
import { SKIP_AHEAD_OPTIONS as HOST_SKIP_AHEAD_OPTIONS, type Phase, type SkipAheadMode } from '@mtg-runner/host';

/** Rules and wire identifiers live in the host; presentation follows the client's language. */
export {
  DEFAULT_YIELD,
  PHASES,
  canArmPassTurn,
  parsePolicy,
  phaseOf,
  shouldAutoPass,
  wirePolicy,
  type Phase,
  type SkipAhead,
  type SkipAheadMode,
  type YieldPolicy,
  type YieldPolicyWire,
} from '@mtg-runner/host';

export const PHASE_LABEL: Record<Phase, string> = {
  get upkeep() { return tr('Manutenção'); },
  get draw() { return tr('Compra'); },
  get main1() { return tr('Principal 1'); },
  get combat() { return tr('Combate'); },
  get main2() { return tr('Principal 2'); },
  get end() { return tr('Final'); },
};

const SKIP_MESSAGES = {
  nextTurn: { label: 'Passar turno', title: 'Passar o restante do turno atual e parar no início do próximo turno' },
  endOfTurn: { label: 'Fim do turno atual', title: 'Parar na sua prioridade na etapa final do turno atual' },
  beforeMyTurn: { label: 'Antes do meu turno', title: 'Parar na etapa final do último jogador antes do seu próximo turno' },
  actionOrEnd: { label: 'Ação / etapa final', title: 'Parar em uma mágica, habilidade na pilha ou ataque adversário, ou na próxima etapa final' },
} as const satisfies Record<SkipAheadMode, { label: MessageKey; title: MessageKey }>;

export const SKIP_AHEAD_OPTIONS = HOST_SKIP_AHEAD_OPTIONS.map(({ mode, key }) => ({
  mode, key,
  get label() { return tr(SKIP_MESSAGES[mode].label); },
  get title() { return tr(SKIP_MESSAGES[mode].title); },
}));
