import { tr } from '../../i18n';
/**
 * The workshop's color curve: how many mana symbols of each color the deck's
 * spells ask for, as proportional bars. Generic mana is reported apart — it
 * asks for no color, so it would only flatten the comparison.
 */
import type { ColorPips, PipKey } from '../../game/deckBuild';
import { PIP_KEYS } from '../../game/deckBuild';
import { manaSymbols, pipClass, pipGlyph } from '../format';

const LABEL: Record<PipKey, string> = { get W() { return tr("Branco"); }, get U() { return tr("Azul"); }, get B() { return tr("Preto"); }, get R() { return tr("Vermelho"); }, get G() { return tr("Verde"); }, get C() { return tr("Incolor"); } };

/** the `.pip--*` fills, for the two halves of a hybrid symbol */
const FILL: Record<PipKey, string> = { W: '#e8e2d0', U: '#4f8ec4', B: '#35323c', R: '#c4573f', G: '#4f8f5c', C: '#9aa3b5' };

const fmt = (n: number) => (Number.isInteger(n) ? String(n) : n.toFixed(1).replace('.', ','));

export function PipBreakdown({ pips }: { pips: ColorPips }) {
  const shown = PIP_KEYS.filter((k) => pips.pips[k] > 0);
  return (
    <div className="pipcurve" aria-label={tr("Curva de cor")}>
      {shown.length === 0 ? <p className="pipcurve__empty">{tr("Nenhum símbolo de cor nos custos ainda.")}</p> : null}
      {shown.map((k) => (
        <div key={k} className="pipcurve__row" title={tr("{0}: {1} símbolos", [LABEL[k], fmt(pips.pips[k])])}>
          <span className={pipClass(k)}>{pipGlyph(k)}</span>
          <span className="pipcurve__track">
            <span className={`pipcurve__bar pipcurve__bar--${k}`} style={{ width: `${pips.share[k] * 100}%` }} />
          </span>
          <span className="pipcurve__n">
            {fmt(pips.pips[k])} <span>({Math.round(pips.share[k] * 100)}%)</span>
          </span>
        </div>
      ))}
      {pips.generic > 0 ? <p className="pipcurve__generic">+ {pips.generic}{' '}{tr("de mana genérica")}</p> : null}
    </div>
  );
}

/** A printed cost as pips. A hybrid symbol shows both halves; `{2/W}` and Phyrexian show the color. */
export function CostSymbols({ cost }: { cost: string | undefined }) {
  const symbols = manaSymbols(cost);
  if (symbols.length === 0) return null;
  return (
    <span className="card__cost">
      {symbols.map((s, i) => {
        const parts = s.split('/').filter((p) => /^[WUBRGC]$/.test(p));
        if (s.includes('/') && parts.length === 2) {
          const [a, b] = parts as [PipKey, PipKey];
          return <span key={i} className="pip" title={`{${s}}`} style={{ background: `linear-gradient(135deg, ${FILL[a]} 50%, ${FILL[b]} 50%)` }} />;
        }
        const one = parts[0] ?? s;
        return (
          <span key={i} className={pipClass(one)} title={`{${s}}`}>
            {pipGlyph(s.includes('/') ? one : s)}
          </span>
        );
      })}
    </span>
  );
}
