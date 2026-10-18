import { afterEach, describe, expect, it } from 'vitest';
import { createGame, fixtures, project, type GameEvent } from '@mtg-runner/engine';
import { en } from '../src/i18n/en';
import { pt } from '../src/i18n/pt';
import { plural, tr, withLanguage } from '../src/i18n';
import { errorMessage } from '../src/i18n/errors';
import { DEFAULT_SETTINGS, updateSettings } from '../src/game/settings';
import { NarrativeStore } from '../src/game/narrative';
import { REPORT_KINDS } from '../src/game/bugReport';

afterEach(() => updateSettings(DEFAULT_SETTINGS));
describe('interface localization', () => {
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
  });
});
