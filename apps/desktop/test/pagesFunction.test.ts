import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

const FILE = 'api/edge/[[path]].ts';

describe('Pages /api/edge Function', () => {
  it('Git root and apps/desktop copies stay identical', () => {
    const root = readFileSync(`functions/${FILE}`, 'utf8');
    const desktop = readFileSync(`apps/desktop/functions/${FILE}`, 'utf8');
    expect(desktop).toBe(root);
  });
});
