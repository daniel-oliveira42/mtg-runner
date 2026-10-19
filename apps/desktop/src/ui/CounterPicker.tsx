import { useState } from 'react';
import { SUPPORTED_KEYWORDS, normalizeCounterName } from '@mtg-runner/engine';
import { tr } from '../i18n';
import { statusIcon } from './CardStatus';
import { KEYWORD_LABEL } from './statusItems';
import { Icon } from './Icon';

const KEYWORDS = [...SUPPORTED_KEYWORDS];
const positive = (raw: string) => /^\d+$/.test(raw.trim()) && Number.isSafeInteger(Number(raw)) && Number(raw) > 0;

/**
 * Shared by a single object and a batch of visible objects. An ability is on
 * or off — it has no quantity; only a named counter takes one. P/T is edited
 * directly in the card menu, not through counters made up here.
 */
export function CounterPicker({ has, onKeyword, onAdd }: {
  /** whether the ability counter is already on (every card, for a batch) */
  has: (keyword: string) => boolean;
  onKeyword: (keyword: string) => void;
  onAdd: (name: string, count: number) => void;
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
  return <div className="counter-picker" onKeyDown={(e) => e.stopPropagation()}>
    <span className="card-menu__label">{tr('Habilidades')}</span>
    <div className="counter-picker__keywords">
      {KEYWORDS.map((k) => <button key={k} type="button" aria-pressed={has(k)} title={KEYWORD_LABEL[k]} onClick={() => onKeyword(k)}>
        <Icon icon={statusIcon(k)} size={15} /><span>{KEYWORD_LABEL[k]}</span>
      </button>)}
    </div>
    <span className="card-menu__label">{tr('Novo marcador')}</span>
    <div className="counter-picker__row">
      <input aria-label={tr('novo marcador')} placeholder={tr('Novo marcador')} value={custom} onChange={(e) => setCustom(e.target.value)}
        onKeyDown={(e) => { if (e.key === 'Enter' && name) add(); }} />
      {!keyword && <input className="editable-number" inputMode="numeric" aria-label={tr('quantidade do novo marcador')}
        value={count} onChange={(e) => setCount(e.target.value)} />}
      <button type="button" disabled={!name || (!keyword && !positive(count))} onClick={add}>{tr('Adicionar')}</button>
    </div>
  </div>;
}
