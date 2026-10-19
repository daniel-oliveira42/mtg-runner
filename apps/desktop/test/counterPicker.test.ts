import { describe, expect, it } from 'vitest';
import { renderToStaticMarkup } from 'react-dom/server';
import { createElement } from 'react';
import { SUPPORTED_KEYWORDS } from '@mtg-runner/engine';
import { CounterPicker } from '../src/ui/CounterPicker';
import { KEYWORD_LABEL } from '../src/ui/statusItems';

const render = (has: (k: string) => boolean = () => false) =>
  renderToStaticMarkup(createElement(CounterPicker, { has, onKeyword: () => {}, onAdd: () => {} }));

describe('CounterPicker', () => {
  it('offers every supported ability as an on/off toggle, plus a named counter with a quantity', () => {
    const html = render();
    expect(SUPPORTED_KEYWORDS.size).toBe(15);
    expect((html.match(/<button/g) ?? [])).toHaveLength(16);
    for (const keyword of SUPPORTED_KEYWORDS) expect(html).toContain(`title="${KEYWORD_LABEL[keyword]}"`);
    expect(html).toContain('aria-label="novo marcador"');
    expect(html).toContain('aria-label="quantidade do novo marcador"');
    // P/T is edited directly in the card menu, not made up as a counter here
    expect(html).not.toContain('aria-label="poder"');
  });

  it('marks the abilities already on', () => {
    const html = render((k) => k === 'flying');
    expect(html.match(/aria-pressed="true"/g)).toHaveLength(1);
    expect(html).toMatch(/aria-pressed="true" title="voar"/);
  });
});
