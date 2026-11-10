import { tr } from './i18n';
import { useConfirmation } from './ui/Confirmation';
import { useCallback, useEffect, useState, useSyncExternalStore } from 'react';
import type { Seat } from '@mtg-runner/engine';
import { useTable, type TableSource } from './game/useTable';
import type { LobbyReturn } from './game/goldfish';
import { useRemoteArt } from './game/remoteArt';
import { artVersion, subscribeArt } from './game/artRegistry';
import type { Pending } from './game/animationQueue';
import type { ReportKind } from './game/bugReport';
import { fetchChangelog, markSeen, seenVersion, unseenEntries, type ChangelogEntry } from './game/changelog';
import { Table } from './ui/Table';
import type { InspectedCard } from './ui/Board';
import { usePrompt } from './ui/usePrompt';
import { Controls, type TableVista } from './ui/Controls';
import { GodPanel } from './ui/Inspector';
import { Lobby } from './ui/Lobby';
import { ManualPanel } from './ui/ManualPanel';
import { TokenDialog, type TokenDialogOpen } from './ui/TokenDialog';
import { newMacroId, type Macro } from './game/keyPrefs';
import { tokenMacro } from './ui/MacroEditor';
import { useDeckCounters, useDeckEmblems, useDeckTokens } from './game/deckTokens';
import { HelpPanel } from './ui/HelpPanel';
import { SettingsPanel } from './ui/SettingsPanel';
import { ReportBug } from './ui/ReportBug';
import { Changelog } from './ui/Changelog';
import { clockwiseOpponents } from './game/seatOrder';
import { BUNDLES } from './game/setup';
import { deckCard } from './game/deckGallery';
import { useMediaQuery } from './ui/useMediaQuery';
import { OnboardingInvite, TrainingGuide } from './ui/Onboarding';
import { dismissOnboarding, onboardingDismissed, type CourseId } from './game/onboarding';
import { buildClientInvite, clearLocationInvite, parseLocationInvite, saveClaimedSeat } from './game/onlineInvite';
import { requestNextGame, seatOfGameUrl } from './game/nextGame';
import { useLanguage } from './i18n';
import { installTurnAudioUnlock } from './game/turnAlerts';
import { getSettings, subscribeSettings, updateSettings } from './game/settings';
import { activePlayerVista } from './ui/vistaKeys';
import { useBetaPresence } from './game/betaHonors';

/** matches the sidebar-drawer breakpoint in styles.css */
const NARROW = '(max-width: 1200px)';

function reviewingOwnHand(pending: Pending, youSeat: Seat): boolean {
  return !!pending && (pending.kind === 'mulligan' || pending.kind === 'bottom') && pending.seat === youSeat;
}

export function App() {
  useBetaPresence();
  const confirm = useConfirmation();
  useEffect(installTurnAudioUnlock, []);
  const language = useLanguage();
  useEffect(() => { document.documentElement.lang = language; }, [language]);
  const [tutorialOpen, setTutorialOpen] = useState(() => !onboardingDismissed() && !parseLocationInvite(window.location.href));
  const [tutorialCourse, setTutorialCourse] = useState<CourseId>('mesa');
  const [source, setSource] = useState<TableSource | null>(null);
  // where that table started from in the lobby: leaving it lands back there (the Oficina reopens the deck)
  const [returnTo, setReturnTo] = useState<LobbyReturn | undefined>();
  // Survives setSource(null) (the "sair da partida" path) so a dropped connection's
  // invite URL can pre-fill NetworkJoin instead of making the player retype it (V1.2 passo 4).
  const [lastNetwork, setLastNetwork] = useState<{ url: string; seat: Seat } | null>(null);
  const training = source?.mode === 'solo' && !!source.training;
  const table = useTable(source);
  // Art of decklists other seats pasted (ADR-055) arrives after the first
  // paint, so the table subscribes and repaints when it lands.
  useRemoteArt(source, table.snapshot.view);
  useSyncExternalStore(subscribeArt, artVersion);
  const [inspected, setInspected] = useState<InspectedCard | null>(null);
  const { node, interaction, yourMove, dockStartsOpen } = usePrompt(table, setInspected);
  const [manual, setManual] = useState(false);
  // the token window's "Guardar como macro" opens the kit straight into the macro editor
  const [macroDraft, setMacroDraft] = useState<Macro | undefined>(undefined);
  const closeManual = useCallback(() => {
    setManual(false);
    setMacroDraft(undefined);
  }, []);
  const [tokens, setTokens] = useState<TokenDialogOpen | null>(null);
  const closeTokens = useCallback(() => setTokens(null), []);
  const deckTokens = useDeckTokens(source);
  const deckEmblems = useDeckEmblems(source);
  const deckCounters = useDeckCounters(source);
  const [help, setHelp] = useState(false);
  const closeHelp = useCallback(() => setHelp(false), []);
  const [settingsOpen, setSettingsOpen] = useState(false);
  const closeSettings = useCallback(() => setSettingsOpen(false), []);
  const closeAside = useCallback(() => setAsideOpen(false), []);
  // under 1200px the sidebar is a drawer over the board (Table.tsx): it starts shut there
  const asideDrawer = useMediaQuery(NARROW);
  const [asideOpen, setAsideOpen] = useState(() => !asideDrawer);
  useEffect(() => setAsideOpen(!asideDrawer), [asideDrawer]);
  const [vista, setVista] = useState<TableVista>({ kind: 'mesa' });
  const { followActivePlayer } = useSyncExternalStore(subscribeSettings, getSettings);
  const [reportOpen, setReportOpen] = useState(false);
  const [reportWhat, setReportWhat] = useState('');
  const [reportKind, setReportKind] = useState<ReportKind>('bug');
  const [newsEntries, setNewsEntries] = useState<ChangelogEntry[]>([]);
  const view = table.snapshot.view;
  const pending = table.snapshot.pending;
  // Opening-hand review must zoom on first paint of the deal, not after the
  // AnimationQueue drains — `pending` is gated, `nextPending` is not.
  const handReview = reviewingOwnHand(table.snapshot.nextPending, table.youSeat);
  const boardVista: TableVista = handReview ? { kind: 'you' } : vista;

  // Follow only when the turn changes (or the preference is enabled), so a
  // manual vista remains usable throughout the current turn.
  const activeSeat = view?.turn.active;
  const turnNumber = view?.turn.number;
  const gameOver = !!view?.over;
  useEffect(() => {
    const next = activePlayerVista(followActivePlayer, view, table.youSeat);
    if (source && next) setVista(next);
  }, [followActivePlayer, activeSeat, turnNumber, gameOver, table.youSeat, source]);

  // Combat normally opens the table; following the active player keeps focus.
  useEffect(() => {
    if (!followActivePlayer && pending && (pending.kind === 'attackers' || pending.kind === 'blockers')) {
      setVista({ kind: 'mesa' });
    }
  }, [pending, followActivePlayer]);

  useEffect(() => {
    let cancelled = false;
    setNewsEntries([]);
    fetchChangelog().then((entries) => {
      if (cancelled) return;
      const unseen = unseenEntries(entries, seenVersion());
      if (unseen.length > 0) setNewsEntries(unseen);
    });
    return () => {
      cancelled = true;
    };
  }, []);

  const closeNews = () => {
    if (newsEntries[0]) markSeen(newsEntries[0].version);
    setNewsEntries([]);
  };

  const chooseSource = (s: TableSource, from?: LobbyReturn) => {
    setTutorialOpen(false);
    setReturnTo(from);
    if (s.mode === 'network') setLastNetwork({ url: s.url, seat: s.seat });
    setSource(s);
    setVista({ kind: 'mesa' });
    setAsideOpen(!asideDrawer);
    setManual(false);
    setHelp(false);
  };

  const leaveTable = () => {
    // the room stays in the URL during a game (a reload rejoins it); leaving drops it
    clearLocationInvite();
    setSource(null);
    setManual(false);
    setHelp(false);
    setSettingsOpen(false);
  };
  // "Próxima partida" (polimento 1.10): the room went back to its waiting room —
  // every seat follows it there, its claim saved so the waiting room re-seats it
  // on the lobby seat it started from (a seat link never saved one)
  const nextGame = table.nextGame;
  useEffect(() => {
    if (!nextGame || source?.mode !== 'network') return;
    const mine = seatOfGameUrl(source.url);
    if (mine) saveClaimedSeat(nextGame.roomId, { seat: mine.seat, token: mine.token, url: source.url });
    window.history.replaceState(null, '', buildClientInvite(window.location.origin, window.location.pathname, nextGame.roomId, nextGame.lobbyToken));
    setSource(null);
    setManual(false);
    setHelp(false);
    setSettingsOpen(false);
    setTokens(null);
  }, [nextGame, source]);
  const networkUrl = source?.mode === 'network' ? source.url : null;
  const askNextGame = useCallback(() => requestNextGame(networkUrl ?? ''), [networkUrl]);

  const closeTutorial = () => { dismissOnboarding(); setTutorialOpen(false); };
  const openTutorial = (course: CourseId = 'mesa') => { setManual(false); setHelp(false); setSettingsOpen(false); setTutorialCourse(course); setTutorialOpen(true); };
  const startTutorial = (course: CourseId = tutorialCourse) => {
    closeTutorial();
    chooseSource({ mode: 'solo', yourDeckIndex: 0, training: true, trainingRun: 0, trainingCourse: course });
  };
  /** "Estou aprendendo Magic": the learner mode on, then the turn course */
  const startLearning = () => { updateSettings({ rulesAssistant: true }); startTutorial('turno'); };

  const requestRestart = async () => {
    // a goldfish is a long solo test: one stray click would throw the board away (after the end there is none to lose)
    const message = table.mode === 'network'
      ? tr("Pedir o reinício da mesa?\nMesmos decks, novas mãos. Jogadores conectados e não eliminados precisam aceitar.")
      : source?.mode === 'solo' && source.goldfish && !table.snapshot.view?.over
        ? tr("Reiniciar o Goldfish?\nMesmo deck, nova mão.")
        : null;
    if (message && !await confirm({
      title: tr("Reiniciar partida?"), message,
      confirmLabel: tr("Reiniciar"), destructive: true,
    })) return;
    table.restart();
  };

  const openReport = (opts?: { what?: string; kind?: ReportKind }) => {
    setReportWhat(opts?.what ?? '');
    setReportKind(opts?.kind ?? 'bug');
    setReportOpen(true);
  };

  const toggleManual = useCallback(() => {
    setManual((m) => {
      if (!m) {
        setHelp(false);
        setSettingsOpen(false);
        setTokens(null);
      } else setMacroDraft(undefined);
      return !m;
    });
  }, []);
  // N, the kit's "Nova ficha…" and a card's "Criar ficha…" (polimento 1.4b): the token window takes the kit's place
  const openTokens = useCallback((open: TokenDialogOpen = {}) => {
    setManual(false);
    setMacroDraft(undefined);
    setHelp(false);
    setSettingsOpen(false);
    setTokens(open);
  }, []);
  const toggleTokens = useCallback(() => {
    setTokens((t) => {
      if (t) return null;
      setManual(false);
      setHelp(false);
      setSettingsOpen(false);
      return {};
    });
  }, []);
  const toggleHelp = useCallback(() => {
    setHelp((h) => {
      if (!h) {
        setManual(false);
        setSettingsOpen(false);
      }
      return !h;
    });
  }, []);
  const toggleSettings = useCallback(() => {
    setSettingsOpen((s) => {
      if (!s) {
        setManual(false);
        setHelp(false);
      }
      return !s;
    });
  }, []);

  const report = (
    <ReportBug
      open={reportOpen}
      onClose={() => setReportOpen(false)}
      initialWhat={reportWhat}
      initialKind={reportKind}
      mode={source?.mode ?? null}
      seat={source === null ? null : table.youSeat}
      error={table.error}
      log={table.log}
      seed={table.seed}
      diagnosticLines={table.diagnosticLines}
      nameOf={view ? (seat) => view.players[seat]?.name ?? tr("assento {0}", [seat]) : undefined}
    />
  );

  const news = !tutorialOpen && !training && !settingsOpen && newsEntries.length > 0 && <Changelog entries={newsEntries} onClose={closeNews} />;

  if (source === null) {
    return (
      <>
        <Lobby
          onSource={chooseSource}
          returnTo={returnTo}
          initialNetwork={lastNetwork ?? undefined}
          onReport={openReport}
          onSettings={toggleSettings}
          onHelp={toggleHelp}
        />
        {settingsOpen && <SettingsPanel onClose={closeSettings} onTutorial={openTutorial} />}
        {help && <HelpPanel onClose={closeHelp} onTutorial={() => openTutorial('mesa')} tableMode />}
        {tutorialOpen && <OnboardingInvite inGame={false} course={tutorialCourse} onClose={closeTutorial} onStart={() => startTutorial()} onLearn={startLearning} />}
        {report}
        {news}
      </>
    );
  }

  const bootBundle = source.mode === 'solo' && !training ? (source.customDeck ?? BUNDLES[source.yourDeckIndex]) : undefined;
  const bootArt = bootBundle ? deckCard(bootBundle).heroArt : undefined;

  const opponents = view
    ? clockwiseOpponents(view.players.length, table.youSeat).map((seat) => ({ seat, name: view.players[seat]?.name ?? tr("assento {0}", [seat]) }))
    : [];

  return (
    <div className={training ? 'training-session' : 'app-shell'}>
      {training && <TrainingGuide table={table} course={source.mode === 'solo' ? source.trainingCourse : undefined} onExit={leaveTable} onReset={() => {
        setManual(false); setHelp(false); setSettingsOpen(false);
        setSource(s => s?.mode === 'solo' ? { ...s, trainingRun: (s.trainingRun ?? 0) + 1 } : s);
      }} />}
      <Table
        key={training && source.mode === 'solo' ? `training-${source.trainingRun ?? 0}` : 'game'}
        table={table}
        interaction={interaction}
        prompt={node}
        yourMove={yourMove}
        dockStartsOpen={dockStartsOpen}
        inspected={inspected}
        onHoverCard={setInspected}
        bootArt={bootArt}
        skipIntro={training}
        asideOpen={asideOpen}
        asideDrawer={asideDrawer}
        onCloseAside={closeAside}
        vista={boardVista}
        onVista={setVista}
        onReportError={(msg) => openReport({ what: msg, kind: 'bug' })}
        onToggleManual={toggleManual}
        onToggleTokens={toggleTokens}
        onOpenTokens={openTokens}
        counterSuggestions={deckCounters}
        onToggleHelp={toggleHelp}
        onLeave={leaveTable}
        onRestart={requestRestart}
        onNextGame={networkUrl ? askNextGame : undefined}
        controls={
          <Controls
            table={table}
            onLeave={leaveTable}
            onRestart={requestRestart}
            onReport={() => openReport()}
            manual={manual}
            onToggleManual={toggleManual}
            help={help}
            onToggleHelp={toggleHelp}
            settingsOpen={settingsOpen}
            onToggleSettings={toggleSettings}
            asideOpen={asideOpen}
            onToggleAside={() => setAsideOpen((o) => !o)}
            vista={boardVista}
            onVista={setVista}
            opponents={opponents}
          />
        }
        aside={view && <GodPanel view={view} />}
      />
      {manual && view && (
        <ManualPanel table={table} view={view} deckTokens={deckTokens} deckEmblems={deckEmblems} editMacro={macroDraft} onClose={closeManual} onNewToken={() => openTokens()} />
      )}
      {tokens && view?.players[table.youSeat]?.manualAllowed && (
        <TokenDialog
          key={tokens.fromCard ?? 'kit'}
          table={table}
          view={view}
          deckTokens={deckTokens}
          deckEmblems={deckEmblems}
          open={tokens}
          onClose={closeTokens}
          onSaveAsMacro={view.play === 'table' ? (token, count) => {
            closeTokens();
            setMacroDraft(tokenMacro(newMacroId(), token, count));
            setManual(true);
          } : undefined}
        />
      )}
      {help && <HelpPanel onClose={closeHelp} onTutorial={() => openTutorial('mesa')} tableMode={view?.play === 'table'} />}
      {settingsOpen && <SettingsPanel onClose={closeSettings} onTutorial={openTutorial} />}
      {tutorialOpen && <OnboardingInvite inGame course={tutorialCourse} onClose={closeTutorial} onStart={() => startTutorial()} />}
      {report}
      {news}
    </div>
  );
}
