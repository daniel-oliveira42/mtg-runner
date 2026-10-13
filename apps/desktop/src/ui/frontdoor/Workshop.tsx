import { tr } from '../../i18n';
/**
 * Oficina: the decks this browser has built, and the way into editing one.
 * A deck starts empty, from a pasted list, or as a copy of a catalog deck.
 * Saving is automatic (localStorage, `customDecks.ts`); playing one sends its
 * decklist to the edge to be resolved into a bundle the solo table can run.
 */
import { useCallback, useEffect, useMemo, useState } from 'react';
import { ClipboardPaste, CopyPlus, Pencil, Plus, Trash2 } from 'lucide-react';
import type { DeckBundle } from '../../game/deck';
import { commanderIdentity, deckSize, emptyDeck, fromBundle, fromDecklistText, metaOf, toDecklistText, COMMANDER_DECK_SIZE, type BuildDeck } from '../../game/deckBuild';
import { loadCustomDecks, newDeckId, saveCustomDecks, upsertDeck } from '../../game/customDecks';
import { resolveDeckOnEdge } from '../../game/deckResolve';
import { BUNDLES, hasRealDecks } from '../../game/setup';
import { artCrop } from '../../game/deckGallery';
import { Icon } from '../Icon';
import { ColorPips } from './DeckTile';
import { DeckBuilder, type PlayMode } from './DeckBuilder';
import { Frame } from './Frame';

const SAVE_DEBOUNCE_MS = 400;

type Starting = null | 'paste' | 'copy';

function heroOf(deck: BuildDeck): string | undefined {
  const first = deck.commanders[0];
  return first ? artCrop(metaOf(deck, first.name)?.image) : undefined;
}

export function Workshop({
  onBack,
  onPlay,
  onArt,
}: {
  onBack: () => void;
  onPlay: (deck: DeckBundle, mode: PlayMode) => void;
  onArt?: (art: string | undefined) => void;
}) {
  const [decks, setDecks] = useState<BuildDeck[]>(() => loadCustomDecks());
  const [openId, setOpenId] = useState<string | null>(null);
  const [starting, setStarting] = useState<Starting>(null);
  const [pasted, setPasted] = useState('');
  const [confirmDelete, setConfirmDelete] = useState<string | null>(null);
  const [saveFailed, setSaveFailed] = useState(false);

  const open = decks.find((d) => d.id === openId) ?? null;

  useEffect(() => {
    const t = setTimeout(() => setSaveFailed(!saveCustomDecks(decks)), SAVE_DEBOUNCE_MS);
    return () => clearTimeout(t);
  }, [decks]);

  useEffect(() => {
    onArt?.(open ? heroOf(open) : undefined);
  }, [onArt, open]);

  const put = useCallback((deck: BuildDeck) => setDecks((all) => upsertDeck(all, deck)), []);

  const create = (deck: BuildDeck) => {
    put(deck);
    setOpenId(deck.id);
    setStarting(null);
    setPasted('');
  };

  const fromPaste = () => {
    const parsed = fromDecklistText(pasted);
    if (parsed.cards.length + parsed.commanders.length === 0) return;
    const base = emptyDeck(newDeckId(), Date.now());
    create({ ...base, ...parsed, name: parsed.commanders[0]?.name ?? tr("Lista colada") });
  };

  const play = useCallback(
    async (deck: BuildDeck, mode: PlayMode) => {
      const res = await resolveDeckOnEdge(toDecklistText(deck));
      if (!res.ok) return { error: res.error, ...(res.missing ? { missing: res.missing } : {}) };
      // the table is named after the deck the player gave it, not the resolver's guess
      onPlay({ ...res.deck, name: deck.name }, mode);
      return null;
    },
    [onPlay],
  );

  const sorted = useMemo(() => [...decks].sort((a, b) => b.updatedAt - a.updatedAt), [decks]);

  if (open) {
    return (
      <Frame
        width="wide"
        className="workshop workshop--editing"
        onBack={() => setOpenId(null)}
        title={
          <input
            className="workshop__name"
            value={open.name}
            onChange={(e) => put({ ...open, name: e.target.value, updatedAt: Date.now() })}
            aria-label={tr("Nome do deck")}
          />
        }
        subtitle={saveFailed ? tr("Não deu para salvar neste navegador: o deck vive só até fechar a aba.") : tr("Salvo neste navegador.")}
      >
        <DeckBuilder deck={open} onChange={put} onPlay={play} />
      </Frame>
    );
  }

  return (
    <Frame width="wide" className="workshop" onBack={onBack} title={tr("Oficina")} subtitle={tr("Monte decks com busca no Scryfall. Ficam salvos neste navegador.")}>
      <div className="workshop__start">
        <button type="button" className="btn-hero btn-hero--sm" onClick={() => create(emptyDeck(newDeckId(), Date.now()))}>
          <Icon icon={Plus} size={14} />{tr("Novo deck")}</button>
        <button type="button" className={`btn-ghost${starting === 'paste' ? ' btn--picked' : ''}`} onClick={() => setStarting(starting === 'paste' ? null : 'paste')}>
          <Icon icon={ClipboardPaste} size={14} />{tr("Colar lista")}</button>
        {hasRealDecks ? (
          <button type="button" className={`btn-ghost${starting === 'copy' ? ' btn--picked' : ''}`} onClick={() => setStarting(starting === 'copy' ? null : 'copy')}>
            <Icon icon={CopyPlus} size={14} />{tr("Copiar um deck da caixa")}</button>
        ) : null}
      </div>

      {starting === 'paste' ? (
        <div className="workshop__paste">
          <textarea
            value={pasted}
            onChange={(e) => setPasted(e.target.value)}
            rows={10}
            spellCheck={false}
            placeholder={tr("// commander\n1 Nome do comandante\n// deck\n1 Sol Ring\n35 Island")}
            autoFocus
          />
          <button type="button" className="btn-hero btn-hero--sm" disabled={!pasted.trim()} onClick={fromPaste}>{tr("Abrir na Oficina")}</button>
        </div>
      ) : null}

      {starting === 'copy' ? (
        <ul className="workshop__catalog">
          {BUNDLES.map((b) => (
            <li key={b.name}>
              <button type="button" className="btn-ghost" onClick={() => create(fromBundle(b, newDeckId(), Date.now()))}>
                {b.name}
              </button>
            </li>
          ))}
        </ul>
      ) : null}

      {sorted.length === 0 ? (
        <p className="workshop__empty">{tr("Nenhum deck ainda. Comece um novo, cole uma lista do Moxfield ou copie um deck da caixa.")}</p>
      ) : (
        <ul className="workshop__decks">
          {sorted.map((d) => {
            const size = deckSize(d);
            const hero = heroOf(d);
            return (
              <li key={d.id} className="workshop__deck" onMouseEnter={() => onArt?.(hero)}>
                <button type="button" className="workshop__open" onClick={() => setOpenId(d.id)}>
                  <span className="workshop__thumb" style={hero ? { backgroundImage: `url("${hero}")` } : undefined} />
                  <span className="workshop__deck-text">
                    <strong>{d.name}</strong>
                    <span>
                      {d.commanders.map((c) => c.name).join(' + ') || tr("sem comandante")} · <b className={size === COMMANDER_DECK_SIZE ? 'is-ok' : ''}>{size}/{COMMANDER_DECK_SIZE}</b>
                    </span>
                  </span>
                  {commanderIdentity(d) ? <ColorPips colors={commanderIdentity(d)!} /> : null}
                  <Icon icon={Pencil} size={14} />
                </button>
                {confirmDelete === d.id ? (
                  <button
                    type="button"
                    className="btn-ghost btn--danger"
                    onClick={() => {
                      setDecks((all) => all.filter((x) => x.id !== d.id));
                      setConfirmDelete(null);
                    }}
                    onMouseLeave={() => setConfirmDelete(null)}
                  >{tr("Apagar mesmo?")}</button>
                ) : (
                  <button type="button" className="btn-ghost" onClick={() => setConfirmDelete(d.id)} title={tr("Apagar deck")}>
                    <Icon icon={Trash2} size={14} />
                  </button>
                )}
              </li>
            );
          })}
        </ul>
      )}
    </Frame>
  );
}
