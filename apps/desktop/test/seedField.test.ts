import { describe, expect, it } from 'vitest';
import { parseSeedInput } from '../src/ui/SeedField';

describe('parseSeedInput', () => {
  it('treats blank as random (undefined)', () => {
    expect(parseSeedInput('')).toBeUndefined();
    expect(parseSeedInput('   ')).toBeUndefined();
  });

  it('accepts non-negative integers', () => {
    expect(parseSeedInput('0')).toBe(0);
    expect(parseSeedInput('42')).toBe(42);
    expect(parseSeedInput(' 99 ')).toBe(99);
  });

  it('rejects anything that is not digits', () => {
    expect(parseSeedInput('4.2')).toBe('invalid');
    expect(parseSeedInput('-1')).toBe('invalid');
    expect(parseSeedInput('abc')).toBe('invalid');
    expect(parseSeedInput('1e3')).toBe('invalid');
  });
});
