import { useState } from 'react';
import { SUPPORTED_KEYWORDS, normalizeCounterName } from '@mtg-runner/engine';
import { tr } from '../i18n';
import { statusIcon } from './CardStatus';
import { KEYWORD_LABEL } from './statusItems';
import { COUNTER_LABEL } from './format';
import { Icon } from './Icon';

const KEYWORDS = [...SUPPORTED_KEYWORDS];
const positive = (raw: string) => /^\d+$/.test(raw.trim()) && Number.isSafeInteger(Number(raw)) && Number(raw) > 0;

/**
 * "Outro marcador…", shared by a single object and a batch of visible objects.
 * An ability is on or off — it has no quantity; only a named counter takes
 * one. The suggestions are the common kinds plus the ones your deck's oracle
 * text names (deckTokens.ts, polimento 2.2): a click puts the quantity in the
 * field on the card. Free text is always there. P/T is edited directly in the
 * card menu, not through counters made up here.
 */
export function CounterPicker({ has, onKeyword, onAdd, suggestions = [], shown = [] }: {
  /** whether the ability counter is already on (every card, for a batch) */
  has: (keyword: string) => boolean;
  onKeyword: (keyword: string) => void;
  onAdd: (name: string, count: number) => void;
  /** counter kinds to offer as one-click chips */
  suggestions?: readonly string[];
  /** kinds the menu already has a stepper for: no chip for them */
  shown?: readonly string[];
}) {
  const [count, setCount] = useState('1');
  const [custom, setCustom] = useState('');
  const name = normalizeCounterName(custom);
  const keyword = SUPPORTED_KEYWORDS.has(name.toLowerCase()) ? name.toLowerCase() : null;
  const add = () => {
    if (keyword) { if (!has(keyword)) onKeyword(keyword); }
    else if (positive(count)) onAdd(name, Number(count));
    setCustom('');
  };
  const chips = suggestions.filter((k) => !shown.includes(k));
  return <div className="counter-picker" onKeyDown={(e) => e.stopPropagation()}>
    <span className="card-menu__label">{tr('Outro marcador')}</span>
    {chips.length > 0 && <div className="counter-picker__kinds">
      {chips.map((k) => <button key={k} type="button" data-counter-kind={k} disabled={!positive(count)}
        title={tr('pôr {0} {1}', [positive(count) ? count : 1, COUNTER_LABEL[k] ?? k])}
        onClick={() => onAdd(k, Number(count))}>{COUNTER_LABEL[k] ?? k}</button>)}
    </div>}
    <div className="counter-picker__row">
      <input aria-label={tr('novo marcador')} placeholder={tr('Outro tipo')} value={custom} onChange={(e) => setCustom(e.target.value)}
        onKeyDown={(e) => { if (e.key === 'Enter' && name) add(); }} />
      {!keyword && <input className="editable-number" inputMode="numeric" aria-label={tr('quantidade do novo marcador')}
        value={count} onChange={(e) => setCount(e.target.value)} />}
      <button type="button" disabled={!name || (!keyword && !positive(count))} onClick={add}>{tr('Adicionar')}</button>
    </div>
    <span className="card-menu__label">{tr('Habilidades')}</span>
    <div className="counter-picker__keywords">
      {KEYWORDS.map((k) => <button key={k} type="button" aria-pressed={has(k)} title={KEYWORD_LABEL[k]} onClick={() => onKeyword(k)}>
        <Icon icon={statusIcon(k)} size={15} /><span>{KEYWORD_LABEL[k]}</span>
      </button>)}
    </div>
  </div>;
}
