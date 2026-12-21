import { tr } from '../../i18n';

/** The commander layouts `parseDecklist` (packages/cards) reads, in the same order. */
export function DecklistFormats() {
  return (
    <div className="decklist-formats">
      <strong>{tr("O comandante é reconhecido em qualquer um destes formatos:")}</strong>
      <ul>
        <li>{tr("1 ou 2 cartas no topo, uma linha em branco e o resto do deck.")}</li>
        <li>{tr("Export do Moxfield ou do Arena, com as seções Commander e Deck.")}</li>
        <li>{tr("Export do Archidekt, com a categoria [Commander] na linha.")}</li>
        <li>{tr("// commander antes do comandante e // deck antes do resto.")}</li>
      </ul>
      <span>{tr("Ou cole o link público de um deck do Archidekt ou do Moxfield.")}</span>
    </div>
  );
}
