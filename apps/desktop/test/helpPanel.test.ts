import { describe, expect, it } from 'vitest';
import { helpGestures } from '../src/ui/HelpPanel';
import { tableKeyHelp } from '../src/ui/tableKeymap';

const text = (tableMode: boolean) => helpGestures(tableMode).map(g => `${g.title} ${g.body}`).join('\n');

describe('help by table mode', () => {
  it('the hand-played table teaches arrows and basic land mana, without the automated table', () => {
    const help = text(true);
    expect(help).toContain('Shift+arraste');
    expect(help).toContain('Mana de terreno básico');
    expect(help).not.toMatch(/Sua vez|Sempre passar|ações manuais habilitadas|ADR-/);
    const keys = tableKeyHelp();
    expect(keys.card.map(k => k.key)).toEqual(expect.arrayContaining(['T', 'W', 'A']));
    expect(keys.global.map(k => k.body).join('\n')).not.toMatch(/prioridade|Mulligan|ADR-/);
  });
  it('the automated table keeps its combat and auto-pass help', () => {
    const help = text(false);
    expect(help).toContain('Sempre passar no turno alheio');
    expect(help).toContain('Sua vez');
    expect(help).not.toContain('Mana de terreno básico');
  });
});
