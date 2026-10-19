import { expect, it } from 'vitest';
import { parseEditableNumber } from '../src/ui/EditableNumber';

it('accepts signed life and P/T but only non-negative counter quantities', () => {
  expect(parseEditableNumber(' -12 ')).toBe(-12);
  expect(parseEditableNumber('0', 0)).toBe(0);
  for (const text of ['', '-', '1.5', 'abc', '9007199254740992']) expect(parseEditableNumber(text)).toBeNull();
  expect(parseEditableNumber('-1', 0)).toBeNull();
});
