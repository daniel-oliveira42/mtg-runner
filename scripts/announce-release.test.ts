import { describe, expect, it } from 'vitest';
import { classifyNotes } from './announce-release';

describe('classifyNotes', () => {
  it('sorts feat: into highlights and fix: into fixes, stripping the prefix', () => {
    expect(classifyNotes(['feat: novo tema escuro', 'fix: corrige o combate'])).toEqual({
      highlights: ['novo tema escuro'],
      fixes: ['corrige o combate'],
    });
  });

  it('handles a conventional-commit scope', () => {
    expect(classifyNotes(['feat(ui): novo tema escuro'])).toEqual({
      highlights: ['novo tema escuro'],
      fixes: [],
    });
  });

  it('drops internal commit types and subjects without a recognized prefix', () => {
    expect(
      classifyNotes([
        'chore: bump deps',
        'refactor: update Controls component',
        'docs: fix typo',
        'sem prefixo nenhum',
      ]),
    ).toEqual({ highlights: [], fixes: [] });
  });

  it('drops entries with no text after the colon', () => {
    expect(classifyNotes(['feat:', 'fix:   '])).toEqual({ highlights: [], fixes: [] });
  });
});
