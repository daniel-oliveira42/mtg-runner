import { tr } from '../i18n';
/**
 * The solo deck gallery: pick which deck YOU play before a match exists. Bots
 * get whatever is left of the pool, assigned by `assignBotDecks` once a seed
 * exists (see `useTable`). A tile selects; "Jogar" commits the deck, the
 * optional seed and who starts (ADR-051) together. The last deck played comes
 * back selected. "Goldfish" takes the same deck and seed through
 * `prepareGoldfish`, the door the Oficina uses too — alone, no bots, no
 * first-player rule.
 */
import { useEffect, useMemo, useState } from 'react';
import { Eye, Play, SlidersHorizontal } from 'lucide-react';
import type { StartingPlayerRule } from '@mtg-runner/engine';
import { BUNDLES, hasRealDecks, type DeckOption } from '../game/setup';
import { deckCard, manaCurve, type DeckCard } from '../game/deckGallery';
import { warmCommanders } from '../game/artWarmup';
import { FirstPlayerPicker, loadFirstPlayerChoice, saveFirstPlayerChoice } from './FirstPlayerPicker';
import { parseSeedInput, SeedField } from './SeedField';
import { GoldfishButton } from './GoldfishButton';
import { prepareGoldfish, type LobbyReturn } from '../game/goldfish';
import type { TableSource } from '../game/useTable';
import { Icon } from './Icon';
import { Frame } from './frontdoor/Frame';
import { ColorPips, DeckTile } from './frontdoor/DeckTile';
import { DeckViewer, ManaCurve } from './frontdoor/DeckViewer';
import type { DeckBundle } from '../game/deck';

const LAST_DECK_KEY = 'mtg-runner.lastDeck';

/** indexed like `deckOptions()` — empty when the build fell back to fixtures */
const GALLERY_BUNDLES: readonly DeckBundle[] = hasRealDecks ? BUNDLES : [];

function loadLastDeck(count: number): number {
  try {
    const n = Number(localStorage.getItem(LAST_DECK_KEY));
    return Number.isInteger(n) && n >= 0 && n < count ? n : 0;
  } catch {
    return 0;
  }
}

function saveLastDeck(index: number): void {
  try {
    localStorage.setItem(LAST_DECK_KEY, String(index));
  } catch {
    // private window / storage disabled — the gallery just starts on the first deck
  }
}

/** Fixture decks (no bundles in the build) have no art and no commander — still a tile. */
function cardFor(opt: DeckOption, bundle: DeckBundle | undefined): DeckCard {
  if (bundle) return deckCard(bundle);
  return { name: opt.name, commanderNames: [], colorIdentity: [], stats: opt.stats ?? { total: 0, distinct: 0, scripted: 0, unscripted: 0 } };
}

export function DeckPicker({
  options,
  onPick,
  onGoldfish,
  onBack,
  onArt,
}: {
  options: DeckOption[];
  onPick: (index: number, firstPlayer: StartingPlayerRule, seed?: number) => void;
  /** you alone at the hand-played table (`play: 'table'`), to test the deck */
  onGoldfish?: (source: TableSource, returnTo: LobbyReturn) => void;
  onBack: () => void;
  /** the stage behind the gallery follows the deck in focus */
  onArt?: (art: string | undefined) => void;
}) {
  const [firstPlayer, setFirstPlayer] = useState<StartingPlayerRule>(loadFirstPlayerChoice);
  const [seedText, setSeedText] = useState('');
  const [seedError, setSeedError] = useState<string | null>(null);
  const [selected, setSelected] = useState(() => loadLastDeck(options.length));
  const [hovered, setHovered] = useState<number | null>(null);
  const [viewing, setViewing] = useState<number | null>(null);
  const bundles = GALLERY_BUNDLES;
  const cards = useMemo(() => options.map((opt) => cardFor(opt, bundles[opt.index])), [options, bundles]);

  const pickFirstPlayer = (choice: StartingPlayerRule) => {
    setFirstPlayer(choice);
    saveFirstPlayerChoice(choice);
  };
  const commit = async (index: number, goldfish = false) => {
    const seed = parseSeedInput(seedText);
    if (seed === 'invalid') {
      setSeedError(tr("Use só números, ou deixe vazia."));
      return;
    }
    setSeedError(null);
    saveLastDeck(index);
    if (!goldfish || !onGoldfish) return onPick(index, firstPlayer, seed);
    const start = await prepareGoldfish({ kind: 'catalog', index }, seed);
    if (start.ok) onGoldfish(start.source, start.returnTo);
  };

  const focus = hovered ?? selected;
  useEffect(() => warmCommanders(bundles), [bundles]);
  useEffect(() => {
    onArt?.(cards[focus]?.heroArt);
  }, [focus, cards, onArt]);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (viewing !== null) return;
      const target = e.target as HTMLElement | null;
      if (target?.closest('input, textarea, select')) return;
      const step = e.key === 'ArrowRight' || e.key === 'ArrowDown' ? 1 : e.key === 'ArrowLeft' || e.key === 'ArrowUp' ? -1 : 0;
      if (step) {
        e.preventDefault();
        setHovered(null);
        setSelected((s) => (s + step + options.length) % options.length);
      } else if (e.key === 'Enter' && !target?.closest('button, summary, a')) {
        // a focused control keeps Enter (it opens "Opções", it selects a tile) — only a bare Enter plays
        e.preventDefault();
        commit(options[selected]!.index);
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  });

  const chosen = cards[selected];
  const chosenBundle = bundles[options[selected]?.index ?? -1];
  const viewingBundle = viewing === null ? undefined : bundles[viewing];

  return (
    <Frame title={tr("Escolha seu deck")} subtitle={tr("Jogar enfrenta três bots com os decks que sobram; Goldfish é só você e o deck")} onBack={onBack} width="wide">
      {chosen ? (
        <div className="deckhero">
          <div className="deckhero__art" style={chosen.heroArt ? { backgroundImage: `url("${chosen.heroArt}")` } : undefined} />
          <div className="deckhero__body">
            <span className="deckhero__eyebrow">{tr("Seu comandante")}</span>
            <h2 className="deckhero__name">{chosen.name}</h2>
            <div className="deckhero__facts">
              <ColorPips colors={chosen.colorIdentity} />
              <span>{tr("{0} cartas", [chosen.stats.total])}</span>
            </div>
          </div>
          {chosenBundle ? (
            <div className="deckhero__curve">
              <ManaCurve curve={manaCurve(chosenBundle)} compact />
            </div>
          ) : null}
          <div className="deckhero__actions">
            {chosenBundle ? (
              <button type="button" className="btn-ghost" onClick={() => setViewing(options[selected]!.index)}>
                <Icon icon={Eye} size={14} />{tr("Ver deck")}</button>
            ) : null}
            {onGoldfish ? <GoldfishButton onStart={() => commit(options[selected]!.index, true)} /> : null}
            <button type="button" className="btn-hero" onClick={() => commit(options[selected]!.index)}>
              <Icon icon={Play} size={16} />{tr("Jogar")}</button>
          </div>
        </div>
      ) : null}

      <div className="deckgallery">
        {options.map((opt, i) => (
          <DeckTile
            key={opt.index}
            card={cards[i]!}
            hue={0}
            selected={i === selected}
            onSelect={() => setSelected(i)}
            onHover={(on) => setHovered(on ? i : null)}
            onView={bundles[opt.index] ? () => setViewing(opt.index) : undefined}
            scripted={false}
          />
        ))}
      </div>

      <details className="matchopts">
        <summary>
          <Icon icon={SlidersHorizontal} size={14} />{tr("Opções da partida")}<span className="matchopts__peek">
            {firstPlayer === 'd20' ? tr("d20 decide quem começa") : tr("o app sorteia quem começa")}
            {seedText.trim() ? ` · seed ${seedText.trim()}` : ''}
          </span>
        </summary>
        <div className="matchopts__body">
          <FirstPlayerPicker value={firstPlayer} onChange={pickFirstPlayer} />
          <SeedField
            value={seedText}
            error={seedError}
            onChange={(raw) => {
              setSeedText(raw);
              setSeedError(null);
            }}
          />
        </div>
      </details>
      {seedError ? <p className="banner banner--error">{seedError}</p> : null}

      {viewingBundle ? <DeckViewer bundle={viewingBundle} onClose={() => setViewing(null)} /> : null}
    </Frame>
  );
}
