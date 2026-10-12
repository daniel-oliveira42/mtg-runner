/**
 * A floating panel near the top of the board for decisions that read best
 * with your full attention (order triggers, discard, optional yes/no) — but
 * unlike a classic modal (e.g. the ⚡ kit's Dialog.tsx), the backdrop is
 * pointer-events:none: it never blocks hovering, Alt-zooming or
 * right-clicking your own hand or anything else on the board while you
 * decide (CardInspector/CardZoom keep working right through it). No
 * backdrop-click or Escape dismissal either way: the engine is genuinely
 * waiting on this choice, there's nowhere to send a "never mind." It can be
 * minimized into a PromptPill to look at the board, though. The DecisionCard
 * inside is the surface; this only places it.
 */
import type { ReactNode } from 'react';
import { MinimizeButton } from './PromptPill';

export function PromptModal({ prompt, onMinimize }: { prompt: ReactNode; onMinimize: () => void }) {
  if (!prompt) return null;
  return (
    <div className="prompt-modal">
      <div className="prompt-modal__panel">
        {prompt}
        <MinimizeButton onMinimize={onMinimize} />
      </div>
    </div>
  );
}
