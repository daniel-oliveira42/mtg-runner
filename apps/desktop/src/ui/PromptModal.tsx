/**
 * A floating panel near the top of the board for decisions that read best
 * with your full attention (mulligan, bottom N, order triggers, discard,
 * optional yes/no, library search, arrange top) — but unlike a classic modal
 * (e.g. the ⚡ Atalhos kit's `.history-overlay`), the backdrop is
 * pointer-events:none: it never blocks hovering, Alt-zooming or
 * right-clicking your own hand or anything else on the board while you
 * decide (CardInspector/CardZoom keep working right through it). No
 * backdrop-click or Escape dismissal either way: the engine is genuinely
 * waiting on this choice, there's nowhere to send a "never mind."
 */
import type { ReactNode } from 'react';

export function PromptModal({ prompt }: { prompt: ReactNode }) {
  if (!prompt) return null;
  return (
    <div className="prompt-modal">
      <div className="prompt-modal__panel">{prompt}</div>
    </div>
  );
}
