import { tr } from '../i18n';
/**
 * Sidebar preview of the card currently under the mouse — the only place on
 * the table where rules text is legible without holding Alt (CardZoom.tsx
 * blows the same card up over the table). The preview has no game-decision
 * wiring, just `card`/`def`/`art` handed to `CardBox` as an
 * upright reference (`reference` — a tapped permanent stays tilted only on
 * the board). What you
 * can do to a card is on its right-click menu (CardMenu.tsx), with a direct
 * detach button beside each attachment here.
 *
 * Sticky on purpose: it keeps showing the last-hovered card instead of
 * clearing on mouseleave, so it doesn't flash empty while the mouse crosses
 * gaps between cards.
 *
 * A permanent with attachments lists them all above its text — the board shows
 * at most three strips (boardLayout.ts). Hovering an item shows that card here
 * without losing the host; its detach button also reaches cards tucked behind
 * the host. Right-clicking it opens its card menu for the other actions.
 *
 * The enlarged card (and its oracle text) can be collapsed to give the
 * command zones and "Em vigor" below it more room — Alt zoom still works
 * either way. The preference sticks in localStorage.
 *
 * A double-faced card carries a flip button on the enlarged card itself: it
 * only peeks at the other face here, the card on the table stays as it is.
 */
import { useState, type MouseEvent } from 'react';
import { ChevronDown, ChevronUp, RotateCcw, RotateCw } from 'lucide-react';
import { hidesFace, type CardDefinition, type ObjectView } from '@mtg-runner/engine';
import { artOf } from '../game/setup';
import { CardBox } from './CardBox';
import { manaSymbols } from './format';
import type { InspectedCard } from './Board';
import { Icon } from './Icon';
import { StatusGlyph } from './CardStatus';
import { cardStatusItems, describeModifier } from './statusItems';
import { useShowsScriptSplit } from './playMode';
import { usePtPreview } from './ptPreview';
import { cardName, otherFaceIndexes } from './cardFaces';

const INSPECTOR_CARD_KEY = 'mesao.inspectorCard';

function inspectorCardOpen(): boolean {
  try {
    return localStorage.getItem(INSPECTOR_CARD_KEY) !== '0';
  } catch {
    return true;
  }
}

function setInspectorCardOpen(open: boolean): void {
  try {
    localStorage.setItem(INSPECTOR_CARD_KEY, open ? '1' : '0');
  } catch {
    /* private mode */
  }
}

export function CardInspector({
  inspected,
  manual,
  onCardMenu,
  onDetach,
}: {
  inspected: InspectedCard | null;
  manual?: boolean;
  onCardMenu?: (card: ObjectView, e: MouseEvent) => void;
  onDetach?: (card: ObjectView) => void;
}) {
  const [peekKey, setPeekKey] = useState<string | null>(null);
  const [preview, setPreview] = useState<{ host: number; id: number } | null>(null);
  const [cardOpen, setCardOpen] = useState(inspectorCardOpen);

  const toggleCard = () => {
    setCardOpen((open) => {
      const next = !open;
      setInspectorCardOpen(next);
      return next;
    });
  };

  const attachments = inspected?.attachments ?? [];
  const peekName = inspected
    ? `${inspected.def?.faces[inspected.card.faceIndex]?.name ?? cardName(inspected.card)}${attachments.length ? tr(" · {0} anexo{1}", [attachments.length, attachments.length === 1 ? '' : 's']) : ''}`
    : null;

  if (!cardOpen) {
    return (
      <div className="inspector inspector--collapsed" data-hue={inspected?.card.controller}>
        <button
          type="button"
          className="inspector__restore"
          onClick={toggleCard}
          title={tr("mostrar carta")}
          aria-expanded={false}
        >
          <span className="inspector__peek">{peekName ?? tr("mostrar carta")}</span>
          <Icon icon={ChevronDown} size={14} />
        </button>
      </div>
    );
  }

  const chrome = (
    <div className="inspector__chrome">
      {inspected ? (
        <span className="inspector__zoomhint">
          <kbd>Alt</kbd>{' '}{otherFaceIndexes(inspected.card, inspected.def).length ? tr("amplia as faces") : tr("amplia")}{manual && tr(" · botão direito: ações")}
        </span>
      ) : (
        <span className="inspector__chrome-spacer" />
      )}
      <button
        type="button"
        className="inspector__collapse btn--icon"
        onClick={toggleCard}
        title={tr("esconder carta — ver cemitério, exílio e comando")}
        aria-label={tr("esconder carta")}
        aria-expanded={true}
      >
        <Icon icon={ChevronUp} size={14} />
      </button>
    </div>
  );

  if (!inspected) {
    return (
      <div className="inspector inspector--empty">
        {chrome}
        <span className="inspector__hint">{tr("passe o mouse sobre uma carta para ver os detalhes — segure")}{' '}<kbd>Alt</kbd>{' '}{tr("para ampliar")}{manual && tr(", botão direito para mexer nela")}
        </span>
      </div>
    );
  }

  const host = inspected.card;
  const previewed = preview?.host === host.objectId ? attachments.find((a) => a.card.objectId === preview.id) : undefined;
  const { card, def } = previewed ?? inspected;
  // a double-faced card shows the face that is up; the button peeks at the other one (ADR-032)
  const key = `${card.objectId}`;
  const peeking = peekKey === key && (def?.faces.length ?? 0) > 1;
  const faceIndex = peeking ? (card.faceIndex === 0 ? 1 : 0) : card.faceIndex;
  const art = artOf(card.oracleId, faceIndex, card.printId) ?? (previewed ?? inspected).art;
  const shown = faceShown(card, def, faceIndex);

  return (
    <div className="inspector" data-hue={card.controller}>
      {chrome}
      <div className="inspector__card">
        <CardBox card={shown} def={def} art={art} layoutId="inspector-card" reference ignorePtPreview={peeking} />
        {otherFaceIndexes(card, def).length > 0 && (
          <button
            type="button"
            className="inspector__flip btn--icon"
            onClick={() => setPeekKey(peeking ? null : key)}
            title={peeking ? tr("face atual") : tr("ver a outra face")}
            aria-label={peeking ? tr("face atual") : tr("ver a outra face")}
            aria-pressed={peeking}
          >
            <Icon icon={RotateCcw} size={14} />
          </button>
        )}
      </div>
      <div className="inspector__text">
        {/* above the details, so it never moves while the pointer runs down it */}
        {attachments.length > 0 && (
          <div className="inspector__attachments">
            <span className="inspector__effects-label">{tr("Anexos (")}{attachments.length})</span>
            <ul onMouseLeave={() => setPreview(null)}>
              {attachments.map((a) => (
                <li
                  key={a.card.objectId}
                  className={previewed?.card.objectId === a.card.objectId ? 'is-previewed' : undefined}
                  data-hue={a.card.controller !== host.controller ? a.card.controller : undefined}
                  onMouseEnter={() => setPreview({ host: host.objectId, id: a.card.objectId })}
                  onContextMenu={
                    onCardMenu
                      ? (e) => {
                          e.preventDefault();
                          onCardMenu(a.card, e);
                        }
                      : undefined
                  }
                >
                  <span className="inspector__attach-art" style={a.art ? { backgroundImage: `url("${a.art}")` } : undefined} />
                  <span className="inspector__attach-name">{cardName(a.card)}</span>
                  {a.card.tapped && <Icon icon={RotateCw} size={11} />}
                  {onDetach && !inspected.archived && (
                    <button
                      type="button"
                      className="inspector__detach"
                      aria-label={tr("Desanexar {0}", [cardName(a.card)])}
                      onClick={(e) => { e.stopPropagation(); onDetach(a.card); }}
                    >
                      {tr("Desanexar")}
                    </button>
                  )}
                </li>
              ))}
            </ul>
          </div>
        )}
        {previewed && <div className="inspector__attached-to">{tr("anexado a")}{' '}{cardName(host)}</div>}
        <CardDetails card={shown} def={def} ignorePtPreview={peeking} />
      </div>
    </div>
  );
}

/** The card as seen through one face — the one that is up unless someone is peeking at the other. */
export function faceShown(card: ObjectView, def: CardDefinition | undefined, faceIndex: number): ObjectView {
  if (faceIndex === card.faceIndex) return card;
  const face = def?.faces[faceIndex];
  return face ? { ...card, faceIndex, name: face.name, power: face.power ?? null, toughness: face.toughness ?? null } : card;
}

/** Name, cost, type line, oracle text and what the script leaves to the table — shared by the inspector and the Alt zoom. */
export function CardDetails({ card, def, ignorePtPreview }: { card: ObjectView; def?: CardDefinition; ignorePtPreview?: boolean }) {
  const face = def?.faces[card.faceIndex] ?? def?.faces[0];
  const cost = manaSymbols(face?.manaCost);
  const ptPreview = usePtPreview(card.objectId);
  const power = !ignorePtPreview && ptPreview ? ptPreview.power : card.power;
  const toughness = !ignorePtPreview && ptPreview ? ptPreview.toughness : card.toughness;
  const creature = power !== null && toughness !== null;
  const manualText = face?.script?.manualText ?? [];
  // the hand-played table runs no script: no "papelão" split to tell, only the how-to
  const scriptSplit = useShowsScriptSplit();
  const paper = scriptSplit && !card.scripted;

  return (
    <>
      <div className="inspector__head">
        <span className="inspector__name">{face?.name ?? cardName(card)}</span>
        {cost.length > 0 && (
          <span className="inspector__cost">
            {cost.map((s, i) => (
              <i key={i} className={`pip pip--${s}`}>
                {s}
              </i>
            ))}
          </span>
        )}
      </div>
      {face && (
        <div className="inspector__type">
          {face.typeLine}
          {creature && (
            <b className="inspector__pt">
              {power}/{toughness}
            </b>
          )}
        </div>
      )}
      {!face && creature && (
        <div className="inspector__type">
          {tr("Criatura")}
          <b className="inspector__pt">
            {power}/{toughness}
          </b>
        </div>
      )}
      {card.faceDown && card.zone === 'battlefield' && (
        <p className="inspector__paper">
          {hidesFace(card)
            ? tr("Virada para baixo: uma criatura 2/2 sem nome, sem texto e sem custo.")
            : tr("Virada para baixo: os outros veem uma criatura 2/2 sem nome; só você vê a face.")}
        </p>
      )}
      {face?.oracleText && <p className="inspector__oracle">{face.oracleText}</p>}
      <EffectsBlock card={card} />
      {/* a manualOnly card is papelão AND carries its how-to (ADR-034): show both */}
      {(paper || !!manualText.length) && (
        <div className="inspector__paper">
          {scriptSplit && (card.scripted ? tr("automático em parte — fica com a mesa:") : tr("papelão — sem script, resolva manualmente"))}
          {!!manualText.length && (
            <ul className="inspector__manual">
              {manualText.map((t) => (
                <li key={t}>{t}</li>
              ))}
            </ul>
          )}
        </div>
      )}
    </>
  );
}

function EffectsBlock({ card }: { card: ObjectView }) {
  const items = cardStatusItems(card);
  if (items.length === 0 && card.modifiers.length === 0) return null;
  return (
    <div className="inspector__effects">
      <span className="inspector__effects-label">{tr("Efeitos")}</span>
      {items.length > 0 && (
        <ul className="inspector__effects-list">
          {items.map((item) => (
            <li key={item.id}>
              {(item.kind === 'keyword' || item.kind === 'flag') && <StatusGlyph item={item} size={13} />}
              <span>{item.label}</span>
            </li>
          ))}
        </ul>
      )}
      {card.modifiers.length > 0 && (
        <ul className="inspector__mods">
          {card.modifiers.map((m) => (
            <li key={m.id}>
              {describeModifier(m)}
              {m.source === 'manual' ? ' · manual' : ''}
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
