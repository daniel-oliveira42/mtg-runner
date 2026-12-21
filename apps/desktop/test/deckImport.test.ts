import { describe, expect, it } from 'vitest';
import { expandDeckLink, looksLikeDeckLink } from '../src/game/deckImport';
import { fromDecklistText } from '../src/game/deckBuild';

describe('deck links in a decklist box', () => {
  it('tells a lone link from a pasted list', () => {
    expect(looksLikeDeckLink('https://archidekt.com/decks/1/x')).toBe(true);
    expect(looksLikeDeckLink('  moxfield.com/decks/abc \n')).toBe(true);
    expect(looksLikeDeckLink('1 Sol Ring\n1 Island')).toBe(false);
    expect(looksLikeDeckLink('Commander\n1 https://x.com/y')).toBe(false);
  });
  it('passes a list through without asking the server', async () => {
    const res = await expandDeckLink('1 Island', async () => { throw new Error('no fetch'); });
    expect(res).toEqual({ ok: true, decklistText: '1 Island', fromLink: false });
  });
  it('turns a link into the list the edge read, which the workshop parser reads back', async () => {
    let sent: unknown;
    const res = await expandDeckLink('https://moxfield.com/decks/abc', async (input, init) => {
      expect(String(input)).toMatch(/\/decks\/import$/);
      sent = JSON.parse(String(init?.body));
      return new Response(JSON.stringify({ name: 'Mine', decklistText: '// commander\n1 Big Boss (TST) 1\n// deck\n2 Plains\n' }));
    });
    expect(sent).toEqual({ url: 'https://moxfield.com/decks/abc' });
    expect(res.ok && res.name).toBe('Mine');
    const parsed = fromDecklistText(res.ok ? res.decklistText : '');
    expect(parsed.commanders).toEqual([{ name: 'Big Boss', count: 1, print: { set: 'TST', number: '1' } }]);
    expect(parsed.cards).toEqual([{ name: 'Plains', count: 2 }]);
  });
  it('explains what went wrong with the link', async () => {
    const res = await expandDeckLink('https://tappedout.net/x', async () => new Response(JSON.stringify({ error: 'unsupported' }), { status: 422 }));
    expect(res.ok).toBe(false);
    expect(!res.ok && res.error).toMatch(/Archidekt/);
  });
});
