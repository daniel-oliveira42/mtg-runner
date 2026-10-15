import { tr } from '../i18n';
/**
 * Topbar controls, in segments: how you play (hold priority, always pass on
 * someone else's turn, the F6 pass-the-turn as a button), the table (⚡ kit, vista, sidebar), then help,
 * settings and the `⋯` menu for rare/session actions. Vista and `⋯` are
 * popovers (Popover.tsx): one open at a time, Escape or a click outside
 * closes them. Vista/painel state comes from App so Table owns the layout.
 */
import { useEffect, useState, useSyncExternalStore } from 'react';
import {
  CircleHelp,
  ChevronDown,
  Ellipsis,
  Eye,
  FastForward,
  Flag,
  LayoutGrid,
  LayoutPanelTop,
  LogOut,
  MessageSquareWarning,
  PanelRight,
  Pause,
  Repeat,
  RotateCcw,
  Settings,
  SkipForward,
  Undo2,
  Zap,
  X,
  type LucideIcon,
} from 'lucide-react';
import type { Seat } from '@mtg-runner/engine';
import type { Table } from '../game/useTable';
import { canArmPassTurn, SKIP_AHEAD_OPTIONS } from '../game/autoPass';
import { myUndoAnchor, summarizeUndo } from '../game/undo';
import { Icon } from './Icon';
import { MenuGroup, MenuItem } from './Menu';
import { PopoverPanel, usePopover } from './Popover';
import { getSettings, subscribeSettings, updateSettings, type ThreeSeatLayout } from '../game/settings';
import { canUseTriptych } from '../game/seatOrder';

const SPEEDS = [0.5, 1, 2, 4];

export type TableVista = { kind: 'mesa' } | { kind: 'you' } | { kind: 'focus'; seat: Seat };

function ToolButton({
  icon,
  on,
  label,
  title,
  onClick,
  expanded,
  disabled,
  tutorialTarget,
}: {
  icon: LucideIcon;
  on?: boolean;
  label: string;
  title: string;
  onClick: () => void;
  expanded?: boolean;
  disabled?: boolean;
  tutorialTarget?: string;
}) {
  return (
    <button
      type="button"
      data-tutorial={tutorialTarget}
      className={`btn-icon${on ? ' is-on' : ''}`}
      title={title}
      aria-label={label}
      aria-pressed={expanded === undefined ? on : undefined}
      aria-expanded={expanded}
      disabled={disabled}
      onClick={onClick}
    >
      <Icon icon={icon} size={16} />
    </button>
  );
}

export function Controls({
  table,
  onLeave,
  onRestart,
  onReport,
  manual,
  onToggleManual,
  help,
  onToggleHelp,
  settingsOpen,
  onToggleSettings,
  asideOpen,
  onToggleAside,
  vista,
  onVista,
  opponents,
}: {
  table: Table;
  onLeave: () => void;
  onRestart: () => void;
  onReport: () => void;
  manual: boolean;
  onToggleManual: () => void;
  help: boolean;
  onToggleHelp: () => void;
  settingsOpen: boolean;
  onToggleSettings: () => void;
  asideOpen: boolean;
  onToggleAside: () => void;
  vista: TableVista;
  onVista: (v: TableVista) => void;
  opponents: { seat: Seat; name: string }[];
}) {
  const { viewer, holdPriority, yieldOthers, speed, snapshot, youSeat, mode } = table;
  const god = viewer === 'god';
  const over = !!snapshot.view?.over;
  const isNetwork = mode === 'network';
  const vistaPop = usePopover();
  const morePop = usePopover();
  const autoPassPop = usePopover();
  // the hand-played table: no priority to hold or yield, and only the active seat passes the turn
  const tableMode = snapshot.view?.play === 'table';
  const canPassTableTurn = tableMode && !over && table.connected && snapshot.view!.turn.number > 0 && snapshot.view!.turn.active === youSeat;
  const canAdvance = !over && table.connected && canArmPassTurn(snapshot.pending, youSeat);
  const advancing = table.passTurn || table.skipAhead !== null;
  const advanceLabel = table.passTurn ? tr("Passe geral (F6)") : SKIP_AHEAD_OPTIONS.find((o) => o.mode === table.skipAhead)?.label;
  // undo: your newest point this turn; the tooltip names it from your own log
  const undoTo = myUndoAnchor(table.anchors, youSeat);
  const undo = undoTo ? summarizeUndo(table.undoFacts(undoTo.seq), youSeat) : null;
  const undoBlocked = god || over || !table.connected || !!snapshot.view?.players[youSeat]?.lost;
  const undoTitle = snapshot.view?.players[youSeat]?.lost
    ? tr("Quem saiu da partida não desfaz.")
    : table.rewindRequest ? tr("Há um pedido de desfazer esperando resposta")
    : !undo ? tr("Nada seu para desfazer neste turno")
    : !undo.first ? tr("Desfazer sua última ação (Ctrl+Z)")
    : tr("Desfazer (Ctrl+Z): {0}", [undo.first]);
  // conceding is the one thing in here you can't take back: the first click arms it
  const [concedeArmed, setConcedeArmed] = useState(false);
  useEffect(() => {
    if (!morePop.open) setConcedeArmed(false);
  }, [morePop.open]);

  // Multiplayer tables get two layouts; the choice is a remembered setting, so
  // focusing a seat and coming back (or combat snapping to the table) keeps it
  const supportsTriptych = canUseTriptych(opponents.length + 1);
  const { threeSeatLayout } = useSyncExternalStore(subscribeSettings, getSettings);
  const triptych = supportsTriptych && threeSeatLayout === 'triptych';
  const pickTable = (layout: ThreeSeatLayout) => {
    updateSettings({ threeSeatLayout: layout });
    pickVista({ kind: 'mesa' });
  };
  const vistaTitle =
    vista.kind === 'mesa' ? (triptych ? tr("Vista: triptych") : tr("Vista: mesa")) : vista.kind === 'you' ? tr("Vista: só eu") : tr("Vista: {0}", [opponents.find((o) => o.seat === vista.seat)?.name ?? tr("foco")]);
  const pickVista = (v: TableVista) => {
    onVista(v);
    vistaPop.setOpen(false);
  };
  const run = (fn: () => void) => () => {
    morePop.setOpen(false);
    fn();
  };

  return (
    <div className="toolbar">
      {tableMode ? (
      <div className="toolbar__group">
        <ToolButton
          icon={SkipForward}
          tutorialTarget="pass-turn"
          disabled={!canPassTableTurn}
          label={tr("passar turno")}
          title={tr("Passar o turno (F6) — o próximo jogador começa no Desvirar. Nada acontece sozinho.")}
          onClick={table.startPassTurn}
        />
      </div>
      ) : (
      <div className="toolbar__group">
        <ToolButton
          icon={Pause}
          on={holdPriority}
          label={tr("segurar prioridade")}
          title={tr("Segurar prioridade (H) — responder às próprias mágicas e parar em toda janela")}
          onClick={() => table.setHold(!holdPriority)}
        />
        <div className="popover-anchor" ref={autoPassPop.ref}>
          <div className={`auto-pass-control${advancing ? ' is-advancing' : ''}`}>
            <ToolButton
              icon={FastForward}
              on={yieldOthers}
              label={tr("sempre passar no turno alheio")}
              title={tr("Sempre passar no turno alheio — se der ruim, Ctrl+Z volta a fita")}
              onClick={() => table.setYieldOthers(!yieldOthers)}
            />
            <button
              type="button"
              className={`btn-icon auto-pass-control__arrow${advancing ? ' is-on' : ''}`}
              aria-label={advanceLabel ? tr("Auto-pass: {0}. Opções de avanço", [advanceLabel]) : tr("Auto-pass: opções de avanço")}
              aria-expanded={autoPassPop.open}
              aria-haspopup="dialog"
              title={advanceLabel ? tr("{0} — Esc para cancelar", [advanceLabel]) : tr("Auto-pass — avançar até… (E / B / R)")}
              onClick={autoPassPop.toggle}
            >
              <Icon icon={ChevronDown} size={12} />
            </button>
          </div>
          <PopoverPanel pop={autoPassPop} className="menu" label="Auto-pass">
            <MenuGroup label={tr("Auto-pass — avançar até")}>
              {SKIP_AHEAD_OPTIONS.map((option) => (
                <MenuItem
                  key={option.mode}
                  icon={FastForward}
                  hint={option.key}
                  checked={table.skipAhead === option.mode}
                  disabled={!canAdvance}
                  title={option.title}
                  onClick={() => { table.startSkipAhead(option.mode); autoPassPop.setOpen(false); }}
                >
                  {option.label}
                </MenuItem>
              ))}
            </MenuGroup>
            {advancing && <div className="menu__row" role="status">{tr("Ativo:")}{' '}{advanceLabel}</div>}
            <MenuGroup>
              <MenuItem icon={X} hint="Esc" disabled={!advancing} onClick={() => { table.cancelAdvance(); autoPassPop.setOpen(false); }}>{tr("Cancelar avanço")}</MenuItem>
            </MenuGroup>
          </PopoverPanel>
        </div>
        {/* Same one-shot command as F6 / Shift+Space; Escape cancels it. */}
        <ToolButton
          icon={SkipForward}
          disabled={!canAdvance || table.skipAhead === 'nextTurn'}
          label={tr("passar turno")}
          title={tr("Passar turno (F6 / Shift+Espaço) — passar o restante do turno atual até o início do próximo. Esc cancela.")}
          onClick={table.startPassTurn}
        />
      </div>
      )}
      <span className="toolbar__sep" aria-hidden />
      <div className="toolbar__group">
        <ToolButton
          icon={Undo2}
          tutorialTarget="undo"
          disabled={undoBlocked || !undoTo || !!table.rewindRequest}
          label={tr("desfazer")}
          title={undoTitle}
          onClick={() => { if (undoTo) table.rewind(undoTo.seq); }}
        />
        <ToolButton icon={Zap} tutorialTarget="manual-tools" on={manual} label={tr("kit manual")} title={tr("Kit manual da mesa (Z) — o que mexe numa carta está no botão direito dela")} onClick={onToggleManual} />
        <div className="popover-anchor" ref={vistaPop.ref}>
          <ToolButton icon={LayoutGrid} on={vista.kind !== 'mesa'} expanded={vistaPop.open} label={vistaTitle} title={vistaTitle} onClick={vistaPop.toggle} />
          <PopoverPanel pop={vistaPop} className="menu" label={tr("Vista")}>
            <MenuGroup label={tr("Vista")}>
              <MenuItem
                icon={LayoutGrid}
                checked={vista.kind === 'mesa' && !triptych}
                onClick={() => (supportsTriptych ? pickTable('colunas') : pickVista({ kind: 'mesa' }))}
              >{tr("Mesa inteira")}</MenuItem>
              {supportsTriptych && (
                <MenuItem
                  icon={LayoutPanelTop}
                  checked={vista.kind === 'mesa' && triptych}
                  title={tr("Os oponentes em cima, o seu campo na largura inteira embaixo")}
                  onClick={() => pickTable('triptych')}
                >{tr("Triptych")}</MenuItem>
              )}
              <MenuItem hue={youSeat} checked={vista.kind === 'you'} onClick={() => pickVista({ kind: 'you' })}>{tr("Só o meu campo")}</MenuItem>
              {opponents.map((o) => (
                <MenuItem
                  key={o.seat}
                  hue={o.seat}
                  checked={vista.kind === 'focus' && vista.seat === o.seat}
                  onClick={() => pickVista({ kind: 'focus', seat: o.seat })}
                >
                  {o.name}
                </MenuItem>
              ))}
            </MenuGroup>
          </PopoverPanel>
        </div>
        <ToolButton
          icon={PanelRight}
          tutorialTarget="sidebar"
          on={asideOpen}
          label={tr("painel lateral")}
          title={asideOpen ? tr("Ocultar o painel lateral") : tr("Mostrar o painel lateral")}
          onClick={onToggleAside}
        />
      </div>
      <span className="toolbar__sep" aria-hidden />
      <div className="toolbar__group">
        <ToolButton icon={CircleHelp} tutorialTarget="help" on={help} label={tr("ajuda")} title={tr("Ajuda (?) — gestos e atalhos de teclado")} onClick={onToggleHelp} />
        <ToolButton icon={Settings} tutorialTarget="settings" on={settingsOpen} label={tr("configurações")} title={tr("Configurações — velocidade, efeitos, playmat")} onClick={onToggleSettings} />
        <div className="popover-anchor" ref={morePop.ref}>
          <ToolButton icon={Ellipsis} expanded={morePop.open} on={morePop.open} label={tr("mais opções")} title={tr("Mais opções")} onClick={morePop.toggle} />
          <PopoverPanel pop={morePop} className="menu" label={tr("Mais opções")}>
            <MenuGroup label={tr("Partida")}>
              <MenuItem
                icon={RotateCcw}
                title={isNetwork ? tr("Nova partida para todo mundo — mesmos decks, novas mãos") : tr("Nova partida neste assento")}
                onClick={run(onRestart)}
              >{tr("Reiniciar")}</MenuItem>
              {!tableMode && (
                <MenuItem
                  icon={Repeat}
                  disabled={over || !snapshot.view?.canDeclareLoop || !snapshot.view.players[youSeat]?.manualAllowed}
                  title={tr("Encerra a partida: empate ou vitória de alguém. Só disponível quando a pilha/gatilhos já cresceram demais")}
                  onClick={run(() => table.act({ type: 'declareLoop', seat: youSeat }))}
                >{tr("Atalhar loop")}</MenuItem>
              )}
              <MenuItem
                icon={Flag}
                danger
                disabled={over}
                title={concedeArmed ? tr("Clique de novo para sair da partida") : tr("Sair da partida — pede confirmação")}
                onClick={
                  concedeArmed ? run(() => table.act({ type: 'concede', seat: youSeat })) : () => setConcedeArmed(true)
                }
              >
                {concedeArmed ? tr("Confirmar: conceder") : tr("Conceder")}
              </MenuItem>
            </MenuGroup>
            <MenuGroup label={tr("Mesa")}>
              <div className="menu__row" title={tr("Velocidade da fila de animação")}>
                <span className="menu__row-label">{tr("Velocidade")}</span>
                <div className="seg" role="radiogroup" aria-label={tr("Velocidade")}>
                  {SPEEDS.map((s) => (
                    <button key={s} type="button" role="radio" aria-checked={speed === s} className={speed === s ? 'is-on' : ''} onClick={() => table.setSpeed(s)}>
                      {s}x
                    </button>
                  ))}
                </div>
              </div>
              {!isNetwork && !tableMode && (
                <MenuItem
                  icon={Eye}
                  checked={god}
                  title={tr("Ver todas as mãos e bibliotecas (project(state, 'god'))")}
                  onClick={() => table.setViewer(god ? youSeat : 'god')}
                >{tr("God view")}</MenuItem>
              )}
            </MenuGroup>
            <MenuGroup>
              <MenuItem icon={MessageSquareWarning} title={tr("Bug, regra, UI ou sugestão — vira um relato com acompanhamento")} onClick={run(onReport)}>{tr("Enviar feedback")}</MenuItem>
              <MenuItem icon={LogOut} onClick={run(onLeave)}>{tr("Voltar ao lobby")}</MenuItem>
            </MenuGroup>
          </PopoverPanel>
        </div>
      </div>
    </div>
  );
}
