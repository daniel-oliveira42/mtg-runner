import { useLayoutEffect, useRef, useState, type RefObject } from 'react';
import type { Exercise } from '../game/onboarding';
import { tutorialDropTarget, tutorialPosition, type Rect } from './tutorialPosition';

type Scene = { panel: boolean; hidden: boolean; missing: boolean; offscreen: boolean; closing: boolean; menuMove: boolean; restoring: boolean };
const hook = (name: string) => `[data-tutorial="${name}"]`;
const visible = (el: Element | null): el is HTMLElement => !!el && el instanceof HTMLElement && el.getClientRects().length > 0 && getComputedStyle(el).visibility !== 'hidden';
function find(selector: string): HTMLElement | null {
  return [...document.querySelectorAll(selector)].find(visible) ?? null;
}
function visibleRect(el: HTMLElement): Rect | null {
  const r = el.getBoundingClientRect();
  let left = Math.max(0, r.left), top = Math.max(0, r.top);
  let right = Math.min(innerWidth, r.right), bottom = Math.min(innerHeight, r.bottom);
  for (let parent = el.parentElement; parent; parent = parent.parentElement) {
    const style = getComputedStyle(parent);
    const clipX = /auto|scroll|hidden|clip/.test(style.overflowX);
    const clipY = /auto|scroll|hidden|clip/.test(style.overflowY);
    if (!clipX && !clipY) continue;
    const box = parent.getBoundingClientRect();
    if (clipX) { left = Math.max(left, box.left); right = Math.min(right, box.right); }
    if (clipY) { top = Math.max(top, box.top); bottom = Math.min(bottom, box.bottom); }
  }
  return right > left && bottom > top ? { left, top, width: right - left, height: bottom - top } : null;
}
const inViewport = (el: HTMLElement) => !!visibleRect(el);
function battlefieldDestination(): Rect | null {
  const seat = find('.seat--you');
  const rect = seat ? visibleRect(seat) : null;
  if (!rect) return null;
  const bar = find('.seat--you .playerbar')?.getBoundingClientRect();
  const hand = find('.seat--you .zone--hand')?.getBoundingClientRect();
  const top = Math.max(rect.top, bar?.bottom ?? rect.top) + 6;
  const bottom = Math.min(rect.top + rect.height, hand?.top ?? rect.top + rect.height) - 6;
  if (bottom <= top) return null;
  const field = { left: rect.left + 6, top, width: rect.width - 12, height: bottom - top };
  const cards = [...document.querySelectorAll('.seat--you .row--board .card')].filter(visible).map(visibleRect).filter((r): r is Rect => !!r);
  return tutorialDropTarget(field, cards);
}

/** Stable card identity survives a zone change; menu hooks never depend on translated labels. */
export function useTutorialAnchor({ active, stepKey, target, report: reportStep = false, exercise, completed, bubble, primary, destination, pinned }: {
  active: boolean; stepKey: number; target: string; report?: boolean; exercise: Exercise; completed: boolean;
  /** where the player dragged the bubble: it stays there instead of following the target */
  pinned?: RefObject<{ left: number; top: number } | null>;
  bubble: RefObject<HTMLElement | null>; primary: RefObject<HTMLDivElement | null>; destination: RefObject<HTMLDivElement | null>;
}): Scene {
  const [scene, setScene] = useState<Scene>({ panel: false, hidden: false, missing: true, offscreen: false, closing: false, menuMove: false, restoring: false });
  const identity = useRef<string | null>(null);
  useLayoutEffect(() => { identity.current = null; }, [stepKey]);
  useLayoutEffect(() => {
    if (!active) {
      if (primary.current) primary.current.hidden = true;
      if (destination.current) destination.current.hidden = true;
      setScene(previous => previous.missing && !previous.offscreen && !previous.panel && !previous.hidden ? previous : { panel: false, hidden: false, missing: true, offscreen: false, closing: false, menuMove: false, restoring: false });
      return;
    }
    let frame = 0;
    let previousScene = '';
    let described: HTMLElement | null = null;
    let scrolled: HTMLElement | null = null;
    let layoutTarget: HTMLElement | null = null;
    let layoutPanel = false;
    let docked = false;
    const tableFrame = document.querySelector<HTMLElement>('.training-session');
    const clearDock = () => { tableFrame?.removeAttribute('data-tutorial-docked'); tableFrame?.style.removeProperty('--tutorial-dock-height'); };
    const clearDescription = () => {
      if (!described) return;
      const rest = (described.getAttribute('aria-describedby') ?? '').split(' ').filter(id => id && id !== 'tutorial-instruction');
      if (rest.length) described.setAttribute('aria-describedby', rest.join(' ')); else described.removeAttribute('aria-describedby');
      described = null;
    };
    // the exercises that end with a card from your hand on the battlefield
    const toField = exercise === 'move' || exercise === 'land' || exercise === 'cast';
    const measure = () => {
      // A lightweight animation-frame tracker also follows transforms during card animations.
      // Geometry is written directly; React renders only when the interaction stage changes.
      const manual = find('.manual-modal');
      const tokenWindow = exercise === 'token' ? find('.token-modal') : null;
      const menu = find('.card-menu:not(.card-menu--sub)');
      const sheet = find('.sheet');
      const restore = exercise === 'library' ? find(hook('library-restore')) : null;
      const batch = exercise === 'batch' ? find('.batch-menu') : null;
      const life = exercise === 'life' ? find('.seat--you .playerbar__expand--life') : null;
      const libraryPanel = ['draw', 'library', 'shuffle'].includes(exercise ?? '') ? find('.library-controls') : null;
      const report = reportStep ? find('.live-narrative__panel') : null;
      const stackPanel = exercise === 'stack' ? find('.stack-dock__panel') : null;
      const unrelated = !!find('.settings-modal, .help-modal, .card-zoom') || (!!find('.dialog__panel') && !manual && !tokenWindow);
      let anchor: HTMLElement | null = null;
      let panel: HTMLElement | null = null;
      let close: HTMLElement | null = null;
      let menuMove = false;
      if (tokenWindow) {
        panel = tokenWindow;
        anchor = find(`.token-modal ${hook('token-create')}`);
        close = find('.token-modal .dialog__close');
      } else if (manual && ['token', 'draw', 'library', 'shuffle', 'damage'].includes(exercise ?? '')) {
        panel = manual;
        anchor = find(`${'.manual-modal'} ${hook(exercise === 'token' ? 'token-new' : exercise === 'draw' ? 'library-draw' : exercise === 'library' ? 'library-look' : exercise === 'damage' ? 'life-loss-1' : 'library-shuffle')}`);
        close = find('.manual-modal .dialog__close');
      } else if (menu && ['inspect', 'move', 'land', 'cast', 'tap', 'mana', 'graveyard', 'counter', 'batch'].includes(exercise ?? '')) {
        panel = menu;
        close = find(hook('card-close')) ?? find('.card-menu__close');
        if (toField || exercise === 'graveyard') {
          anchor = find(hook(toField ? 'card-move-battlefield' : 'card-move-graveyard'));
          menuMove = !anchor;
          anchor ??= find(hook('card-move'));
        } else anchor = find(hook(exercise === 'counter' ? 'card-counter' : exercise === 'tap' || exercise === 'mana' ? 'card-tap' : 'card-select')) ?? close;
      } else if (sheet && exercise === 'library') {
        panel = sheet;
        anchor = close = find(`${'.sheet'} ${hook('sheet-close')}`) ?? find('.sheet__foot button');
      } else if (restore) {
        panel = restore;
        anchor = restore;
      } else if (batch) {
        panel = batch;
        anchor = close = find('.batch-menu__close') ?? batch;
      } else if (life) {
        panel = life;
        anchor = find('.seat--you .playerbar__expand--life button');
        close = find('.seat--you .playerbar__crest');
      } else if (libraryPanel) {
        panel = libraryPanel.closest('.popover') ?? libraryPanel;
        anchor = find(`${'.library-controls'} ${hook(exercise === 'draw' ? 'library-draw' : exercise === 'library' ? 'library-look' : 'library-shuffle')}`);
      } else if (report) {
        panel = report;
        anchor = find('.live-narrative__history');
      } else if (stackPanel) {
        panel = stackPanel;
        // type the item, then take it off as if it resolved
        anchor = find('.stack-dock__panel .stack-note-form input') ?? find(`.stack-dock__panel ${hook('stack-remove')}`) ?? find('.stack-dock__note');
        close = find('.stack-dock__close');
      }
      const closing = completed && !!panel && !restore;
      if (closing && close) anchor = close;
      if (!panel) {
        if (identity.current) anchor = find(`.seat--you .card[data-card-id="${identity.current}"]`);
        // Keep a disappearing card missing; do not point to a different card at its old position.
        if (!identity.current) {
          anchor = [...document.querySelectorAll(target)].filter(visible).find(inViewport) ?? find(target);
          if (anchor?.matches('.card')) identity.current = anchor.dataset.cardId ?? null;
        }
        // Moving to the graveyard removes its card from the table; guide the player onward.
        if (!anchor && completed) anchor = find(hook('manual-tools'));
      }
      const r = anchor ? visibleRect(anchor) : null;
      const nextScene: Scene = { panel: !!panel, hidden: unrelated || (!!manual && !panel) || (!!sheet && !panel) || (!!menu && !panel), missing: !r, offscreen: !!anchor && !r, closing, menuMove, restoring: !!restore };
      const signature = JSON.stringify(nextScene);
      if (signature !== previousScene) { previousScene = signature; setScene(nextScene); }
      if (anchor !== described || nextScene.hidden) {
        clearDescription();
        if (anchor && !nextScene.hidden) {
          const ids = (anchor.getAttribute('aria-describedby') ?? '').split(' ').filter(Boolean);
          anchor.setAttribute('aria-describedby', [...new Set([...ids, 'tutorial-instruction'])].join(' '));
          described = anchor;
        }
      }
      const card = bubble.current;
      const drawRect = (element: HTMLDivElement | null, r: Rect | null) => {
        if (!element) return;
        element.hidden = !r || nextScene.hidden;
        if (r) Object.assign(element.style, { left: `${r.left - 3}px`, top: `${r.top - 3}px`, width: `${r.width + 6}px`, height: `${r.height + 6}px` });
      };
      drawRect(primary.current, r);
      const moving = !panel && !completed;
      const graveyard = moving && exercise === 'graveyard' ? find('[data-zone="graveyard"][data-zone-seat="0"]') : null;
      const destRect = moving && toField ? battlefieldDestination() : graveyard ? visibleRect(graveyard) : null;
      drawRect(destination.current, destRect);
      if (card) {
        if (layoutTarget !== anchor || layoutPanel !== !!panel) {
          clearDock(); docked = false; layoutTarget = anchor; layoutPanel = !!panel; scrolled = null;
        }
        const box = card.getBoundingClientRect();
        const blockers = [destRect, ...[...document.querySelectorAll('.sheet__foot, .dialog__close')].filter(visible).map(el => el.getBoundingClientRect())].filter((v): v is DOMRect => !!v);
        // paying for the creature means tapping your other land: keep the lands in view
        if (exercise === 'cast' && !panel) {
          blockers.push(...[...document.querySelectorAll('.seat--you .row--board .card[data-card-land]')].filter(visible).filter(inViewport).map(el => el.getBoundingClientRect()));
        }
        if (exercise === 'batch' && !panel) {
          blockers.push(...[...document.querySelectorAll('.seat--you .card')].filter(visible).filter(el => el !== anchor && inViewport(el)).map(el => el.getBoundingClientRect()));
        }
        const panels = [...document.querySelectorAll('.card-menu')].filter(visible).map(el => el.getBoundingClientRect());
        if (panel) panels.push(panel.getBoundingClientRect());
        let pos = tutorialPosition(r, box, { width: innerWidth, height: innerHeight }, blockers, panels);
        const held = panel ? null : pinned?.current;
        if (held) {
          // dragged by the player: keep it where they put it, inside the window, and give the table its room back
          if (docked) { clearDock(); docked = false; }
          card.dataset.side = 'pinned';
          card.style.left = `${Math.max(0, Math.min(held.left, innerWidth - box.width))}px`;
          card.style.top = `${Math.max(0, Math.min(held.top, innerHeight - 40))}px`;
        }
        // an anchor scrolled out of view docks for this frame only: the scroll below brings it back
        if (!held && pos.side === 'dock' && !panel && !nextScene.hidden && r) docked = true;
        if (!held && docked) {
          card.dataset.side = 'dock';
          // On a cramped table reserve a compact bottom area, so scrolling can bring
          // the entire card above the guide. Latch until the target changes to avoid
          // alternating between docked and anchored layouts on every frame.
          const height = Math.min(card.getBoundingClientRect().height, innerHeight * .35);
          tableFrame?.setAttribute('data-tutorial-docked', '');
          tableFrame?.style.setProperty('--tutorial-dock-height', `${height + 28}px`);
          pos = tutorialPosition(null, { width: box.width, height }, { width: innerWidth, height: innerHeight });
        }
        if (!held) {
          card.dataset.side = pos.side;
          card.style.left = `${pos.left}px`;
          card.style.top = `${pos.top}px`;
        }
        // Scroll only once per new target. Never fight the player's drag or subsequent scrolling.
        if (anchor && scrolled !== anchor) {
          scrolled = anchor;
          const whole = anchor.getBoundingClientRect();
          const clipped = !r || r.width + 2 < whole.width || r.height + 2 < whole.height;
          if (clipped || (pos.side === 'dock' && r && r.top + r.height > pos.top)) {
            anchor.scrollIntoView({ block: 'center', inline: 'center', behavior: 'instant' });
          }
        }
      }
      frame = requestAnimationFrame(measure);
    };
    frame = requestAnimationFrame(measure);
    return () => {
      cancelAnimationFrame(frame); clearDescription(); clearDock();
      if (primary.current) primary.current.hidden = true;
      if (destination.current) destination.current.hidden = true;
    };
  }, [active, stepKey, target, reportStep, exercise, completed, bubble, primary, destination, pinned]);
  return scene;
}
