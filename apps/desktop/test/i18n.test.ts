import { afterEach, describe, expect, it } from 'vitest';
import { createGame, fixtures, project, type GameEvent } from '@mtg-runner/engine';
import { en } from '../src/i18n/en';
import { pt } from '../src/i18n/pt';
import { plural, tr, withLanguage } from '../src/i18n';
import { errorMessage } from '../src/i18n/errors';
import { DEFAULT_SETTINGS, updateSettings } from '../src/game/settings';
import { NarrativeStore } from '../src/game/narrative';
import { REPORT_KINDS } from '../src/game/bugReport';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { SKIP_AHEAD_OPTIONS as HOST_SKIP_AHEAD_OPTIONS } from '@mtg-runner/host';
import { PHASE_LABEL, PHASES, SKIP_AHEAD_OPTIONS } from '../src/game/autoPass';
import { PhaseBar, TableStepBar } from '../src/ui/PhaseBar';
import { addCard, buildSections, deckWarnings, emptyDeck } from '../src/game/deckBuild';
import { deckSections } from '../src/game/deckGallery';
import { BUNDLES } from '../src/game/setup';
import { summarizeUndo } from '../src/game/undo';

afterEach(() => updateSettings(DEFAULT_SETTINGS));
describe('interface localization', () => {
  it('renders phases and combat substeps in the selected language after modules are loaded', () => {
    const renderPhases = () => renderToStaticMarkup(createElement(PhaseBar, {
      step: 'upkeep', combatDamageSubstep: null, stops: new Set<never>(), onToggle: () => {}, yourPriority: true,
    }));
    expect(renderPhases()).toContain('Manutenção');
    updateSettings({ language: 'en' });
    expect(PHASES.map(p => PHASE_LABEL[p])).toEqual(['Upkeep', 'Draw', 'Main 1', 'Combat', 'Main 2', 'End']);
    expect(renderPhases()).toContain('Upkeep');
    expect(renderPhases()).not.toMatch(/Manutenção|Compra|Principal|Combate|Final/);
    const combat = renderToStaticMarkup(createElement(PhaseBar, {
      step: 'combatDamage', combatDamageSubstep: 'first', stops: new Set<never>(), onToggle: () => {}, yourPriority: true,
    }));
    expect(combat).toContain('Attackers');
    expect(combat).toContain('Blockers');
    expect(combat).not.toMatch(/Atacantes|Bloqueadores|Dano/);
    const manual = renderToStaticMarkup(createElement(TableStepBar, { step: 'draw', canMove: true, onSet: () => {} }));
    expect(manual).toContain('Draw');
    expect(manual).not.toMatch(/Manutenção|Compra|Combate/);
    updateSettings({ language: 'pt-BR' });
    expect(renderPhases()).toContain('Manutenção');
  });
  it('translates auto-pass labels and tooltips without changing host command identifiers or shortcuts', () => {
    expect(SKIP_AHEAD_OPTIONS.map(({ mode, key }) => ({ mode, key })))
      .toEqual(HOST_SKIP_AHEAD_OPTIONS.map(({ mode, key }) => ({ mode, key })));
    expect(SKIP_AHEAD_OPTIONS[0]!.label).toBe('Passar turno');
    updateSettings({ language: 'en' });
    expect(SKIP_AHEAD_OPTIONS.map(o => o.label)).toEqual(['Pass turn', 'End of current turn', 'Before my turn', 'Action / end step']);
    for (const option of SKIP_AHEAD_OPTIONS) expect(option.title).toMatch(/^(Pass|Stop) /);
    updateSettings({ language: 'pt-BR' });
    expect(SKIP_AHEAD_OPTIONS[0]!.label).toBe('Passar turno');
  });
  it('refreshes cached deck section labels and fully translates deck warnings', () => {
    const deck = addCard(emptyDeck('locale-test', 0), { name: 'Test Bear', typeLine: 'Creature — Bear', cmc: 2, colorIdentity: [] }, 0);
    const sections = buildSections(deck);
    const gallery = deckSections(BUNDLES[0]!);
    const warnings = deckWarnings(deck);
    expect(sections[0]!.label).toBe('Criaturas');
    const galleryLabels = gallery.map(s => s.label);
    updateSettings({ language: 'en' });
    expect(sections[0]!.label).toBe('Creatures');
    expect(gallery.map(s => s.label)).not.toEqual(galleryLabels);
    expect(warnings.find(w => w.kind === 'size')!.text).not.toMatch(/Falta|Faltam/);
    const unknown = deckWarnings({ ...deck, meta: {} }).find(w => w.kind === 'unknown')!.text;
    expect(unknown).not.toMatch(/\bela\b|\belas\b/);
  });
  it('has matching catalogs, interpolation and real plural selection', () => {
    expect(Object.keys(en).sort()).toEqual(Object.keys(pt).sort());
    expect(tr('Turno {0}', [3], 'en')).toBe('Turn 3');
    expect(plural(1, '1 carta', '{0} cartas', 'en')).toBe('1 card');
    expect(plural(2, '1 carta', '{0} cartas', 'pt-BR')).toBe('2 cartas');
    expect(tr('Conceder', [], 'pt-BR')).toBe('Rendição');
    expect(tr('Confirmar: conceder', [], 'pt-BR')).toBe('Confirmar rendição');
    expect(tr('Ficar com a mão', [], 'pt-BR')).toBe('Manter mão');
  });
  it('restores nested formatting scopes and preserves protocol identifiers in English', () => {
    updateSettings({ language: 'en' });
    expect(tr('Vida')).toBe('Life');
    expect(withLanguage('pt-BR', () => withLanguage('en', () => tr('Vida')))).toBe('Life');
    expect(tr('Vida')).toBe('Life');
    expect(REPORT_KINDS).toEqual(['bug', 'regra', 'ui', 'sugestão']);
  });
  it('maps known errors and hides unknown technical errors while retaining the original input', () => {
    expect(errorMessage('stale decision', 'en')).toBe('The decision changed. Check the current options.');
    expect(errorMessage('not your decision', 'pt-BR')).toBe('Aguarde sua vez de decidir.');
    expect(errorMessage('já há um pedido de reinício esperando resposta', 'pt-BR')).toBe('Já há um pedido de reinício esperando resposta.');
    expect(errorMessage('esse pedido de reinício não está mais aberto', 'en')).toBe('The restart request is no longer open.');
    const raw = 'Unexpected internal failure: secret debug information';
    expect(errorMessage(raw, 'en')).toBe('Could not perform this action. Try again.');
    expect(raw).toContain('secret debug information');
    expect(errorMessage('Não deu para preparar o deck (503).', 'en')).toBe('Could not prepare the deck (503).');
  });
  it('freezes translated history from the observer projection without revealing an opponent hand', () => {
    const game = createGame({ seed: 42, format: 'freeform', defs: fixtures.ALL_FIXTURES,
      players: [{ name: 'Ana', deck: fixtures.RED_AGGRO }, { name: 'Beto', deck: fixtures.GREEN_STOMPY }] });
    const view = project(game.state, 0);
    const hidden = view.zones[1]!.hand[0]!;
    expect('hidden' in hidden).toBe(true);
    const event: GameEvent = { type: 'cardMoved', cardId: 999, oldObjectId: null, newObjectId: hidden.objectId,
      from: 'library', to: 'hand', owner: 1, controller: 1, reason: 'draw' };
    const store = new NarrativeStore();
    store.reset(0);
    const steps = [{ seq: 1, event, view }];
    store.prepare(steps, view);
    store.consume(steps);
    const fact = store.getSnapshot().turns[0]!.facts[0]!;
    expect(fact.translations?.en.text).toBe('Beto draws a card');
    expect(fact.translations?.['pt-BR'].text).toBe('Beto compra uma carta');
    expect(fact.translations?.en.spans?.some(span => span.kind === 'card')).toBe(false);
    updateSettings({ language: 'en' });
    expect(store.getSnapshot().turns[0]!.facts[0]).toBe(fact);
    expect(summarizeUndo([fact], 0).first).toBe(fact.translations!.en.text);
  });
});
