import { describe, expect, it } from 'vitest';
import { archidektToDecklist, importDeckLink, importResponse, moxfieldToDecklist, parseDeckLink } from '../src/deckImport';

const reply = (body: unknown, status = 200) => async () =>
  typeof body === 'string'
    ? new Response(body, { status, headers: { 'Content-Type': 'text/html' } })
    : new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });

describe('parseDeckLink', () => {
  it('reads the deck id from Archidekt and Moxfield links', () => {
    expect(parseDeckLink('https://archidekt.com/decks/123456/my_deck')).toEqual({ ok: true, site: 'archidekt', id: '123456' });
    expect(parseDeckLink('  https://www.moxfield.com/decks/aB3_x-9  ')).toEqual({ ok: true, site: 'moxfield', id: 'aB3_x-9' });
    expect(parseDeckLink('moxfield.com/decks/abc')).toEqual({ ok: true, site: 'moxfield', id: 'abc' });
  });
  it('tells a list from a link, and an unknown builder from a known one', () => {
    expect(parseDeckLink('1 Sol Ring\n1 Island')).toEqual({ ok: false, error: 'not-a-link' });
    expect(parseDeckLink('https://www.mtggoldfish.com/deck/123')).toEqual({ ok: false, error: 'unsupported' });
    expect(parseDeckLink('https://archidekt.com/search/decks')).toEqual({ ok: false, error: 'unsupported' });
    expect(parseDeckLink('https://archidekt.com.evil.example/decks/1')).toEqual({ ok: false, error: 'unsupported' });
  });
});

describe('archidektToDecklist', () => {
  it('puts the premier category in the command zone and drops sideboard and maybeboard', () => {
    const out = archidektToDecklist({
      name: 'Bears Forever',
      categories: [
        { name: 'Commander', isPremier: true, includedInDeck: true },
        { name: 'Ramp', includedInDeck: true },
        { name: 'Maybeboard', includedInDeck: false },
      ],
      cards: [
        { quantity: 1, categories: ['Commander'], card: { collectorNumber: '12', edition: { editioncode: 'tst' }, oracleCard: { name: 'Grizzled Leader' } } },
        { quantity: 1, categories: ['Ramp'], card: { oracleCard: { name: 'Mossy Rock' } } },
        { quantity: 30, categories: [], card: { oracleCard: { name: 'Forest' } } },
        { quantity: 1, categories: ['Maybeboard'], card: { oracleCard: { name: 'Second Thoughts' } } },
        { quantity: 1, categories: ['Ramp'], deletedAt: '2024-01-01', card: { oracleCard: { name: 'Gone Card' } } },
      ],
    });
    expect(out).toEqual({
      name: 'Bears Forever',
      decklistText: '// commander\n1 Grizzled Leader (TST) 12\n// deck\n1 Mossy Rock\n30 Forest\n',
    });
  });
  it('is null for a deck with no cards', () => {
    expect(archidektToDecklist({ name: 'x', cards: [] })).toBeNull();
  });
});

describe('moxfieldToDecklist', () => {
  it('reads commanders and mainboard, and nothing else', () => {
    const card = (name: string, quantity = 1, set?: string, cn?: string) => ({ quantity, card: { name, ...(set ? { set } : {}), ...(cn ? { cn } : {}) } });
    const out = moxfieldToDecklist({
      name: 'Two Heads',
      boards: {
        commanders: { cards: { a: card('First Head', 1, 'abc', '7'), b: card('Second Head') } },
        mainboard: { cards: { c: card('Pointy Stick', 1, 'xyz', '101a'), d: card('Island', 33) } },
        sideboard: { cards: { e: card('Spare Part') } },
      } as never,
    });
    expect(out?.decklistText).toBe('// commander\n1 First Head (ABC) 7\n1 Second Head\n// deck\n1 Pointy Stick (XYZ) 101a\n33 Island\n');
    expect(out?.name).toBe('Two Heads');
  });
});

describe('importDeckLink', () => {
  it('fetches the site API for the deck in the link', async () => {
    const seen: string[] = [];
    const res = await importDeckLink('https://moxfield.com/decks/Abc', async (input) => {
      seen.push(String(input));
      return new Response(JSON.stringify({ name: 'D', boards: { mainboard: { cards: { a: { quantity: 2, card: { name: 'Plains' } } } } } }));
    });
    expect(seen).toEqual(['https://api2.moxfield.com/v3/decks/all/Abc']);
    expect(res).toEqual({ ok: true, name: 'D', decklistText: '// deck\n2 Plains\n' });
  });
  it('maps private or missing decks, challenge pages and network errors', async () => {
    expect(await importDeckLink('https://archidekt.com/decks/1', reply({}, 404))).toEqual({ ok: false, error: 'not-found' });
    expect(await importDeckLink('https://archidekt.com/decks/1', reply({}, 403))).toEqual({ ok: false, error: 'not-found' });
    expect(await importDeckLink('https://moxfield.com/decks/a', reply('<html>Just a moment...</html>', 403))).toEqual({ ok: false, error: 'unreachable' });
    expect(await importDeckLink('https://archidekt.com/decks/1', reply('<html>Just a moment...</html>'))).toEqual({ ok: false, error: 'unreachable' });
    expect(await importDeckLink('https://archidekt.com/decks/1', async () => { throw new Error('down'); })).toEqual({ ok: false, error: 'unreachable' });
    expect(await importDeckLink('https://archidekt.com/decks/1', reply({ cards: [] }))).toEqual({ ok: false, error: 'empty' });
  });
  it('does not fetch anything for an unsupported link', async () => {
    let called = false;
    const res = await importDeckLink('https://tappedout.net/mtg-decks/x/', async () => { called = true; return new Response('{}'); });
    expect(res).toEqual({ ok: false, error: 'unsupported' });
    expect(called).toBe(false);
  });
  it('answers with HTTP statuses the client can tell apart', () => {
    expect(importResponse({ ok: true, name: 'n', decklistText: 't' })).toEqual({ status: 200, body: { name: 'n', decklistText: 't' } });
    expect(importResponse({ ok: false, error: 'not-found' }).status).toBe(404);
    expect(importResponse({ ok: false, error: 'unsupported' }).status).toBe(422);
    expect(importResponse({ ok: false, error: 'unreachable' }).status).toBe(502);
  });
});
