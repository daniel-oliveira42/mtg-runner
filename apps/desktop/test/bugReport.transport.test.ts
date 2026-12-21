import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { buildFeedback, postFeedback } from '../src/game/bugReport';

const edge = vi.hoisted(() => ({ url: null as string | null }));
vi.mock('../src/game/edgeBase', () => ({ edgeHttpBase: () => edge.url }));
const report = buildFeedback({ kind: 'ui', what: 'Teste local do relato', reporter: 'Teste',
  context: { mode: 'solo', seat: 0, error: null, log: [], seed: 42,
    diagnosticLines: ['Turno 2: Beto compra uma carta'] } });

describe('feedback transport contract', () => {
  const writeText = vi.fn().mockResolvedValue(undefined);
  beforeEach(() => {
    edge.url = 'https://worker.test';
    writeText.mockClear();
    vi.stubGlobal('navigator', { clipboard: { writeText } });
  });
  afterEach(() => vi.unstubAllGlobals());
  it('POSTs the unchanged payload and accepts issue/thread links', async () => {
    const fetch = vi.fn().mockResolvedValue(new Response(JSON.stringify({
      issueNumber: 7, issueUrl: 'https://github.test/issues/7', threadUrl: 'https://discord.test/thread/7',
    }), { status: 200 }));
    vi.stubGlobal('fetch', fetch);
    const result = await postFeedback(report.payload, report.markdown);
    expect(fetch).toHaveBeenCalledWith('https://worker.test/feedback', expect.objectContaining({
      method: 'POST', body: JSON.stringify(report.payload), credentials: 'same-origin',
    }));
    expect(result).toEqual({ ok: true, issueNumber: 7, issueUrl: 'https://github.test/issues/7', threadUrl: 'https://discord.test/thread/7' });
    expect(writeText).not.toHaveBeenCalled();
  });
  it('copies the complete report when the Worker is unavailable', async () => {
    vi.stubGlobal('fetch', vi.fn().mockRejectedValue(new Error('offline')));
    expect(await postFeedback(report.payload, report.markdown)).toEqual({ ok: false, error: 'offline', copied: true });
    expect(writeText).toHaveBeenCalledWith(report.markdown);
  });
  it('accepts a private triage receipt without GitHub or Discord links', async () => {
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(Response.json({ triageId: '987654321098765432' })));
    expect(await postFeedback(report.payload, report.markdown)).toEqual({ ok: true, triageId: '987654321098765432' });
    expect(writeText).not.toHaveBeenCalled();
  });
  it('copies without making a request when no Worker is configured', async () => {
    edge.url = null;
    const fetch = vi.fn(); vi.stubGlobal('fetch', fetch);
    expect(await postFeedback(report.payload, report.markdown)).toMatchObject({ ok: false, copied: true });
    expect(fetch).not.toHaveBeenCalled();
  });
  it('reports failed clipboard access without losing the form data', async () => {
    edge.url = null;
    writeText.mockRejectedValueOnce(new Error('denied'));
    expect(await postFeedback(report.payload, report.markdown)).toMatchObject({ ok: false, copied: false });
    expect(report.markdown).toContain('Teste local do relato');
  });
});
