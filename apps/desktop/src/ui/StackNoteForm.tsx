import { useState } from 'react';
import { tr } from '../i18n';

/** Same cap as the engine's `manual.stackNote`. */
export const STACK_NOTE_MAX = 200;

/**
 * "Pôr na pilha…" (polimento 2.6d): free text for an item that is not a card —
 * an ability, a trigger, a copy of a spell. Shared by the card menu (the card
 * is the source) and the stack panel (no source). Enter puts it on the stack.
 */
export function StackNoteForm({ source, onSubmit, autoFocus = false }: {
  /** the card the note comes from, to name it under the field */
  source?: string;
  onSubmit: (text: string) => void;
  autoFocus?: boolean;
}) {
  const [text, setText] = useState('');
  const trimmed = text.trim();
  const submit = () => {
    if (!trimmed) return;
    onSubmit(trimmed);
    setText('');
  };
  return (
    <form className="stack-note-form" onKeyDown={(e) => e.stopPropagation()} onSubmit={(e) => { e.preventDefault(); submit(); }}>
      <span className="card-menu__label">{source ? tr("Pôr na pilha, de {0}", [source]) : tr("Pôr na pilha")}</span>
      <input
        aria-label={tr("texto do item da pilha")}
        placeholder={tr("Gatilho, habilidade, cópia…")}
        maxLength={STACK_NOTE_MAX}
        value={text}
        autoFocus={autoFocus}
        onChange={(e) => setText(e.target.value)}
      />
      <button type="submit" disabled={!trimmed}>{tr("Pôr")}</button>
      <em className="stack-note-form__hint">{tr("Não resolve nada: tire da pilha quando a mesa resolver.")}</em>
    </form>
  );
}
