import { describe, expect, it } from 'vitest';
import { parseDecklist, type ParsedLine } from '../src/decklist';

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

  it('spells a two-faced name the way the card index does, whatever slash the export used', () => {
    const names = parseDecklist(['1 Tide Seer / Tide Shoals', '1 Tide Seer//Tide Shoals', '1 Tide Seer // Tide Shoals (ABC) 12'].join('\n')).map((e) => e.name);
    expect(names).toEqual(['Tide Seer // Tide Shoals', 'Tide Seer // Tide Shoals', 'Tide Seer // Tide Shoals']);
  });

  it('leaves a name with a stray slash it cannot split alone', () => {
    expect(parseDecklist(['1 A / B / C', '1 / Lone'].join('\n')).map((e) => e.name)).toEqual(['A / B / C', '/ Lone']);
  });

  it('skips blank lines', () => {
    const text = `1 Sol Ring\n1 Mind Stone\n1 Fellwar Stone\n\n\n1 Arcane Signet`;
    expect(parseDecklist(text).map((e) => [e.name, e.commander])).toEqual([
      ['Sol Ring', false],
      ['Mind Stone', false],
      ['Fellwar Stone', false],
      ['Arcane Signet', false],
    ]);
  });

  describe('where the commander is', () => {
    const commanders = (text: string) => parseDecklist(text).filter((e) => e.commander).map((e) => e.name);

    it('takes one card on top of a blank line as the commander', () => {
      expect(commanders('1 Quiet Leader\n\n1 Sol Ring\n7 Plains')).toEqual(['Quiet Leader']);
    });

    it('takes two single cards on top of a blank line as partner commanders', () => {
      const text = '1 Quiet Leader (ABC) 12\n1 Loud Partner\n\n1 Sol Ring\n7 Plains';
      expect(commanders(text)).toEqual(['Quiet Leader', 'Loud Partner']);
      expect(parseDecklist(text).find((e) => e.name === 'Plains')).toEqual({ count: 7, name: 'Plains', commander: false });
    });

    it('leaves a first block of three cards in the deck', () => {
      expect(commanders('1 Sol Ring\n1 Mind Stone\n1 Fellwar Stone\n\n7 Plains')).toEqual([]);
    });

    it('leaves a first block with several copies in the deck', () => {
      expect(commanders('7 Plains\n\n1 Sol Ring')).toEqual([]);
    });

    it('needs a block after the top one', () => {
      expect(commanders('1 Sol Ring\n1 Mind Stone')).toEqual([]);
    });

    it('lets a // commander marker win over the blank line', () => {
      const text = '1 Sol Ring\n\n// commander\n1 Quiet Leader\n// deck\n7 Plains';
      expect(commanders(text)).toEqual(['Quiet Leader']);
    });

    it('reads the bare headers of a Moxfield/Arena export and drops the sideboard', () => {
      const text = 'Commander\n1 Quiet Leader (ABC) 12\n\nDeck\n1 Sol Ring\n7 Plains\n\nSideboard\n1 Spare Bolt';
      expect(commanders(text)).toEqual(['Quiet Leader']);
      expect(parseDecklist(text).map((e) => e.name)).toEqual(['Quiet Leader', 'Sol Ring', 'Plains']);
    });

    it('accepts headers with a colon or a count', () => {
      expect(commanders('Commander:\n1 Quiet Leader\nMainboard (2)\n1 Sol Ring\n1 Mind Stone')).toEqual(['Quiet Leader']);
    });

    it('does not take a card whose name starts like a header for one', () => {
      expect(parseDecklist("1 Commander's Sphere\n1 Deckhand Golem").map((e) => e.name)).toEqual([
        "Commander's Sphere",
        'Deckhand Golem',
      ]);
    });

    it('reads the commander category of an Archidekt export', () => {
      const text = '1x Sol Ring (ltr) 123 [Ramp]\n1x Quiet Leader (abc) 12 [Commander{top}]\n7x Plains [Land]';
      expect(parseDecklist(text)).toEqual([
        { count: 1, name: 'Sol Ring', commander: false, print: { set: 'LTR', number: '123' } },
        { count: 1, name: 'Quiet Leader', commander: true, print: { set: 'ABC', number: '12' } },
        { count: 7, name: 'Plains', commander: false },
      ]);
    });

    it('does not guess from the blank line when Archidekt already named the commander', () => {
      expect(commanders('1 Sol Ring\n\n1 Quiet Leader [Commander]\n7 Plains')).toEqual(['Quiet Leader']);
    });
  });

  it('returns an empty list for empty input', () => {
    expect(parseDecklist('')).toEqual([]);
  });

  describe('lines as real exports write them', () => {
    it.each<[string, ParsedLine]>([
      ['1 Sol Ring', { count: 1, name: 'Sol Ring', commander: false }],
      ['1x Sol Ring', { count: 1, name: 'Sol Ring', commander: false }],
      ['1 x Sol Ring', { count: 1, name: 'Sol Ring', commander: false }],
      ['1\tSol Ring', { count: 1, name: 'Sol Ring', commander: false }],
      ['1   Sol Ring', { count: 1, name: 'Sol Ring', commander: false }],
      ['12 Forest', { count: 12, name: 'Forest', commander: false }],
      ['1 xenial wanderer', { count: 1, name: 'xenial wanderer', commander: false }],
      ['2 x xenial wanderer', { count: 2, name: 'xenial wanderer', commander: false }],
      ['1 Fire // Ice (MH2) 290', { count: 1, name: 'Fire // Ice', commander: false, print: { set: 'MH2', number: '290' } }],
      ['1 Sol Ring (PLST) C21-263', { count: 1, name: 'Sol Ring', commander: false, print: { set: 'PLST', number: 'C21-263' } }],
      ['1 Sol Ring (SLD) 1★', { count: 1, name: 'Sol Ring', commander: false, print: { set: 'SLD', number: '1★' } }],
      ['1 Sol Ring (LTR) 123 *F*', { count: 1, name: 'Sol Ring', commander: false, print: { set: 'LTR', number: '123' } }],
      ['1x Sol Ring (ltr) 123 *E*', { count: 1, name: 'Sol Ring', commander: false, print: { set: 'LTR', number: '123' } }],
      [
        '1x Sol Ring (ltr) 123 [Ramp,Artifact{noDeck}]',
        { count: 1, name: 'Sol Ring', commander: false, print: { set: 'LTR', number: '123' } },
      ],
      [
        '1x Quiet Leader (abc) 12 [Commander,Legendary]',
        { count: 1, name: 'Quiet Leader', commander: true, print: { set: 'ABC', number: '12' } },
      ],
      [
        '1x Quiet Leader (abc) 12 [Ramp] [Commanders{top}]',
        { count: 1, name: 'Quiet Leader', commander: true, print: { set: 'ABC', number: '12' } },
      ],
    ])('%j', (line, entry) => {
      expect(parseDecklist(line)).toEqual([entry]);
    });

    it('reads a CRLF export with counted headers', () => {
      const text =
        'Commander (1)\r\n1 Quiet Leader (ABC) 12\r\n\r\nDeck: \r\n1 Sol Ring (LTR) 123\r\n7 Plains\r\n\r\nMaybeboard (2)\r\n1 Spare Bolt\r\n';
      expect(parseDecklist(text)).toEqual([
        { count: 1, name: 'Quiet Leader', commander: true, print: { set: 'ABC', number: '12' } },
        { count: 1, name: 'Sol Ring', commander: false, print: { set: 'LTR', number: '123' } },
        { count: 7, name: 'Plains', commander: false },
      ]);
    });
  });

  describe('long hostile lines', () => {
    // Each of these backtracked for over a second under the old regexes; now
    // they take well under a millisecond.
    it.each<[string, string]>([
      ['spaces before a lone CR', '1' + ' '.repeat(3_000) + 'a\rb'],
      ['spaces around an x before a lone CR', '1' + ' '.repeat(1_500) + 'x' + ' '.repeat(1_500) + 'a\rb'],
      ['spaces after a header word', 'Deck' + ' '.repeat(30_000) + ':' + ' '.repeat(30_000) + 'z'],
      ['brackets that never close', '1 Sol Ring ' + '['.repeat(40_000)],
      ['categories that never close', '1 Sol Ring ' + '[Commander '.repeat(1_000)],
      ['categories followed by text', '1 Sol Ring ' + '[Ramp]'.repeat(10_000) + 'z'],
      ['foil markers followed by text', '1 Sol Ring ' + '*F*'.repeat(15_000) + 'z'],
      ['spaces inside the name', '1 Sol' + ' '.repeat(30_000) + 'Ring'],
    ])('parses %s quickly', (_, line) => {
      const start = performance.now();
      const parsed = parseDecklist(line);
      expect(performance.now() - start).toBeLessThan(250);
      expect(parsed).toHaveLength(1);
    });

    it('still reads a line with a lone CR as one name', () => {
      const line = '1' + ' '.repeat(3_000) + 'a\rb';
      expect(parseDecklist(line)).toEqual([{ count: 1, name: line, commander: false }]);
    });
  });
});
