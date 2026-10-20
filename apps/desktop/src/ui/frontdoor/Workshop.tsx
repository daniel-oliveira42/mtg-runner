import { tr } from '../../i18n';
import { useConfirmation } from '../Confirmation';
/**
 * Oficina: the decks this browser has built, and the way into editing one.
 * A deck starts empty or from a pasted list.
 * Edits stay in a draft until the player explicitly saves to localStorage.
 */
import { useCallback, useEffect, useMemo, useState } from 'react';
import { ClipboardPaste, Pencil, Plus, Trash2 } from 'lucide-react';
import type { DeckBundle } from '../../game/deck';
import { commanderIdentity, deckSize, emptyDeck, fromDecklistText, metaOf, toDecklistText, COMMANDER_DECK_SIZE, type BuildDeck } from '../../game/deckBuild';
import { resolveDeckOnEdge } from '../../game/deckResolve';
import { hasUnsavedDeckChanges, loadCustomDecks, newDeckId, saveCustomDecks, upsertDeck } from '../../game/customDecks';
import { artCrop } from '../../game/deckGallery';
import { Icon } from '../Icon';
import { ColorPips } from './DeckTile';
import { DeckBuilder, type PlayMode } from './DeckBuilder';
import { Frame } from './Frame';
import { DecklistFormats } from './DecklistFormats';

type Starting = null | 'paste';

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
  const [open, setOpen] = useState<BuildDeck | null>(null);
  const [starting, setStarting] = useState<Starting>(null);
  const [pasted, setPasted] = useState('');
  const [confirmDelete, setConfirmDelete] = useState<string | null>(null);
  const [saveFailed, setSaveFailed] = useState(false);

  const dirty = !!open && hasUnsavedDeckChanges(open, decks.find((d) => d.id === open.id));

  useEffect(() => {
    if (!dirty) return;
    const warn = (event: BeforeUnloadEvent) => {
      event.preventDefault();
      event.returnValue = '';
    };
    window.addEventListener('beforeunload', warn);
    return () => window.removeEventListener('beforeunload', warn);
  }, [dirty]);

  useEffect(() => {
    onArt?.(open ? heroOf(open) : undefined);
  }, [onArt, open]);

  const put = useCallback((deck: BuildDeck) => setOpen(deck), []);

  const persist = (next: BuildDeck[]) => {
    if (!saveCustomDecks(next)) {
      setSaveFailed(true);
      return false;
    }
    setDecks(next);
    setSaveFailed(false);
    return true;
  };

  const save = () => {
    if (open && open.commanders.length > 0) persist(upsertDeck(decks, open));
  };

  const confirm = useConfirmation();
  const close = async () => {
    if (dirty && !await confirm({ title: tr("Descartar alterações?"), message: tr("Há alterações não salvas. Sair e descartar essas alterações?"), confirmLabel: tr("Descartar alterações"), destructive: true })) return;
    setOpen(null);
    setSaveFailed(false);
  };

  const create = (deck: BuildDeck) => {
    put(deck);
    setSaveFailed(false);
    setStarting(null);
    setPasted('');
  };

  const fromPaste = () => {
    const parsed = fromDecklistText(pasted);
    if (parsed.cards.length + parsed.commanders.length === 0) return;
    const base = emptyDeck(newDeckId(), Date.now());
    create({ ...base, ...parsed, name: parsed.commanders[0]?.name ?? tr("Lista colada") });
  };

  const sorted = useMemo(() => [...decks].sort((a, b) => b.updatedAt - a.updatedAt), [decks]);

  const play = async (deck: BuildDeck, mode: PlayMode) => {
    if (deck.commanders.length === 0) return { error: tr("Escolha um comandante para salvar ou jogar Goldfish.") };
    if (dirty && !await confirm({ title: tr("Jogar sem salvar?"), message: tr("Há alterações não salvas. Iniciar Goldfish sem salvar?"), confirmLabel: tr("Jogar sem salvar") })) return null;
    const res = await resolveDeckOnEdge(toDecklistText(deck));
    if (!res.ok) return { error: res.error, ...(res.missing ? { missing: res.missing } : {}) };
    onPlay({ ...res.deck, name: deck.name }, mode);
    return null;
  };

  if (open) {
    return (
      <Frame
        width="wide"
        className="workshop workshop--editing"
        onBack={close}
        title={
          <input
            className="workshop__name"
            value={open.name}
            onChange={(e) => put({ ...open, name: e.target.value, updatedAt: Date.now() })}
            aria-label={tr("Nome do deck")}
          />
        }
      >
        <DeckBuilder deck={open} onChange={put} onSave={save} dirty={dirty} saveFailed={saveFailed} onPlay={play} />
      </Frame>
    );
  }

  return (
    <Frame width="wide" className="workshop" onBack={onBack} title={tr("Oficina")} subtitle={tr("Monte decks com busca no Scryfall. Os decks ficam salvos apenas neste navegador e neste dispositivo.")}>
      {saveFailed ? <p role="alert">{tr("Não deu para salvar neste navegador: o deck vive só até fechar a aba.")}</p> : null}
      <div className="workshop__start">
        <button type="button" className="btn-hero btn-hero--sm" onClick={() => create(emptyDeck(newDeckId(), Date.now()))}>
          <Icon icon={Plus} size={14} />{tr("Novo deck")}</button>
        <button type="button" className={`btn-ghost${starting === 'paste' ? ' btn--picked' : ''}`} onClick={() => setStarting(starting === 'paste' ? null : 'paste')}>
          <Icon icon={ClipboardPaste} size={14} />{tr("Colar lista")}</button>
      </div>

      {starting === 'paste' ? (
        <div className="workshop__paste">
          <textarea
            value={pasted}
            onChange={(e) => setPasted(e.target.value)}
            rows={10}
            spellCheck={false}
            placeholder={tr("1 Nome do comandante\n\n1 Sol Ring\n35 Island")}
            autoFocus
          />
          <DecklistFormats />
          <button type="button" className="btn-hero btn-hero--sm" disabled={!pasted.trim()} onClick={fromPaste}>{tr("Abrir na Oficina")}</button>
        </div>
      ) : null}

      {sorted.length === 0 ? (
        <p className="workshop__empty">{tr("Nenhum deck ainda. Comece um novo ou cole uma lista do Moxfield.")}</p>
      ) : (
        <ul className="workshop__decks">
          {sorted.map((d) => {
            const size = deckSize(d);
            const hero = heroOf(d);
            return (
              <li key={d.id} className="workshop__deck" onMouseEnter={() => onArt?.(hero)}>
                <button type="button" className="workshop__open" onClick={() => { setOpen(d); setSaveFailed(false); }}>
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
                      persist(decks.filter((x) => x.id !== d.id));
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
