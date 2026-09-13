import { describe, expect, it } from 'vitest';
import type { GameEvent } from '@mtg-runner/engine';
import {
  APP_VERSION,
  buildBugReport,
  formatLogLines,
  seedFromLog,
  webhookProxyPath,
} from '../src/game/bugReport';

const started = (seed: number): GameEvent => ({
  type: 'gameStarted',
  seed,
  players: 4,
  format: 'commander',
});

describe('bugReport', () => {
  it('extracts seed from gameStarted', () => {
    expect(seedFromLog([])).toBeNull();
    expect(seedFromLog([started(99), { type: 'turnBegan', turn: 1, active: 0 }])).toBe(99);
  });

  it('puts the free-text description in the embed body', () => {
    const { body, markdown, seed } = buildBugReport({
      kind: 'sugestão',
      what: 'queria um botão de pular turno',
      name: 'Ana',
      context: {
        mode: 'solo',
        seat: 0,
        error: null,
        log: [started(42)],
      },
    });
    const embed = body.embeds[0]!;
    expect(embed.description).toBe('queria um botão de pular turno');
    expect(embed.title).toContain('sugestão');
    expect(seed).toBe(42);
    expect(embed.fields.some((f) => f.name === 'seed' && f.value === '42')).toBe(true);
    expect(embed.fields.some((f) => f.name === 'quem' && f.value === 'Ana')).toBe(true);
    expect(embed.fields.some((f) => f.name === 'versão' && f.value === APP_VERSION)).toBe(true);
    expect(markdown).toContain('queria um botão de pular turno');
  });

  it('truncates long event logs to the Discord field limit', () => {
    const log: GameEvent[] = [started(1)];
    for (let i = 0; i < 80; i++) {
      log.push({ type: 'turnBegan', turn: i + 1, active: 0 });
    }
    const { body, logText } = buildBugReport({
      kind: 'bug',
      what: 'travou',
      context: { mode: 'network', seat: 2, error: 'boom', log },
    });
    const logField = body.embeds[0]!.fields.find((f) => f.name === 'últimos eventos');
    expect(logField).toBeDefined();
    expect(logField!.value.length).toBeLessThanOrEqual(1024);
    // formatLogLines keeps the last 40 descriptive lines
    const lines = formatLogLines(log).split('\n');
    expect(lines.length).toBeLessThanOrEqual(40);
    expect(logText.split('\n').length).toBe(lines.length);
  });

  it('maps a Discord webhook URL onto the Vite proxy path', () => {
    expect(webhookProxyPath('https://discord.com/api/webhooks/1/abc')).toBe('/__discord_webhook/1/abc');
    expect(webhookProxyPath('https://example.com/nope')).toBeNull();
  });

  it('keeps embed description under Discord max', () => {
    const what = 'x'.repeat(5000);
    const { body } = buildBugReport({
      kind: 'ui',
      what,
      context: { mode: null, seat: null, error: null, log: [] },
    });
    expect(body.embeds[0]!.description.length).toBeLessThanOrEqual(4096);
    expect(body.embeds[0]!.title.length).toBeLessThanOrEqual(256);
  });
});
