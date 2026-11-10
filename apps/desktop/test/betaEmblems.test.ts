import { createElement, type ReactNode } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it, vi } from 'vitest';
import { betaProgress } from '../../../shared/betaHonors';
import { BetaMedal } from '../src/ui/BetaMedal';
import { BetaHonors, BetaProfileBadge } from '../src/ui/BetaHonors';

vi.mock('../src/game/betaHonors', () => ({
  useBetaHonors: () => ({ status: 'ready', data: {
    open: true,
    selfId: 'founder-leo',
    members: [
      { id: 'founder-di', name: 'Di', days: 3 },
      { id: 'founder-edu', name: 'Edu', days: 7 },
      { id: 'founder-leo', name: 'Leo', days: 30 },
      { id: 'honorable-jean', name: 'Jean', days: 1 },
    ],
  } }),
  fetchBetaHonors: vi.fn(),
}));
vi.mock('../src/game/accessIdentity', () => ({ useAccessIdentity: () => null }));
vi.mock('../src/ui/Dialog', () => ({ Dialog: ({ children }: { children: ReactNode }) => children }));

const renderMedal = (memberId: string, days: number) => renderToStaticMarkup(createElement(BetaMedal, { memberId, level: betaProgress(days).level }));
const symbolMarkup = (html: string) => /<g data-beta-symbol="[^"]+"[^>]*>(.*?)<\/g>/s.exec(html)![1];

describe('permanent personal beta emblems', () => {
  it.each([
    ['founder-leo', 'frog'], ['founder-di', 'angel'], ['founder-edu', 'grave'], ['honorable-jean', 'quill'],
  ])('keeps %s as %s while each earned frame evolves', (id, symbol) => {
    const medals = [0, 1, 3, 7, 15, 30, 100].map(days => renderMedal(id, days));
    for (const html of medals) {
      expect(html).toContain(`data-beta-symbol="${symbol}"`);
      expect(symbolMarkup(html)).toBe(symbolMarkup(medals[0]!));
    }
    expect(medals[0]).toContain('data-beta-frame="0"');
    expect(medals[5]).toContain('data-beta-frame="4"');
    expect(medals[0]).not.toEqual(medals[5]);
  });

  it('does not give a personal tribute emblem to an unrelated account', () => {
    expect(renderMedal('unrelated-account', 30)).toContain('data-beta-symbol="spark"');
  });

  it('removes the level gallery, keeping the honorees and their frame progression', () => {
    const html = renderToStaticMarkup(createElement(BetaHonors, { onClose: () => {} }));
    expect(html).not.toContain('Lendas do beta');
    expect(html).not.toContain('beta-milestones');
    expect(html).not.toContain('Lenda do beta');
    expect(html).toContain('Moldura lendária');
    expect(html).toContain('Menção honrosa');
    for (const symbol of ['frog', 'angel', 'grave', 'quill']) expect(html).toContain(`data-emblem="${symbol}"`);
    const profile = renderToStaticMarkup(createElement(BetaProfileBadge));
    expect(profile).toContain('data-emblem="frog"');
    expect(profile).toContain('Moldura lendária');
  });
});
