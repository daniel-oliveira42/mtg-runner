import { tr } from '../i18n';
/**
 * A minimized decision (PromptPanel/PromptModal's "—"): a glowing pill in the
 * topbar's center that brings the panel back. The decision is still pending and the
 * board still takes the answer — usePrompt.tsx's interaction does not depend
 * on the panel being mounted, so a target clicked on the table counts.
 */
import { isFullDecision, type DecisionRequest, type PendingSummary } from '@mtg-runner/engine';
import { Maximize2, Minus } from 'lucide-react';
import { Icon } from './Icon';
import { KIND_LABEL } from './usePrompt';

function pillLabel(pending: DecisionRequest | PendingSummary): string {
  if (!isFullDecision(pending)) return KIND_LABEL[pending.kind];
  switch (pending.kind) {
    case 'targets':
      return `${pending.legal.length === 1 ? tr("Escolha o alvo") : tr("Escolha {0} alvos", [pending.legal.length])} · ${pending.context.name}`;
    case 'chooseModes':
    case 'chooseX':
    case 'payment':
      return `${KIND_LABEL[pending.kind]} · ${pending.context.name}`;
    case 'chooseObjects':
    case 'resolveUnscripted':
    case 'enterUntapped':
      return `${KIND_LABEL[pending.kind]} · ${'label' in pending ? pending.label : pending.name}`;
    default:
      return KIND_LABEL[pending.kind];
  }
}

export function PromptPill({ pending, hue, onRestore }: { pending: DecisionRequest | PendingSummary; hue: number; onRestore: () => void }) {
  return (
    <button type="button" className="prompt-pill" data-hue={hue} onClick={onRestore} title={tr("Mostrar a decisão de novo")}>
      <span className="prompt-pill__text">{pillLabel(pending)}</span>
      <Icon icon={Maximize2} size={13} />
    </button>
  );
}

/** The "—" in a decision panel's corner that tucks it into a PromptPill. */
export function MinimizeButton({ onMinimize }: { onMinimize: () => void }) {
  return (
    <button type="button" className="prompt-minimize" onClick={onMinimize} title={tr("Minimizar — a mesa continua aceitando a escolha")} aria-label={tr("Minimizar")}>
      <Icon icon={Minus} size={14} />
    </button>
  );
}
