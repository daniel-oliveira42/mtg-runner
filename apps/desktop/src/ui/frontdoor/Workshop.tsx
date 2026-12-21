import { tr } from '../../i18n';
import { useConfirmation } from '../Confirmation';
/**
 * Oficina: the decks this browser has built, and the way into editing one.
 * A deck starts empty, from a pasted list or from an Archidekt/Moxfield link.
 * Edits stay in a draft until the player explicitly saves to localStorage.
 */
import { useCallback, useEffect, useMemo, useState } from 'react';
import { ClipboardPaste, Pencil, Plus, Trash2 } from 'lucide-react';
import { buildDeckCard, commanderIdentity, deckSize, emptyDeck, fromDecklistText, COMMANDER_DECK_SIZE, type BuildDeck } from '../../game/deckBuild';
import { expandDeckLink } from '../../game/deckImport';
import { prepareGoldfish, type LobbyReturn } from '../../game/goldfish';
import type { TableSource } from '../../game/useTable';
import { hasUnsavedDeckChanges, loadCustomDecks, newDeckId, saveCustomDecks, upsertDeck } from '../../game/customDecks';
import { Icon } from '../Icon';
import { ColorPips } from './DeckTile';
import { DeckBuilder } from './DeckBuilder';
import { Frame } from './Frame';
import { DecklistFormats } from './DecklistFormats';

type Starting = null | 'paste';

const heroOf = (deck: BuildDeck): string | undefined => buildDeckCard(deck).heroArt;

export function Workshop({
  onBack,
  onStart,
  onArt,
  reopen,
}: {
  onBack: () => void;
  onStart: (source: TableSource, returnTo: LobbyReturn) => void;
  onArt?: (art: string | undefined) => void;
  /** the deck that was in the editor when its goldfish began — back in the editor, draft and all */
  reopen?: BuildDeck;
}) {
  const [decks, setDecks] = useState<BuildDeck[]>(() => loadCustomDecks());
  const [open, setOpen] = useState<BuildDeck | null>(reopen ?? null);
  const [starting, setStarting] = useState<Starting>(null);
  const [pasted, setPasted] = useState('');
  const [importing, setImporting] = useState(false);
  const [importError, setImportError] = useState<string | null>(null);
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
    setImportError(null);
  };

  const fromPaste = async () => {
    setImporting(true);
    setImportError(null);
    const expanded = await expandDeckLink(pasted);
    setImporting(false);
    if (!expanded.ok) {
      setImportError(expanded.error);
      return;
    }
    const parsed = fromDecklistText(expanded.decklistText);
    if (parsed.cards.length + parsed.commanders.length === 0) {
      if (expanded.fromLink) setImportError(tr("O deck do link está vazio."));
      return;
    }
    const base = emptyDeck(newDeckId(), Date.now());
    create({ ...base, ...parsed, name: expanded.name ?? parsed.commanders[0]?.name ?? tr("Lista colada") });
  };

  const sorted = useMemo(() => [...decks].sort((a, b) => b.updatedAt - a.updatedAt), [decks]);

  const goldfish = async (deck: BuildDeck) => {
    const start = await prepareGoldfish({ kind: 'workshop', deck });
    if (!start.ok) return { error: start.error, ...(start.missing ? { missing: start.missing } : {}) };
    onStart(start.source, start.returnTo);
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
        <DeckBuilder deck={open} onChange={put} onSave={save} dirty={dirty} saveFailed={saveFailed} onGoldfish={goldfish} />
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
            onChange={(e) => { setPasted(e.target.value); setImportError(null); }}
            rows={10}
            spellCheck={false}
            placeholder={tr("1 Nome do comandante\n\n1 Sol Ring\n35 Island")}
            autoFocus
          />
          <DecklistFormats />
          {importError ? <p className="banner banner--error" role="alert">{importError}</p> : null}
          <button type="button" className="btn-hero btn-hero--sm" disabled={!pasted.trim() || importing} onClick={() => void fromPaste()}>
            {importing ? tr("Importando…") : tr("Abrir na Oficina")}</button>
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
