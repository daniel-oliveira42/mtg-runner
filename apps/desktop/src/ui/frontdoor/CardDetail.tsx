import { tr } from '../../i18n';
/**
 * One card shown big with its rules: image, cost, type line, oracle text, and
 * what the table does by hand when the script doesn't (`manualText`). The deck
 * viewer's side column, and the card sheets' (library, graveyard, exile).
 */
import type { CardDefinition } from '@mtg-runner/engine';
import { manaSymbols, pipClass, pipGlyph } from '../format';

export function CardDetail({
  def,
  name,
  art,
  faceIndex = 0,
  manual = false,
  className,
}: {
  def?: CardDefinition;
  name: string;
  /** the full card image */
  art?: string;
  faceIndex?: number;
  /** cardboard: no script, the table executes the effect by hand */
  manual?: boolean;
  className?: string;
}) {
  const face = def?.faces[faceIndex] ?? def?.faces[0];
  const cost = manaSymbols(face?.manaCost);
  const manualText = face?.script?.manualText ?? [];
  return (
    <aside className={`deckviewer__detail${className ? ` ${className}` : ''}`}>
      {art ? (
        <img className="deckviewer__detail-img" src={art} alt={name} draggable={false} />
      ) : (
        <div className="deckviewer__detail-img deckviewer__detail-img--blank">{name}</div>
      )}
      <div className="deckviewer__detail-head">
        <strong>{face?.name ?? name}</strong>
        {cost.length > 0 && (
          <span className="deckviewer__cost">
            {cost.map((s, i) => (
              <i key={i} className={pipClass(s)}>
                {pipGlyph(s)}
              </i>
            ))}
          </span>
        )}
      </div>
      {face?.typeLine && <div className="deckviewer__detail-type">{face.typeLine}</div>}
      {face?.oracleText && <p className="deckviewer__detail-text">{face.oracleText}</p>}
      {manual && <span className="deckviewer__chip">{tr("papelão — você executa o efeito à mão")}</span>}
      {manualText.length > 0 && (
        <ul className="deckviewer__manual">
          {manualText.map((t, i) => (
            <li key={i}>{t}</li>
          ))}
        </ul>
      )}
    </aside>
  );
}
