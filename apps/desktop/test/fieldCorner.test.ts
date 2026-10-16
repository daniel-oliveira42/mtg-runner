import { describe, expect, it } from 'vitest';
import { CORNER_INSET, fieldCornerBox } from '../src/ui/fieldCorner';

describe('field corner', () => {
  const body = { top: 49, right: 1039, bottom: 600, left: 0 };

  it('sits under your bar and ends above your hand, at the right edge of your seat', () => {
    // 1280x600: your bar ends at 288, your hand starts at 482, your seat ends at 1035
    const box = fieldCornerBox({ top: 288, right: 1035, bottom: 482, left: 0 }, body, 1280);
    expect(box.top).toBe(288 + CORNER_INSET);
    expect(box.top + box.height).toBe(482 - CORNER_INSET);
    expect(box.right).toBe(1280 - 1035 + CORNER_INSET);
    expect(box.maxWidth).toBe(1035 - 2 * CORNER_INSET);
  });

  it('falls back to the board when no seat is measured', () => {
    const box = fieldCornerBox(null, body, 1280);
    expect(box.top).toBe(body.top + CORNER_INSET);
    expect(box.top + box.height).toBe(body.bottom - CORNER_INSET);
    expect(box.right).toBe(1280 - body.right + CORNER_INSET);
  });

  it('never has a negative size on a field squeezed shut', () => {
    const box = fieldCornerBox({ top: 300, right: 400, bottom: 300, left: 395 }, body, 1280);
    expect(box.height).toBe(0);
    expect(box.maxWidth).toBe(0);
  });
});
