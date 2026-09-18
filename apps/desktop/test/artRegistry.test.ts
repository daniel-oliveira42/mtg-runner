import { describe, expect, it } from 'vitest';
import { artOf, artVersion, registerArt, subscribeArt } from '../src/game/artRegistry';

describe('art registry (ADR-055)', () => {
  it('serves art registered by oracle id', () => {
    registerArt({ art: { 'oracle-bolt': 'https://cdn/bolt.jpg' } });
    expect(artOf('oracle-bolt')).toBe('https://cdn/bolt.jpg');
  });

  it('prefers the printing the deck named over the card default', () => {
    registerArt({
      art: { 'oracle-sol': 'https://cdn/sol-default.jpg' },
      printArt: { 'print-ltr': 'https://cdn/sol-ltr.jpg' },
    });
    expect(artOf('oracle-sol')).toBe('https://cdn/sol-default.jpg');
    expect(artOf('oracle-sol', 0, 'print-ltr')).toBe('https://cdn/sol-ltr.jpg');
  });

  it('falls back to the card default when that printing has no art', () => {
    registerArt({ art: { 'oracle-sol': 'https://cdn/sol-default.jpg' } });
    expect(artOf('oracle-sol', 0, 'print-unknown')).toBe('https://cdn/sol-default.jpg');
  });

  it('serves the back face by oracle id and by printing', () => {
    registerArt({
      art: { 'oracle-dfc': 'https://cdn/front.jpg' },
      artBack: { 'oracle-dfc': 'https://cdn/back.jpg' },
      printArt: { 'print-dfc': 'https://cdn/print-front.jpg' },
      printArtBack: { 'print-dfc': 'https://cdn/print-back.jpg' },
    });
    expect(artOf('oracle-dfc', 1)).toBe('https://cdn/back.jpg');
    expect(artOf('oracle-dfc', 1, 'print-dfc')).toBe('https://cdn/print-back.jpg');
  });

  it('notifies subscribers only when something actually changed', () => {
    let calls = 0;
    const stop = subscribeArt(() => calls++);
    registerArt({ art: { 'oracle-new': 'https://cdn/new.jpg' } });
    expect(calls).toBe(1);
    const version = artVersion();
    registerArt({ art: { 'oracle-new': 'https://cdn/new.jpg' } });
    expect(calls).toBe(1);
    expect(artVersion()).toBe(version);
    stop();
    registerArt({ art: { 'oracle-later': 'https://cdn/later.jpg' } });
    expect(calls).toBe(1);
  });

  it('has no art for a card nobody registered', () => {
    expect(artOf('oracle-unheard-of')).toBeUndefined();
  });
});
