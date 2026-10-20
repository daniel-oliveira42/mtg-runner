import { tr } from '../i18n';
/**
 * The macro editor, opened from the kit (ManualPanel.tsx) or from the token
 * window's "Guardar como macro": a name, a few table steps in order and an
 * optional key. Saving goes to this browser (game/keyPrefs.ts); running sends
 * the steps as one `manual.sequence` — one undo, all or nothing.
 */
import { useState } from 'react';
import { ArrowDown, ArrowUp, X } from 'lucide-react';
import type { EmblemSpec, MacroStep, PlayerView, TokenSpec } from '@mtg-runner/engine';
import type { Table } from '../game/useTable';
import { deleteMacro, MACRO_LABEL_MAX, MACRO_STEPS_MAX, saveMacro, setKeyPrefs, useKeyPrefs, type Macro } from '../game/keyPrefs';
import { Dialog } from './Dialog';
import { COUNTER_LABEL } from './format';
import { PLAYER_COUNTERS, type PlayerCounter } from './playerCounters';
import { KeyCapture } from './KeyCapture';
import { useKeyBinder } from './KeysSettings';
import { TokenDialog } from './TokenDialog';
import { tokenTitle } from './tokenForm';
import type { Chord } from './tableKeymap';

const signed = (n: number) => (n > 0 ? `+${n}` : `${n}`);

/** One line per step, as the editor lists it and the kit's button tells it. */
export function stepText(step: MacroStep): string {
  switch (step.do) {
    case 'createToken':
      return (step.count ?? 1) > 1 ? tr("Ficha: {0} ×{1}", [tokenTitle(step.token), step.count!]) : tr("Ficha: {0}", [tokenTitle(step.token)]);
    case 'adjustLife':
      return step.who === 'you' ? tr("Sua vida {0}", [signed(step.delta)])
        : step.who === 'opponents' ? tr("Vida de cada oponente {0}", [signed(step.delta)])
        : tr("Vida de todos {0}", [signed(step.delta)]);
    case 'drain':
      return tr("Drenar {0}", [step.amount]);
    case 'draw':
      return tr("Comprar {0}", [step.count]);
    case 'mill':
      return tr("Moer {0}", [step.count]);
    case 'lookTop':
      return tr("Olhar o topo: {0}", [step.count]);
    case 'revealTop':
      return tr("Revelar o topo: {0}", [step.count]);
    case 'searchLibrary':
      return tr("Buscar no grimório");
    case 'shuffle':
      return tr("Embaralhar");
    case 'untapAll':
      return tr("Desvirar tudo");
    case 'roll':
      return step.sides === 2 ? tr("Jogar a moeda") : tr("Rolar d{0}", [step.sides]);
    case 'playerCounter':
      return step.who === 'you'
        ? tr("{0} {1} em você", [COUNTER_LABEL[step.counter] ?? step.counter, signed(step.delta)])
        : tr("{0} {1} em cada oponente", [COUNTER_LABEL[step.counter] ?? step.counter, signed(step.delta)]);
    case 'monarch':
      return tr("Virar monarca");
    case 'initiative':
      return tr("Tomar a iniciativa");
    case 'emblem':
      return tr("Emblema: {0}", [step.name]);
    case 'addCombat':
      return tr("Combate extra");
  }
}

type Kind = 'token' | 'life' | 'drain' | 'draw' | 'mill' | 'lookTop' | 'shuffle' | 'untapAll' | 'roll' | 'counter' | 'monarch' | 'initiative';

const KINDS: { kind: Kind; label: () => string }[] = [
  { kind: 'token', label: () => tr("Ficha…") },
  { kind: 'life', label: () => tr("Vida") },
  { kind: 'drain', label: () => tr("Drenar") },
  { kind: 'draw', label: () => tr("Comprar") },
  { kind: 'mill', label: () => tr("Moer") },
  { kind: 'lookTop', label: () => tr("Olhar o topo") },
  { kind: 'shuffle', label: () => tr("Embaralhar") },
  { kind: 'untapAll', label: () => tr("Desvirar tudo") },
  { kind: 'roll', label: () => tr("Dado ou moeda") },
  { kind: 'counter', label: () => tr("Marcador de jogador") },
  { kind: 'monarch', label: () => tr("Virar monarca") },
  { kind: 'initiative', label: () => tr("Tomar a iniciativa") },
];

/** The fields of the step being added; `amount` is the number every kind with one uses. */
interface Draft {
  kind: Kind;
  amount: number;
  who: 'you' | 'opponents' | 'each';
  counter: PlayerCounter;
  sides: number;
}

const START: Draft = { kind: 'life', amount: 1, who: 'opponents', counter: 'poison', sides: 20 };

function stepOf(d: Draft): MacroStep | null {
  const n = Math.trunc(d.amount);
  switch (d.kind) {
    case 'token':
      return null;
    case 'life':
      return n === 0 ? null : { do: 'adjustLife', who: d.who, delta: n };
    case 'drain':
      return n > 0 ? { do: 'drain', amount: n } : null;
    case 'draw':
    case 'mill':
    case 'lookTop':
      return n > 0 && n <= 99 ? { do: d.kind, count: n } : null;
    case 'shuffle':
    case 'untapAll':
    case 'monarch':
    case 'initiative':
      return { do: d.kind };
    case 'roll':
      return { do: 'roll', sides: d.sides };
    case 'counter':
      return n === 0 ? null : { do: 'playerCounter', who: d.who === 'each' ? 'opponents' : d.who, counter: d.counter, delta: n };
  }
}

/** Kinds that take a number, and whether it may be negative. */
const NUMBERED: Partial<Record<Kind, 'signed' | 'positive'>> = { life: 'signed', drain: 'positive', draw: 'positive', mill: 'positive', lookTop: 'positive', counter: 'signed' };

export function MacroEditor({ table, view, deckTokens, initial, onDone }: {
  table: Table;
  view: PlayerView;
  deckTokens: readonly TokenSpec[];
  initial: Macro;
  onDone: () => void;
}) {
  const prefs = useKeyPrefs();
  const exists = prefs.macros.some((m) => m.id === initial.id);
  const [label, setLabel] = useState(initial.label);
  const [steps, setSteps] = useState<MacroStep[]>(initial.steps);
  const [chord, setChord] = useState<Chord | undefined>(initial.chord);
  const [draft, setDraft] = useState<Draft>(START);
  const [picking, setPicking] = useState(false);
  const { propose, notice } = useKeyBinder(prefs);
  const full = steps.length >= MACRO_STEPS_MAX;
  const name = label.trim();

  const add = (step: MacroStep | null) => {
    if (step && !full) setSteps((s) => [...s, step]);
  };
  const move = (i: number, by: -1 | 1) =>
    setSteps((s) => {
      const j = i + by;
      if (j < 0 || j >= s.length) return s;
      const next = [...s];
      [next[i], next[j]] = [next[j]!, next[i]!];
      return next;
    });
  const save = () => {
    if (!name || steps.length === 0) return;
    setKeyPrefs(saveMacro(prefs, { id: initial.id, label: name.slice(0, MACRO_LABEL_MAX), steps, ...(chord ? { chord } : {}) }));
    onDone();
  };
  const numbered = NUMBERED[draft.kind];

  return (
    <>
      <Dialog title={exists ? tr("Editar macro") : tr("Nova macro")} eyebrow={tr("Kit manual · macros")} width="wide" className="manual-modal macro-editor" onClose={onDone}>
        <form
          className="macro-editor__body"
          onSubmit={(e) => {
            e.preventDefault();
            save();
          }}
        >
          <label className="macro-editor__field">
            <span>{tr("Nome")}</span>
            <input value={label} maxLength={MACRO_LABEL_MAX} placeholder={tr("ex.: Três Comidas")} onChange={(e) => setLabel(e.target.value)} />
          </label>

          <div className="macro-editor__field">
            <span>{tr("Passos, em ordem")}</span>
            {steps.length === 0 ? (
              <p className="settings-section__hint">{tr("Nenhum passo ainda. Adicione abaixo.")}</p>
            ) : (
              <ol className="macro-editor__steps">
                {steps.map((s, i) => (
                  <li key={i}>
                    <span>{stepText(s)}</span>
                    <button type="button" className="btn-icon" aria-label={tr("Subir o passo")} disabled={i === 0} onClick={() => move(i, -1)}><ArrowUp size={14} /></button>
                    <button type="button" className="btn-icon" aria-label={tr("Descer o passo")} disabled={i === steps.length - 1} onClick={() => move(i, 1)}><ArrowDown size={14} /></button>
                    <button type="button" className="btn-icon" aria-label={tr("Tirar o passo")} onClick={() => setSteps((all) => all.filter((_, j) => j !== i))}><X size={14} /></button>
                  </li>
                ))}
              </ol>
            )}
          </div>

          <fieldset className="macro-editor__add" disabled={full}>
            <legend>{full ? tr("Uma macro tem até {0} passos.", [MACRO_STEPS_MAX]) : tr("Adicionar passo")}</legend>
            <select aria-label={tr("Tipo de passo")} value={draft.kind} onChange={(e) => setDraft({ ...draft, kind: e.target.value as Kind })}>
              {KINDS.map((k) => <option key={k.kind} value={k.kind}>{k.label()}</option>)}
            </select>
            {(draft.kind === 'life' || draft.kind === 'counter') && (
              <select aria-label={tr("Em quem")} value={draft.who} onChange={(e) => setDraft({ ...draft, who: e.target.value as Draft['who'] })}>
                <option value="you">{tr("Você")}</option>
                <option value="opponents">{tr("Cada oponente")}</option>
                {draft.kind === 'life' && <option value="each">{tr("Todos")}</option>}
              </select>
            )}
            {draft.kind === 'counter' && (
              <select aria-label={tr("Marcador")} value={draft.counter} onChange={(e) => setDraft({ ...draft, counter: e.target.value as Draft['counter'] })}>
                {PLAYER_COUNTERS.map((c) => <option key={c} value={c}>{COUNTER_LABEL[c]}</option>)}
              </select>
            )}
            {numbered && (
              <input
                type="number"
                aria-label={tr("Quantidade")}
                className="macro-editor__amount"
                min={numbered === 'positive' ? 1 : -999}
                max={999}
                value={draft.amount}
                onChange={(e) => setDraft({ ...draft, amount: Number(e.target.value) })}
              />
            )}
            {draft.kind === 'roll' && (
              <select aria-label={tr("Dado")} value={draft.sides} onChange={(e) => setDraft({ ...draft, sides: Number(e.target.value) })}>
                {[2, 4, 6, 8, 10, 12, 20].map((n) => <option key={n} value={n}>{n === 2 ? tr("Moeda") : `d${n}`}</option>)}
              </select>
            )}
            {draft.kind === 'token' ? (
              <button type="button" onClick={() => setPicking(true)}>{tr("Escolher a ficha…")}</button>
            ) : (
              <button type="button" disabled={!stepOf(draft)} onClick={() => add(stepOf(draft))}>{tr("Adicionar")}</button>
            )}
          </fieldset>

          <div className="macro-editor__field">
            <span>{tr("Tecla (opcional)")}</span>
            <div className="keys-row">
              <KeyCapture chord={chord} label={name || tr("a macro")} onChord={(c) => propose({ macro: initial.id }, c, setChord)} />
              {chord && <button type="button" className="btn-ghost btn--sm" onClick={() => setChord(undefined)}>{tr("Sem tecla")}</button>}
            </div>
            {notice}
            <p className="settings-section__hint">{tr("Vale na mesa manual. A macro também fica como botão no kit (Z), e um Ctrl+Z desfaz a macro inteira.")}</p>
          </div>

          <div className="macro-editor__foot">
            {exists && (
              <button type="button" className="btn-ghost" onClick={() => { setKeyPrefs(deleteMacro(prefs, initial.id)); onDone(); }}>{tr("Apagar")}</button>
            )}
            <span className="macro-editor__spacer" />
            <button type="button" className="btn-ghost" onClick={onDone}>{tr("Cancelar")}</button>
            <button type="submit" className="tokens__create" disabled={!name || steps.length === 0}>{tr("Salvar macro")}</button>
          </div>
        </form>
      </Dialog>
      {picking && (
        <TokenDialog
          table={table}
          view={view}
          deckTokens={deckTokens}
          deckEmblems={NO_EMBLEMS}
          open={{}}
          onClose={() => setPicking(false)}
          onPick={(token, count) => {
            add({ do: 'createToken', token, ...(count > 1 ? { count } : {}) });
            setPicking(false);
          }}
        />
      )}
    </>
  );
}

const NO_EMBLEMS: readonly EmblemSpec[] = [];

/** A new macro that makes `count` of `token` — the token window's "Guardar como macro". */
export function tokenMacro(id: string, token: TokenSpec, count: number): Macro {
  return {
    id,
    label: (count > 1 ? `${tokenTitle(token)} ×${count}` : tokenTitle(token)).slice(0, MACRO_LABEL_MAX),
    steps: [{ do: 'createToken', token, ...(count > 1 ? { count } : {}) }],
  };
}
