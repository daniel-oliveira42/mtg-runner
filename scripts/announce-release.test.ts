import { describe, expect, it } from 'vitest';
import { classifyNotes, nextVersion, releaseHeaders, sentenceCase } from './announce-release';

describe('releaseHeaders', () => {
  it('sends CI its own release secret next to the proxy secret', () => {
    expect(releaseHeaders({ EDGE_PROXY_SECRET: 's3cret', RELEASE_SECRET: 'r3lease' })).toEqual({
      'Content-Type': 'application/json',
      'X-Mesao-Proxy-Secret': 's3cret',
      'X-Mesao-Release-Secret': 'r3lease',
    });
  });

  it('skips the announcement when the runner lacks either secret', () => {
    expect(releaseHeaders({ EDGE_PROXY_SECRET: 's3cret' })).toBeNull();
    expect(releaseHeaders({ RELEASE_SECRET: 'r3lease' })).toBeNull();
    expect(releaseHeaders({})).toBeNull();
  });
});

describe('classifyNotes', () => {
  it('keeps silent changes out of later replayed ranges, without hiding other notes', () => {
    expect(classifyNotes([
      'feat: ajustes internos [skip announce]',
      'fix(ui): ajuste reservado [SKIP ANNOUNCE]',
      'chore: ajustes internos [skip announce]',
      'feat: nova opção de mesa',
    ])).toEqual({ highlights: ['Nova opção de mesa'], fixes: [] });
  });
  it('sorts feat: into highlights and fix: into fixes, stripping the prefix', () => {
    expect(classifyNotes(['feat: novo tema escuro', 'fix: corrige o combate'])).toEqual({
      highlights: ['Novo tema escuro'],
      fixes: ['Corrige o combate'],
    });
  });

  it('handles a conventional-commit scope', () => {
    expect(classifyNotes(['feat(ui): novo tema escuro'])).toEqual({
      highlights: ['Novo tema escuro'],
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

describe('sentenceCase', () => {
  it('uppercases the first letter and preserves acronyms', () => {
    expect(sentenceCase('novo tema escuro')).toBe('Novo tema escuro');
    expect(sentenceCase('UI mais clara')).toBe('UI mais clara');
  });
});

describe('nextVersion', () => {
  it('increments the previous changelog patch version', () => {
    expect(nextVersion('0.0.1+abc1234', '0.0.1')).toBe('0.0.2');
    expect(nextVersion('1.4.9+abc1234', '0.0.1')).toBe('1.4.10');
  });

  it('uses the package version when there is no valid previous release', () => {
    expect(nextVersion(undefined, '0.0.1')).toBe('0.0.1');
    expect(nextVersion('not-semver', '0.0.1')).toBe('0.0.1');
  });
});
