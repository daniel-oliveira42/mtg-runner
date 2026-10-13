import { tr } from '../i18n';
/**
 * Front door: play solo (the deck gallery), connect to a friend's room
 * online (V1.2 passo 3c-ii), or build a deck in the workshop (Oficina) —
 * every path to a game ends in a TableSource for
 * useTable.ts, which doesn't care which one got it there.
 *
 * One Backdrop stays mounted across the screens so moving between them
 * swaps the panel, not the stage. With nothing else to show, the stage cycles
 * through the commanders of the decks in the box; a screen that has a deck in
 * focus (the picker's selection, your pick in the waiting room) takes it over
 * through `onArt`.
 */
import { AnimatePresence, motion } from 'motion/react';
import { useCallback, useEffect, useMemo, useState } from 'react';
import { CircleHelp, Globe, Hammer, MessageSquareText, Settings, User } from 'lucide-react';
import type { PlayMode, Seat } from '@mtg-runner/engine';
import { parseLocationInvite } from '../game/onlineInvite';
import { BUNDLES, deckOptions } from '../game/setup';
import type { TableSource } from '../game/useTable';
import type { ReportKind } from '../game/bugReport';
import { APP_VERSION } from '../game/bugReport';
import { displayVersion } from '../game/changelog';
import { deckCard } from '../game/deckGallery';
import { pickQuip } from '../game/quips';
import { DeckPicker } from './DeckPicker';
import { NetworkJoin } from './NetworkJoin';
import { OnlineModePicker } from './OnlineModePicker';
import { loadPlayModeChoice, savePlayModeChoice } from './PlayModePicker';
import { Icon } from './Icon';
import { Backdrop } from './frontdoor/Backdrop';
import { useFx } from './frontdoor/useFx';
import { Workshop } from './frontdoor/Workshop';

type Screen = 'choose' | 'solo' | 'online-mode' | 'network' | 'workshop';

const CYCLE_MS = 8000;

/** The commanders in the box, one after another, for a stage nobody has claimed. */
function useCyclingArt(enabled: boolean): string | undefined {
  const heroes = useMemo(() => BUNDLES.map((b) => deckCard(b).heroArt).filter((a): a is string => !!a), []);
  const [i, setI] = useState(() => (heroes.length ? Math.floor(Math.random() * heroes.length) : 0));
  useEffect(() => {
    if (!enabled || heroes.length < 2) return;
    const t = setInterval(() => setI((n) => (n + 1) % heroes.length), CYCLE_MS);
    return () => clearInterval(t);
  }, [enabled, heroes.length]);
  return heroes[i];
}

export function Lobby({
  onSource,
  initialNetwork,
  onReport,
  onSettings,
  onHelp,
  skipInvite,
}: {
  onSource: (source: TableSource) => void;
  /** last invite URL+seat this client used (V1.2 passo 4) — lets a rejoin skip retyping it */
  initialNetwork?: { url: string; seat: Seat };
  onReport: (opts?: { what?: string; kind?: ReportKind }) => void;
  onSettings?: () => void;
  onHelp?: () => void;
  /** leaving a table must not auto-rejoin via `?room=&lobby=` still in the URL */
  skipInvite?: boolean;
}) {
  const fx = useFx();
  const [invite, setInvite] = useState(() => (typeof window === 'undefined' ? null : parseLocationInvite(window.location.href)));
  const [screen, setScreen] = useState<Screen>(invite && !skipInvite ? 'network' : 'choose');
  const [play, setPlay] = useState<PlayMode>(loadPlayModeChoice);
  const [quip] = useState(pickQuip);
  const [claimedArt, setClaimedArt] = useState<string | undefined>();
  const cycling = useCyclingArt(fx.level !== 'off' && !claimedArt);
  const onArt = useCallback((art: string | undefined) => setClaimedArt(art), []);
  const go = (next: Screen) => {
    setClaimedArt(undefined);
    setScreen(next);
  };

  const d = fx.dur(0.32);
  const still = fx.level === 'off';

  return (
    <Backdrop art={claimedArt ?? cycling} className="lobby">
      <div className="lobby__corner">
        {onHelp && <button type="button" className="btn-ghost lobby__icon" onClick={onHelp} title={tr('Ajuda')} aria-label={tr('Ajuda')}><Icon icon={CircleHelp} size={16} /></button>}
        {onSettings ? (
          <button type="button" className="btn-ghost lobby__icon" onClick={onSettings} title={tr("Configurações")}>
            <Icon icon={Settings} size={16} />
          </button>
        ) : null}
        <span className="lobby__version">{displayVersion(APP_VERSION)}</span>
      </div>
      <AnimatePresence mode="wait" initial={false}>
        <motion.div
          key={screen}
          className="lobby__screen"
          initial={still ? false : { opacity: 0, scale: 0.98 }}
          animate={{ opacity: 1, scale: 1 }}
          exit={still ? { opacity: 0, transition: { duration: 0 } } : { opacity: 0, scale: 1.015 }}
          transition={{ duration: d, ease: 'easeOut' }}
        >
          {screen === 'solo' ? (
            <DeckPicker
              options={deckOptions()}
              onPick={(yourDeckIndex, firstPlayer, seed) => onSource({ mode: 'solo', yourDeckIndex, firstPlayer, seed })}
              onGoldfish={(yourDeckIndex, seed) => onSource({ mode: 'solo', yourDeckIndex, seed, goldfish: true })}
              onBack={() => go('choose')}
              onArt={onArt}
            />
          ) : screen === 'workshop' ? (
            <Workshop
              onBack={() => go('choose')}
              onPlay={(customDeck, mode) => onSource({ mode: 'solo', yourDeckIndex: -1, customDeck, goldfish: mode === 'goldfish' })}
              onArt={onArt}
            />
          ) : screen === 'online-mode' ? (
            <OnlineModePicker
              onBack={() => go('choose')}
              initialInvite={initialNetwork?.url}
              onInvite={(parsed) => {
                if (parsed.kind === 'seat') {
                  onSource({ mode: 'network', url: parsed.url, seat: parsed.seat });
                } else {
                  setInvite(parsed);
                  go('network');
                }
              }}
              onPick={(choice) => {
                setInvite(null);
                setPlay(choice);
                savePlayModeChoice(choice);
                go('network');
              }}
            />
          ) : screen === 'network' ? (
            <NetworkJoin
              onJoin={onSource}
              onBack={() => go('online-mode')}
              initialPlay={play}
              initial={initialNetwork}
              initialInvite={invite}
              onArt={onArt}
            />
          ) : (
            <div className="landing">
              <h1 className="landing__brand">{tr("Mesão")}</h1>
              <p className="landing__quip">“{tr(quip)}”</p>
              <div className="landing__actions">
                <button type="button" className="landing__cta" onClick={() => go('solo')}>
                  <span className="landing__cta-icon">
                    <Icon icon={User} size={22} />
                  </span>
                  <span className="landing__cta-text">
                    <strong>{tr("Jogar sozinho")}</strong>
                    <span>{tr("você e três bots")}</span>
                  </span>
                </button>
                <button type="button" className="landing__cta" onClick={() => go('online-mode')}>
                  <span className="landing__cta-icon">
                    <Icon icon={Globe} size={22} />
                  </span>
                  <span className="landing__cta-text">
                    <strong>{tr("Jogar online")}</strong>
                    <span>{tr("crie uma sala ou entre com convite")}</span>
                  </span>
                </button>
                <button type="button" className="landing__cta" onClick={() => go('workshop')}>
                  <span className="landing__cta-icon">
                    <Icon icon={Hammer} size={22} />
                  </span>
                  <span className="landing__cta-text">
                    <strong>{tr("Oficina")}</strong>
                    <span>{tr("monte e teste seus decks (goldfish)")}</span>
                  </span>
                </button>
              </div>
              <button type="button" className="btn-ghost landing__feedback" onClick={() => onReport({ kind: 'sugestão' })}>
                <Icon icon={MessageSquareText} size={14} />{tr("Enviar feedback")}</button>
            </div>
          )}
        </motion.div>
      </AnimatePresence>
    </Backdrop>
  );
}
