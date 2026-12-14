import { describe, expect, it } from 'vitest';
import type { GameEvent } from '@mtg-runner/engine';
import { APP_VERSION, buildFeedback, formatLogLines } from '../src/game/bugReport';

const started = (): GameEvent => ({
  type: 'gameStarted',
  players: 4,
  format: 'commander',
});

describe('bugReport', () => {
  it('uses the retained seed and resolved seat-safe lines after the raw log rolls over', () => {
    const lines = Array.from({ length: 60 }, (_, i) => `Turno ${i}: Ana joga Plains`);
    const report = buildFeedback({ kind: 'bug', what: 'O campo ficou ilegível',
      context: { mode: 'solo', seat: 0, error: null, log: [], seed: 42, diagnosticLines: lines } });
    expect(report.seed).toBe(42);
    expect(report.logText.split('\n')).toHaveLength(40);
    expect(report.logText).toContain('Turno 20: Ana joga Plains');
    expect(report.payload.summary).toBe('O campo ficou ilegível');
    expect(report.payload.summary).not.toContain('Plains');
    expect(report.payload.body).toContain('<details>');
    expect(report.markdown).toContain('Ana joga Plains');
  });
  it('never reads a seed out of the log — gameStarted carries none', () => {
    const { seed, payload } = buildFeedback({
      kind: 'bug', what: 'x', context: { mode: 'network', seat: 1, error: null, log: [started()] },
    });
    expect(seed).toBeNull();
    expect(payload.body).not.toContain('- seed:');
  });

  it('keeps a stale solo seed out of an online report and its clipboard copy', () => {
    const report = buildFeedback({ kind: 'bug', what: 'x',
      context: { mode: 'network', seat: 0, error: null, log: [], seed: 42 } });
    expect(report.seed).toBeNull();
    expect(report.payload.body).not.toContain('- seed:');
    expect(report.markdown).not.toContain('- seed:');
  });

  it('opens the issue body with the free text and annexes the diagnostics', () => {
    const { payload, markdown, seed } = buildFeedback({
      kind: 'sugestão',
      what: 'queria um botão de pular turno',
      reporter: 'Ana',
      context: { mode: 'solo', seat: 0, error: null, log: [started()], seed: 42 },
    });
    expect(payload.body.startsWith('queria um botão de pular turno')).toBe(true);
    expect(payload.title).toContain('sugestão');
    expect(payload.summary).toBe('queria um botão de pular turno');
    expect(payload.reporter).toBe('Ana');
    expect(payload.version).toBe(APP_VERSION);
    expect(seed).toBe(42);
    expect(payload.body).toContain('- seed: `42`');
    expect(payload.body).toContain('- quem: Ana');
    expect(markdown).toContain('queria um botão de pular turno');
  });

  it('keeps the details block balanced', () => {
    const { payload } = buildFeedback({
      kind: 'bug',
      what: 'travou',
      context: { mode: 'network', seat: 2, error: 'boom', log: [started()] },
    });
    expect(payload.body.match(/<details>/g)).toHaveLength(1);
    expect(payload.body.match(/<\/details>/g)).toHaveLength(1);
    expect(payload.body.indexOf('<details>')).toBeLessThan(payload.body.indexOf('</details>'));
    expect(payload.body).toContain('**erro na mesa**');
  });

  it('caps the log at the last 40 descriptive lines', () => {
    const log: GameEvent[] = [started()];
    for (let i = 0; i < 80; i++) log.push({ type: 'turnBegan', turn: i + 1, active: 0 });
    const { logText } = buildFeedback({
      kind: 'bug',
      what: 'travou',
      context: { mode: 'network', seat: 2, error: null, log },
    });
    const lines = formatLogLines(log).split('\n');
    expect(lines.length).toBeLessThanOrEqual(40);
    expect(logText.split('\n').length).toBe(lines.length);
  });

  it('bounds the title and the summary for very long reports', () => {
    const { payload } = buildFeedback({
      kind: 'ui',
      what: 'x'.repeat(50_000),
      context: { mode: null, seat: null, error: null, log: [] },
    });
    expect(payload.title.length).toBeLessThanOrEqual(240);
    expect(payload.summary.length).toBeLessThanOrEqual(1_200);
    expect(payload.body.length).toBeLessThan(25_000);
  });

  it('omits quem when nobody typed a name', () => {
    const { payload } = buildFeedback({
      kind: 'regra',
      what: 'trample passou errado',
      context: { mode: 'solo', seat: 1, error: null, log: [] },
    });
    expect(payload.reporter).toBeNull();
    expect(payload.body).not.toContain('- quem:');
    expect(payload.body).not.toContain('- seed:');
  });
});
