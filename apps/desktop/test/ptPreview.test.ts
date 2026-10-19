import { describe, expect, it, afterEach } from 'vitest';
import { beginPtEdit, clearPtPreviews, confirmPtEdit, ptPreviewOf, settlePtPreview } from '../src/ui/ptPreview';

afterEach(() => clearPtPreviews());

describe('P/T preview', () => {
  it('shows the typed pair until the animated view matches it', () => {
    const id = beginPtEdit(7, { power: 5, toughness: 5 });
    expect(ptPreviewOf(7)).toEqual({ power: 5, toughness: 5 });
    settlePtPreview({ battlefield: [{ objectId: 7, power: 2, toughness: 2 }] });
    expect(ptPreviewOf(7)).toEqual({ power: 5, toughness: 5 });
    confirmPtEdit(id, true);
    settlePtPreview({ battlefield: [{ objectId: 7, power: 5, toughness: 5 }] });
    expect(ptPreviewOf(7)).toBeNull();
  });

  it('drops a refused edit and keeps a newer one on the same card', () => {
    const first = beginPtEdit(7, { power: 4, toughness: 4 });
    beginPtEdit(7, { power: 9, toughness: 9 });
    confirmPtEdit(first, false);
    expect(ptPreviewOf(7)).toEqual({ power: 9, toughness: 9 });
    const latest = beginPtEdit(7, { power: 1, toughness: 1 });
    confirmPtEdit(latest, false);
    expect(ptPreviewOf(7)).toBeNull();
  });
});