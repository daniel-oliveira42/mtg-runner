import { tr } from '../i18n';
/**
 * A key box that listens for the next key press (the settings and the macro
 * editor). While listening it is a focused read-only input, so the table's
 * keyboard leaves the press alone (useShortcuts.ts skips typing targets), and
 * it is the newest dismiss layer, so Escape cancels the capture instead of
 * closing the dialog around it.
 */
import { useEffect, useRef, useState } from 'react';
import { chordOf, formatChord, type Chord } from './tableKeymap';
import { useDismiss } from './useDismiss';

export function KeyCapture({ chord, label, onChord }: {
  chord: Chord | null | undefined;
  /** what the key is for, for screen readers */
  label: string;
  onChord: (chord: Chord) => void;
}) {
  const [listening, setListening] = useState(false);
  const input = useRef<HTMLInputElement>(null);
  useDismiss(listening ? () => setListening(false) : null);
  useEffect(() => {
    if (listening) input.current?.focus();
  }, [listening]);

  if (!listening) {
    return (
      <button type="button" className="key-capture" aria-label={tr("Trocar a tecla de {0}", [label])} onClick={() => setListening(true)}>
        {chord ? <kbd>{formatChord(chord)}</kbd> : <span className="key-capture__none">{tr("sem tecla")}</span>}
      </button>
    );
  }
  return (
    <input
      ref={input}
      readOnly
      className="key-capture key-capture--listening"
      aria-label={tr("Aperte a nova tecla de {0}; Esc cancela", [label])}
      placeholder={tr("Aperte uma tecla…")}
      onBlur={() => setListening(false)}
      onKeyDown={(e) => {
        if (e.key === 'Escape') return; // the dismiss layer has it
        if (e.key === 'Tab') {
          setListening(false);
          return;
        }
        e.preventDefault();
        e.stopPropagation();
        if (e.repeat) return;
        const next = chordOf(e.nativeEvent);
        if (!next) return; // a modifier on its own: wait for the key
        setListening(false);
        onChord(next);
      }}
    />
  );
}
