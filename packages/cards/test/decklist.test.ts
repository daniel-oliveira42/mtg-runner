import { describe, expect, it } from 'vitest';
import { parseDecklist } from '../src/decklist';

describe('parseDecklist', () => {
  it('parses a commander section followed by a deck section', () => {
    const text = `// commander\n1 Aragorn, King of Gondor\n// deck\n7 Plains\n1 Sol Ring`;
    expect(parseDecklist(text)).toEqual([
      { count: 1, name: 'Aragorn, King of Gondor', commander: true },
      { count: 7, name: 'Plains', commander: false },
      { count: 1, name: 'Sol Ring', commander: false },
    ]);
  });

  it('accepts # markers and portuguese section names', () => {
    const text = `# comandante\n1 Grist, the Hunger Tide\n# main\n1 Forest`;
    expect(parseDecklist(text)).toEqual([
      { count: 1, name: 'Grist, the Hunger Tide', commander: true },
      { count: 1, name: 'Forest', commander: false },
    ]);
  });

  it('accepts "Nx Name" counts and bare names default to 1', () => {
    const text = `4x Lightning Bolt\nSol Ring`;
    expect(parseDecklist(text)).toEqual([
      { count: 4, name: 'Lightning Bolt', commander: false },
      { count: 1, name: 'Sol Ring', commander: false },
    ]);
  });

  it('keeps a printing hint that names only the set', () => {
    expect(parseDecklist('1 Lightning Bolt (M11)')).toEqual([
      { count: 1, name: 'Lightning Bolt', commander: false, print: { set: 'M11' } },
    ]);
  });

  it('keeps set and collector number from a Moxfield export', () => {
    expect(parseDecklist('1 Sol Ring (LTR) 123')).toEqual([
      { count: 1, name: 'Sol Ring', commander: false, print: { set: 'LTR', number: '123' } },
    ]);
  });

  it('drops the category and foil markers an Archidekt export adds', () => {
    const text = '1x Sol Ring (ltr) 123 [Ramp]\n1x Lightning Bolt (m11) 149 *F*';
    expect(parseDecklist(text)).toEqual([
      { count: 1, name: 'Sol Ring', commander: false, print: { set: 'LTR', number: '123' } },
      { count: 1, name: 'Lightning Bolt', commander: false, print: { set: 'M11', number: '149' } },
    ]);
  });

  it('leaves a name whose parentheses are not a set code alone', () => {
    expect(parseDecklist("1 Erase (Not the Urza's Legacy One)")).toEqual([
      { count: 1, name: "Erase (Not the Urza's Legacy One)", commander: false },
    ]);
  });

  it('skips blank lines', () => {
    const text = `1 Sol Ring\n\n\n1 Arcane Signet`;
    expect(parseDecklist(text)).toEqual([
      { count: 1, name: 'Sol Ring', commander: false },
      { count: 1, name: 'Arcane Signet', commander: false },
    ]);
  });

  it('returns an empty list for empty input', () => {
    expect(parseDecklist('')).toEqual([]);
  });
});
