import { tr } from '../i18n';
/**
 * Settings → "Teclas da mesa": every key of the hand-played table that can
 * move, your macros' keys, and export / import of both (game/keyPrefs.ts).
 * A key someone else holds asks before it moves; a key the table keeps is
 * refused with the reason.
 */
import { useRef, useState } from 'react';
import { Download, RotateCcw, Trash2, Upload } from 'lucide-react';
import {
  bindKey,
  cleanKeyPrefs,
  deleteMacro,
  exportKeyPrefs,
  importKeyPrefs,
  resetKey,
  setKeyPrefs,
  useKeyPrefs,
  type KeyPrefs,
} from '../game/keyPrefs';
import { KeyCapture } from './KeyCapture';
import {
  CARD_COMMANDS,
  chordId,
  commandName,
  DEFAULT_CHORDS,
  findConflict,
  formatChord,
  GLOBAL_COMMANDS,
  keymapOf,
  type BindTarget,
  type Chord,
  type CommandId,
  type Conflict,
} from './tableKeymap';

/** What to say when `chord` is taken: the reason a fixed key stays, or who holds it now. */
export function conflictText(prefs: KeyPrefs, chord: Chord, conflict: Conflict): string {
  if ('reserved' in conflict) return conflict.reserved;
  if ('command' in conflict) return tr("{0} já é {1}.", [formatChord(chord), commandName(conflict.command)]);
  const macro = prefs.macros.find((m) => m.id === conflict.macro);
  return tr("{0} já é a macro {1}.", [formatChord(chord), macro?.label ?? '']);
}

/**
 * Binding a key the way the settings and the macro editor do it: free keys
 * go at once; a taken one waits for "Trocar"; a fixed one is refused.
 */
export function useKeyBinder(prefs: KeyPrefs) {
  const [notice, setNotice] = useState<{ text: string; confirm?: () => void } | null>(null);
  const propose = (target: BindTarget, chord: Chord, apply: (chord: Chord) => void) => {
    const conflict = findConflict(prefs, target, chord);
    if (!conflict) {
      setNotice(null);
      apply(chord);
    } else if ('reserved' in conflict) {
      setNotice({ text: conflict.reserved });
    } else {
      setNotice({
        text: conflictText(prefs, chord, conflict),
        confirm: () => {
          setNotice(null);
          apply(chord);
        },
      });
    }
  };
  const view = notice && (
    <div className="keys-notice" role="status">
      <span>{notice.text}</span>
      {notice.confirm && <button type="button" className="btn-ghost btn--sm" onClick={notice.confirm}>{tr("Trocar")}</button>}
      <button type="button" className="btn-ghost btn--sm" onClick={() => setNotice(null)}>{notice.confirm ? tr("Cancelar") : tr("OK")}</button>
    </div>
  );
  return { propose, notice: view };
}

function KeyRow({ name, chord, changed, onChord, onReset, onDelete }: {
  name: string;
  chord: Chord | null | undefined;
  changed: boolean;
  onChord: (chord: Chord) => void;
  onReset?: () => void;
  onDelete?: () => void;
}) {
  return (
    <li className="keys-row">
      <span className="keys-row__name">{name}</span>
      <KeyCapture chord={chord} label={name} onChord={onChord} />
      {onReset && changed && (
        <button type="button" className="btn-icon keys-row__tool" title={tr("Voltar à tecla padrão")} aria-label={tr("Voltar à tecla padrão")} onClick={onReset}>
          <RotateCcw size={14} />
        </button>
      )}
      {onDelete && (
        <button type="button" className="btn-icon keys-row__tool" title={tr("Apagar a macro")} aria-label={tr("Apagar a macro")} onClick={onDelete}>
          <Trash2 size={14} />
        </button>
      )}
    </li>
  );
}

export function KeysSettings() {
  const prefs = useKeyPrefs();
  const { chords } = keymapOf(prefs);
  const { propose, notice } = useKeyBinder(prefs);
  const [importNote, setImportNote] = useState<string | null>(null);
  const file = useRef<HTMLInputElement>(null);
  const changed = (id: CommandId) => {
    const c = chords[id];
    return !c || chordId(c) !== chordId(DEFAULT_CHORDS[id]);
  };
  const row = (id: CommandId) => (
    <KeyRow
      key={id}
      name={commandName(id)}
      chord={chords[id]}
      changed={changed(id)}
      onChord={(chord) => propose(id, chord, (c) => setKeyPrefs(bindKey(prefs, id, c)))}
      onReset={() => setKeyPrefs(resetKey(prefs, id))}
    />
  );

  const download = () => {
    const url = URL.createObjectURL(new Blob([exportKeyPrefs(prefs)], { type: 'application/json' }));
    const a = document.createElement('a');
    a.href = url;
    a.download = 'mtg-runner-teclas.json';
    a.click();
    URL.revokeObjectURL(url);
  };
  const upload = async (picked: File | undefined) => {
    if (!picked) return;
    const read = importKeyPrefs(await picked.text());
    if (!read) {
      setImportNote(tr("Esse arquivo não tem teclas da mesa."));
      return;
    }
    setKeyPrefs(read);
    setImportNote(tr("Teclas e macros importadas: {0} macro(s).", [read.macros.length]));
  };

  return (
    <section className="help-section">
      <h3 className="help-section__title">{tr("Teclas da mesa")}</h3>
      <p className="settings-section__hint">
        {tr("Valem na mesa manual. Clique numa tecla e aperte a nova. Esc, Enter, ? / F1, Ctrl+Z, os números e = / − são fixos.")}
      </p>
      {notice}
      <h4 className="keys-group">{tr("Sobre a carta")}</h4>
      <ul className="keys-list">{CARD_COMMANDS.map(row)}</ul>
      <h4 className="keys-group">{tr("Mesa")}</h4>
      <ul className="keys-list">{GLOBAL_COMMANDS.map(row)}</ul>
      {prefs.macros.length > 0 && (
        <>
          <h4 className="keys-group">{tr("Suas macros")}</h4>
          <p className="settings-section__hint">{tr("Crie e edite macros no kit da mesa (Z).")}</p>
          <ul className="keys-list">
            {prefs.macros.map((m) => (
              <KeyRow
                key={m.id}
                name={m.label}
                chord={m.chord}
                changed={false}
                onChord={(chord) => propose({ macro: m.id }, chord, (c) => setKeyPrefs(bindKey(prefs, { macro: m.id }, c)))}
                onDelete={() => setKeyPrefs(deleteMacro(prefs, m.id))}
              />
            ))}
          </ul>
        </>
      )}
      <div className="keys-actions">
        <button
          type="button"
          className="btn-ghost btn--sm"
          disabled={Object.keys(prefs.bindings).length === 0}
          // macros keep their keys unless a default takes one back
          onClick={() => setKeyPrefs(cleanKeyPrefs({ bindings: {}, macros: prefs.macros }))}
        >
          <RotateCcw size={14} />{tr("Restaurar as teclas padrão")}
        </button>
        <button type="button" className="btn-ghost btn--sm" onClick={download}><Download size={14} />{tr("Exportar")}</button>
        <button type="button" className="btn-ghost btn--sm" onClick={() => file.current?.click()}><Upload size={14} />{tr("Importar")}</button>
        <input
          ref={file}
          type="file"
          accept="application/json,.json"
          hidden
          onChange={(e) => {
            void upload(e.target.files?.[0]);
            e.target.value = '';
          }}
        />
      </div>
      {importNote && <p className="settings-section__hint" role="status">{importNote}</p>}
    </section>
  );
}
