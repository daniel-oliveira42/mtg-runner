import { useRef, useState, type KeyboardEvent } from 'react';

export function parseEditableNumber(draft: string, min?: number): number | null {
  const text = draft.trim();
  if (!/^-?\d+$/.test(text)) return null;
  const value = Number(text);
  return Number.isSafeInteger(value) && (min === undefined || value >= min) ? value : null;
}

/** Keeps an in-progress edit separate from the asynchronously animated game view. */
export function EditableNumber({ value, onCommit, label, min, disabled, className }: {
  value: number;
  onCommit: (value: number) => void;
  label: string;
  min?: number;
  disabled?: boolean;
  className?: string;
}) {
  // the draft lives only while focused; otherwise the field shows `value` as
  // rendered, never a copy one effect behind it
  const [draft, setDraft] = useState<string | null>(null);
  const cancelled = useRef(false);
  const commit = () => {
    const parsed = draft === null || cancelled.current ? null : parseEditableNumber(draft, min);
    cancelled.current = false;
    if (parsed !== null && parsed !== value) onCommit(parsed);
    setDraft(null);
  };
  const keyDown = (e: KeyboardEvent<HTMLInputElement>) => {
    e.stopPropagation();
    if (e.key === 'Enter') { e.preventDefault(); e.currentTarget.blur(); }
    if (e.key === 'Escape') { e.preventDefault(); cancelled.current = true; e.currentTarget.blur(); }
  };
  return <input className={className ?? 'editable-number'} type="text" inputMode="numeric" aria-label={label}
    value={draft ?? String(value)} disabled={disabled} onFocus={(e) => { setDraft(String(value)); e.currentTarget.select(); }}
    onChange={(e) => setDraft(e.target.value)} onKeyDown={keyDown} onBlur={commit} />;
}
