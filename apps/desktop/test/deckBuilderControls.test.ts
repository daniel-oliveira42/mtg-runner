import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { ReactElement, ReactNode } from 'react';
import { DeckBuilder } from '../src/ui/frontdoor/DeckBuilder';
import { emptyDeck, mergeMeta, type BuildDeck, type CardMeta } from '../src/game/deckBuild';
import { hasUnsavedDeckChanges } from '../src/game/customDecks';

// Exercise the rendered controls and their handlers without a browser or live Scryfall.
const hooks = vi.hoisted(() => ({ states: [] as unknown[], refs: [] as { current: unknown }[], stateIndex: 0, refIndex: 0 }));
vi.mock('react', async (original) => ({
  ...await original<typeof import('react')>(),
  useEffect: () => {},
  useMemo: (compute: () => unknown) => compute(),
  useState: (initial: unknown) => {
    const index = hooks.stateIndex++;
    if (!(index in hooks.states)) hooks.states[index] = initial;
    return [hooks.states[index], (value: unknown) => { hooks.states[index] = value; }];
  },
  useRef: (initial: unknown) => {
    const index = hooks.refIndex++;
    return hooks.refs[index] ?? (hooks.refs[index] = { current: initial });
  },
}));

type Element = ReactElement<Record<string, any>>;
function elements(node: ReactNode): Element[] {
  if (Array.isArray(node)) return node.flatMap(elements);
  if (!node || typeof node !== 'object' || !('props' in node)) return [];
  const element = node as Element;
  return [element, ...elements(element.props.children)];
}
const orb: CardMeta = { name: 'Quiet Orb', typeLine: 'Artifact', cmc: 2, colorIdentity: [] };
const island: CardMeta = { name: 'Island', typeLine: 'Basic Land — Island', cmc: 0, colorIdentity: [] };
const rats: CardMeta = { name: 'Many Rats', typeLine: 'Creature', cmc: 2, colorIdentity: [], oracleText: 'A deck can have any number of cards named Many Rats.' };
function editor(initial: BuildDeck, results: CardMeta[] = []) {
  let draft = initial;
  const onChange = vi.fn((next: BuildDeck) => { draft = next; });
  hooks.states[0] = results.length ? 'test' : '';
  hooks.states[2] = results; // useSearch's result state
  const render = () => {
    hooks.stateIndex = hooks.refIndex = 0;
    return elements(DeckBuilder({ deck: draft, onChange, onGoldfish: async () => null, onSave: () => {}, dirty: hasUnsavedDeckChanges(draft, initial) }));
  };
  return { render, onChange, draft: () => draft };
}
function button(tree: Element[], label: string) {
  const found = tree.find((e) => e.type === 'button' && e.props['aria-label'] === label);
  if (!found) throw new Error(`Missing button: ${label}`);
  return found;
}
beforeEach(() => { hooks.states = []; hooks.refs = []; });

describe('deck builder quantity controls', () => {
  it('places local saving status and quick search filters in the search panel', () => {
    const state = editor(emptyDeck('d', 0));
    let tree = state.render();
    const searchPanel = tree.find((e) => e.type === 'section' && e.props.className === 'builder__search');
    expect(searchPanel).toBeDefined();
    expect(elements(searchPanel).some((e) => e.props.role === 'status' && e.props.children === 'Salvo apenas neste navegador e neste dispositivo.')).toBe(true);
    const filter = tree.find((e) => e.type === 'button' && e.props.children === 'Criaturas');
    filter?.props.onClick();
    tree = state.render();
    expect(tree.find((e) => e.type === 'input' && e.props.type === 'search')?.props.value).toBe('t:creature');
    expect(tree.some((e) => e.props.className === 'builder__search-guide')).toBe(false);
  });
  it('blocks repeated singleton additions even using the same handler before rendering again', () => {
    const editorState = editor(emptyDeck('d', 0), [orb]);
    const add = button(editorState.render(), 'Adicionar Quiet Orb ao deck');
    add.props.onClick();
    add.props.onClick();
    expect(editorState.onChange).toHaveBeenCalledTimes(1);
    expect(editorState.draft().cards).toEqual([{ name: orb.name, count: 1 }]);
    const tree = editorState.render();
    expect(tree.some((e) => e.props.children === 'No deck')).toBe(true);
    expect(tree.some((e) => e.props.className === 'builder__qty')).toBe(false);
    expect(tree.some((e) => e.props['aria-label'] === 'Adicionar Quiet Orb ao deck')).toBe(false);
  });

  it('recognizes singleton commanders as already in the deck', () => {
    const d = { ...emptyDeck('d', 0), commanders: [{ name: orb.name, count: 1 }] };
    const tree = editor(d, [orb]).render();
    expect(tree.some((e) => e.props.children === 'No deck')).toBe(true);
    expect(tree.some((e) => e.props['aria-label'] === 'Adicionar Quiet Orb ao deck')).toBe(false);
  });

  it.each([island, rats])('allows quantities and rapid additions for $name', (card) => {
    const state = editor(emptyDeck('d', 0), [card]);
    const add = button(state.render(), `Adicionar ${card.name} ao deck`);
    add.props.onClick(); add.props.onClick();
    expect(state.draft().cards[0]?.count).toBe(2);
    const minus = button(state.render(), `Remover uma cópia de ${card.name}`);
    minus.props.onClick(); minus.props.onClick();
    expect(state.draft().cards).toEqual([]);
  });

  it('keeps imported duplicates until explicitly reduced, leaving the edit unsaved', () => {
    const d = { ...emptyDeck('d', 0), cards: [{ name: orb.name, count: 3 }] };
    const state = editor(d);
    const tree = state.render();
    expect(state.onChange).not.toHaveBeenCalled();
    expect(tree.some((e) => e.props['aria-label'] === '3 cópias de Quiet Orb')).toBe(true);
    expect(tree.some((e) => e.props['aria-label'] === 'Adicionar uma cópia de Quiet Orb')).toBe(false);
    button(tree, 'Manter só uma cópia de Quiet Orb').props.onClick();
    expect(state.draft().cards[0]?.count).toBe(1);
    expect(hasUnsavedDeckChanges(state.draft(), d)).toBe(true);
    expect(state.render().some((e) => e.props['aria-label'] === 'Manter só uma cópia de Quiet Orb')).toBe(false);
    button(state.render(), 'Remover Quiet Orb do deck').props.onClick();
    expect(state.draft().cards).toEqual([]);
  });

  it('shows basic controls by name and exception controls after metadata hydration', () => {
    const d = { ...emptyDeck('d', 0), cards: [{ name: island.name, count: 1 }, { name: rats.name, count: 1 }] };
    let state = editor(d);
    expect(button(state.render(), 'Adicionar uma cópia de Island')).toBeDefined();
    expect(state.render().some((e) => e.props['aria-label'] === 'Adicionar uma cópia de Many Rats')).toBe(false);
    state = editor(mergeMeta(d, [rats], 1));
    expect(button(state.render(), 'Adicionar uma cópia de Many Rats')).toBeDefined();
  });

  it('removes all imported copies with the trash action without reducing them first', () => {
    const d = { ...emptyDeck('d', 0), cards: [{ name: orb.name, count: 3 }] };
    const state = editor(d);
    button(state.render(), 'Remover Quiet Orb do deck').props.onClick();
    expect(state.draft().cards).toEqual([]);
    expect(hasUnsavedDeckChanges(state.draft(), d)).toBe(true);
  });
});
