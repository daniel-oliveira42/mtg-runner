/**
 * Multi-seat driver for validating the manual table headless.
 *
 * `pnpm table:drive serve [--seats 4] [--w 1280] [--h 600] [--probe scripts/perf-probe.js] [--cpu 4]` keeps one
 * headless Chrome context per seat (isolated sessionStorage, so each holds its own seat token) behind
 * http://127.0.0.1:9333. `--probe` runs a script in every page before its own (perf-probe.js measures frames,
 * long animation frames and React renders); `--cpu` slows every page's CPU by that factor, as a notebook would.
 * Every other subcommand is a client call to that server:
 *
 *   setup [--decks "Nome A,Nome B"] [--names "Jean,Ana"] [--rule random]
 *                                                    room through the real UI, roll, keep hands; the last seat
 *                                                    picks the random rule and seat 0 starts
 *   crowd [--n 14]                                   each seat searches N cards onto its battlefield
 *   state                                            topbar / sheet / dialog / banners per seat
 *   cards <seat>                                     own cards with centre coordinates
 *   shot <seat> [name]                               PNG in the OS temp dir (path printed)
 *   eval <seat> <file.js>                            async function body run in the seat's page
 *   click <seat> <selector | x,y> [--button right] [--mod Shift]
 *   hover <seat> <x,y> · key <seat> <key> · drag <seat> <x,y> <x,y> [--button right] [--mod Shift]
 *   goto <seat> <url> · reload <seat> · tab <seat> [url] · close <seat> · add · viewport <seat|all> <w> <h> · logs · stop
 *   cpu <seat|all> <rate>                            CPU throttling from now on (1 turns it off)
 *   profile <seat> start|stop                        CPU profile of the seat's page; stop prints the .cpuprofile path
 *   ws                                               WebSocket frames and KB each seat received since the last call
 *   uncache <seat>                                   empties the seat's HTTP cache (card art cold again)
 *
 * `tab` closes the seat's tab and opens another in the same browser (its localStorage stays); `close` drops the
 * whole context, as if that browser were gone, and `add` opens a new one (another device).
 *
 * Needs Vite on :1420 (`pnpm --filter @mtg-runner/desktop dev`) and the local edge on :8787 (`pnpm edge:dev`).
 * The in-app browser pane cannot stand in for this: a hidden pane stops requestAnimationFrame and the pregame
 * buttons never enable.
 *
 * playwright-core is deliberately not a dependency (it would touch the lockfile, which triggers an edge deploy).
 * The script imports it from PLAYWRIGHT_CORE (path to its index.mjs), from node_modules if present, or from the
 * npx cache — run `npx -y playwright-core@1.63 --version` once to put it there. Chrome must be installed.
 */
import http from 'node:http';
import { existsSync, mkdirSync, readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { homedir, tmpdir } from 'node:os';
import { join, resolve, sep } from 'node:path';
import { pathToFileURL } from 'node:url';

/** TABLE_DRIVE_PORT runs a second driver beside one already serving (both `serve` and the client calls read it) */
const PORT = Number(process.env.TABLE_DRIVE_PORT ?? 9333);
const BASE = process.env.TABLE_URL ?? 'http://localhost:1420/';
const SHOTS = join(tmpdir(), 'mesao-table-drive');

type Flags = Record<string, string>;

function parse(argv: string[]): { pos: string[]; flags: Flags } {
  const pos: string[] = [];
  const flags: Flags = {};
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i]!;
    if (a.startsWith('--')) {
      const next = argv[i + 1];
      if (next !== undefined && !next.startsWith('--')) {
        flags[a.slice(2)] = next;
        i++;
      } else flags[a.slice(2)] = 'true';
    } else pos.push(a);
  }
  return { pos, flags };
}

// ---------------------------------------------------------------- server

async function loadPlaywright(): Promise<any> {
  const candidates: string[] = [];
  if (process.env.PLAYWRIGHT_CORE) candidates.push(process.env.PLAYWRIGHT_CORE);
  candidates.push(resolve('node_modules/playwright-core/index.mjs'));
  const caches = [
    join(process.env.LOCALAPPDATA ?? '', 'npm-cache', '_npx'),
    join(homedir(), '.npm', '_npx'),
  ];
  for (const dir of caches) {
    if (!existsSync(dir)) continue;
    for (const hash of readdirSync(dir)) candidates.push(join(dir, hash, 'node_modules', 'playwright-core', 'index.mjs'));
  }
  for (const c of candidates) {
    if (existsSync(c)) return import(pathToFileURL(c).href);
  }
  throw new Error('playwright-core não encontrado: defina PLAYWRIGHT_CORE ou rode `npx -y playwright-core@1.63 --version`');
}

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

/** Snippets run inside the page; plain strings so this file needs no DOM types. */
const JS = {
  dismiss: `for (let i = 0; i < 4; i++) {
      const b = [...document.querySelectorAll('button')].find((x) => /^(entendi|Pular)$/.test(x.innerText.trim()));
      if (!b) break; b.click(); await new Promise((r) => setTimeout(r, 400));
    } return 'ok';`,
  state: `const t = (s) => (s ?? '').replace(/\\s+/g, ' ').trim(); const q = (s) => document.querySelector(s);
    return { top: t(q('.topbar')?.innerText).slice(0, 200), sheet: t(q('.sheet')?.innerText).slice(0, 100) || null,
      dialog: t(q('.manual-modal, .prompt-modal, [role="dialog"]')?.innerText).slice(0, 140) || null,
      banners: [...document.querySelectorAll('[class*="toast"], [class*="banner"]')].map((e) => t(e.innerText).slice(0, 120)).filter(Boolean) };`,
  cards: `const you = document.querySelector('.seat--you'); if (!you) return 'sem mesa';
    return [...you.querySelectorAll('.card')].map((c) => { const b = c.getBoundingClientRect();
      const name = c.querySelector('img')?.alt || c.innerText.slice(0, 24).replace(/\\n/g, ' ');
      const zone = c.closest('[data-zone]')?.dataset.zone ?? 'campo';
      return name + ' | ' + zone + ' | ' + Math.round(b.left + b.width / 2) + ',' + Math.round(b.top + b.height / 2); }).join('\\n');`,
  pick: (n: number) => `const sheet = document.querySelector('.sheet'); if (!sheet) return 0;
    [...sheet.querySelectorAll('button')].find((b) => b.innerText.trim() === 'campo')?.click();
    await new Promise((r) => setTimeout(r, 200));
    const cells = [...new Set([...sheet.querySelectorAll('img[alt]')].map((i) => i.closest('button, [role="button"], li, .card')).filter(Boolean))]
      .filter((c) => !c.closest('aside'));
    let k = 0; for (const c of cells) { if (k >= ${n}) break; c.click(); k++; await new Promise((r) => setTimeout(r, 60)); }
    return k;`,
};

async function serve(flags: Flags): Promise<void> {
  const pw = await loadPlaywright();
  const w = Number(flags.w ?? 1280);
  const h = Number(flags.h ?? 600);
  const browser = await pw.chromium.launch({ channel: 'chrome', headless: true });
  const ctxs: any[] = [];
  const pages: any[] = [];
  const logs: string[] = [];
  /** bytes of each WebSocket frame each seat received since the last `ws` call */
  const wsIn: number[][] = [];
  const wsHead: string[][] = [];
  mkdirSync(SHOTS, { recursive: true });
  let shotN = 0;

  async function addSeat(): Promise<number> {
    const ctx = await browser.newContext({ viewport: { width: w, height: h }, deviceScaleFactor: 1 });
    if (flags.probe) await ctx.addInitScript({ path: resolve(flags.probe) });
    const i = pages.length;
    ctxs.push(ctx);
    pages.push(await openTab(i));
    return i;
  }
  async function openTab(i: number): Promise<any> {
    const page = await ctxs[i].newPage();
    if (flags.cpu) await throttle(page, Number(flags.cpu));
    page.on('console', (m: any) => { if (m.type() === 'error') logs.push(`[${i}] ${m.text()}`); });
    page.on('pageerror', (e: Error) => logs.push(`[${i}] pageerror: ${e.message}`));
    page.on('websocket', (ws: any) => ws.on('framereceived', ({ payload }: { payload: string | Buffer }) => {
      (wsIn[i] ??= []).push(payload.length);
      (wsHead[i] ??= []).push(String(payload).slice(0, 90));
    }));
    return page;
  }
  for (let i = 0; i < Number(flags.seats ?? 4); i++) await addSeat();

  const cdps = new Map<any, any>();
  async function cdp(page: any) {
    if (!cdps.has(page)) cdps.set(page, await page.context().newCDPSession(page));
    return cdps.get(page);
  }
  async function throttle(page: any, rate: number) {
    await (await cdp(page)).send('Emulation.setCPUThrottlingRate', { rate });
  }
  const run = (seat: number, body: string) => pages[seat].evaluate(`(async () => { ${body} })()`);
  const point = (s: string) => s.split(',').map(Number) as [number, number];
  async function withMods(page: any, mods: string | undefined, fn: () => Promise<void>) {
    const list = mods ? mods.split('+') : [];
    for (const m of list) await page.keyboard.down(m);
    await fn();
    for (const m of list) await page.keyboard.up(m);
  }
  async function waitFor(seat: number, body: string, ms = 30_000): Promise<boolean> {
    for (const end = Date.now() + ms; Date.now() < end; await sleep(300)) if (await run(seat, body)) return true;
    return false;
  }

  const handlers: Record<string, (pos: string[], f: Flags) => Promise<unknown>> = {
    async setup(_pos, f) {
      const n = pages.length;
      const p0 = pages[0];
      await p0.goto(BASE);
      await sleep(2000);
      await run(0, JS.dismiss);
      await p0.click('text=Jogar online');
      await p0.locator('.online-mode__choices button', { hasText: 'Criar sala' }).first().click();
      await p0.waitForSelector('.decktile', { timeout: 15_000 });
      const url: string = p0.url();
      const decks = f.decks?.split(',').map((d) => d.trim());
      const names = f.names?.split(',').map((d) => d.trim());
      const pickDeck = async (s: number) => {
        // the nickname goes with the claim on Enter (NicknameField)
        if (names?.[s]) {
          await pages[s].fill('.nickname__input', names[s]);
          await pages[s].press('.nickname__input', 'Enter');
          await sleep(300);
        }
        await (decks?.[s] ? pages[s].click(`.decktile:has-text("${decks[s]}")`) : pages[s].locator('.decktile').nth(s).click());
      };
      await pickDeck(0);
      for (let s = 1; s < n; s++) {
        await pages[s].goto(url);
        await pages[s].waitForSelector('.decktile', { timeout: 15_000 });
        await run(s, JS.dismiss);
        await pickDeck(s);
      }
      await sleep(1500);
      let ruleSeen: string | undefined;
      if (f.rule === 'random') {
        // the last seat picks it and seat 0 starts: the rule is the room's, not the starter's
        const last = n - 1;
        await run(last, `[...document.querySelectorAll('button, summary')].find((x) => /Regras e quem começa/.test(x.innerText))?.click(); return 1;`);
        await sleep(300);
        await pages[last].click('text=Sorteio');
        const synced = await waitFor(0, `return /sorteia/.test(document.querySelector('.matchopts__peek')?.innerText ?? '');`, 10_000);
        ruleSeen = synced ? 'assento 0 viu o sorteio' : 'assento 0 NÃO viu o sorteio';
      }
      const lobbySeats = await Promise.all(pages.map((_, s) => run(s, `return [...document.querySelectorAll('.plinth__seat')].map((e) => e.innerText).join(' · ');`)));
      await p0.locator('button', { hasText: 'Começar (' }).click();
      for (let s = 0; s < n; s++) {
        if (f.rule !== 'random') {
          await waitFor(s, `const b = document.querySelector('.firstplayer__roll'); if (b) b.click(); return !!b;`, 20_000);
        }
      }
      for (let s = 0; s < n; s++) {
        await waitFor(s, `const b = [...document.querySelectorAll('button')].find((x) => /Manter mão/.test(x.innerText));
          if (b && !b.disabled) { b.click(); return true; } return false;`, 40_000);
      }
      await sleep(4000);
      return { invite: url, lobbySeats, ruleSeen, seats: await Promise.all(pages.map((_, s) => run(s, JS.state))) };
    },
    async crowd(_pos, f) {
      const n = Number(f.n ?? 14);
      const out: unknown[] = [];
      for (let s = 0; s < pages.length; s++) {
        const p = pages[s];
        await waitFor(s, `return !document.querySelector('.sheet') && !/Aguardando/.test(document.querySelector('.topbar')?.innerText ?? '');`);
        await p.keyboard.press('z');
        await p.locator('.manual-modal button', { hasText: /^Buscar$/ }).click();
        const opened = await waitFor(s, `return !!document.querySelector('.sheet');`);
        if (!opened) { out.push(`assento ${s}: folha não abriu`); continue; }
        out.push(`assento ${s}: ${await run(s, JS.pick(n))} cartas`);
        await p.keyboard.press('Enter');
        await waitFor(s, `return !document.querySelector('.sheet');`);
      }
      return out;
    },
    async state() { return Promise.all(pages.map((_, s) => run(s, JS.state).catch((e: Error) => e.message))); },
    async cards([seat]) { return run(Number(seat), JS.cards); },
    async shot([seat, name]) {
      const path = join(SHOTS, `${String(++shotN).padStart(3, '0')}-s${seat}-${name ?? 'shot'}.png`);
      // the name stays verbatim; it only may not lead the file out of the captures folder
      if (!resolve(path).startsWith(resolve(SHOTS) + sep)) throw new Error(`captura fora de ${SHOTS}: ${path}`);
      await pages[Number(seat)].screenshot({ path });
      return path;
    },
    async eval([seat, file]) {
      // a UNC path would make the server open a remote share (and offer it the user's credentials)
      if (/^[\\/]{2}/.test(file ?? '')) throw new Error(`eval só lê arquivos locais: ${file}`);
      return run(Number(seat), readFileSync(file!, 'utf8'));
    },
    async click([seat, target], f) {
      const p = pages[Number(seat)];
      await withMods(p, f.mod, async () => {
        if (/^\d+,\d+$/.test(target!)) { const [x, y] = point(target!); await p.mouse.click(x, y, { button: f.button ?? 'left' }); }
        else await p.click(target, { button: f.button ?? 'left', timeout: 5000 });
      });
      return 'ok';
    },
    async hover([seat, at]) { const [x, y] = point(at!); await pages[Number(seat)].mouse.move(x, y); return 'ok'; },
    async key([seat, key]) { await pages[Number(seat)].keyboard.press(key); return 'ok'; },
    async drag([seat, from, to], f) {
      const p = pages[Number(seat)];
      const [x1, y1] = point(from!);
      const [x2, y2] = point(to!);
      await withMods(p, f.mod, async () => {
        await p.mouse.move(x1, y1);
        await p.mouse.down({ button: f.button ?? 'left' });
        await p.mouse.move(x2, y2, { steps: 12 });
        await sleep(150);
        await p.mouse.up({ button: f.button ?? 'left' });
      });
      return 'ok';
    },
    async goto([seat, url]) { await pages[Number(seat)].goto(url); return 'ok'; },
    async reload([seat]) { await pages[Number(seat)].reload(); return 'ok'; },
    async tab([seat, url]) {
      const i = Number(seat);
      await pages[i].close();
      pages[i] = await openTab(i);
      if (url) await pages[i].goto(url);
      return 'aba nova';
    },
    async close([seat]) { await ctxs[Number(seat)].close(); return 'fechado'; },
    async add() { return addSeat(); },
    async viewport([seat, vw, vh]) {
      const targets = seat === 'all' ? pages : [pages[Number(seat)]];
      for (const p of targets) await p.setViewportSize({ width: Number(vw), height: Number(vh) });
      return 'ok';
    },
    async cpu([seat, rate]) {
      const targets = seat === 'all' ? pages : [pages[Number(seat)]];
      for (const p of targets) await throttle(p, Number(rate));
      return 'ok';
    },
    async profile([seat, op]) {
      const session = await cdp(pages[Number(seat)]);
      if (op === 'start') {
        await session.send('Profiler.enable');
        await session.send('Profiler.setSamplingInterval', { interval: 200 });
        await session.send('Profiler.start');
        return 'gravando';
      }
      const { profile } = await session.send('Profiler.stop');
      const path = join(SHOTS, `${String(++shotN).padStart(3, '0')}-s${seat}.cpuprofile`);
      writeFileSync(path, JSON.stringify(profile));
      return path;
    },
    async uncache([seat]) {
      const session = await cdp(pages[Number(seat)]);
      await session.send('Network.enable');
      await session.send('Network.clearBrowserCache');
      return 'cache vazio';
    },
    async ws() {
      return pages.map((_, s) => {
        const f = wsIn[s]?.splice(0) ?? [];
        const heads = wsHead[s]?.splice(0) ?? [];
        return { frames: f.length, kb: Math.round(f.reduce((a, b) => a + b, 0) / 1024), maxKb: Math.round(Math.max(0, ...f) / 1024), sizesKb: f.slice(-12).map((b) => Math.round(b / 1024)), heads: heads.slice(-6) };
      });
    },
    async logs() { return logs.splice(0); },
    async stop() { setTimeout(() => void browser.close().then(() => process.exit(0)), 50); return 'parando'; },
  };

  // only this script's own client may drive the browsers: a loopback Host (no DNS rebinding), no Origin and a JSON
  // body (a page open in the developer's browser can send neither without a preflight this server never answers)
  const hosts = new Set([new URL(`http://127.0.0.1:${PORT}`).host, new URL(`http://localhost:${PORT}`).host]);
  http
    .createServer((req, res) => {
      const type = (req.headers['content-type'] ?? '').split(';')[0]!.trim().toLowerCase();
      if (!hosts.has((req.headers.host ?? '').toLowerCase()) || req.headers.origin !== undefined || type !== 'application/json') {
        res.writeHead(403);
        res.end('table-drive: pedido recusado');
        return;
      }
      let body = '';
      req.on('data', (c) => (body += c));
      req.on('end', async () => {
        try {
          const { cmd, pos, flags: f } = JSON.parse(body) as { cmd: string; pos: string[]; flags: Flags };
          const handler = handlers[cmd];
          if (!handler) throw new Error(`comando desconhecido: ${cmd}`);
          // the answer first: a handler that throws must still get its 500, not a second writeHead
          const out = JSON.stringify((await handler(pos, f)) ?? null);
          res.writeHead(200, { 'content-type': 'application/json' });
          res.end(out);
        } catch (e) {
          res.writeHead(500);
          res.end(String((e as Error)?.stack ?? e));
        }
      });
    })
    .listen(PORT, '127.0.0.1', () => console.log(`table-drive: ${pages.length} assentos em ${w}×${h}, ouvindo em ${PORT}; capturas em ${SHOTS}`));
}

// ---------------------------------------------------------------- client

async function client(cmd: string, pos: string[], flags: Flags): Promise<void> {
  let res: Response;
  try {
    res = await fetch(`http://127.0.0.1:${PORT}/`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ cmd, pos, flags }),
    });
  } catch {
    console.error('table-drive: servidor fora do ar — rode `pnpm table:drive serve` em outro terminal');
    process.exit(1);
  }
  const text = await res.text();
  if (!res.ok) {
    console.error(text);
    process.exit(1);
  }
  const value: unknown = JSON.parse(text);
  console.log(typeof value === 'string' ? value : JSON.stringify(value, null, 1));
}

const { pos, flags } = parse(process.argv.slice(2));
const [cmd, ...rest] = pos;
if (!cmd) {
  console.log(readFileSync(new URL(import.meta.url), 'utf8').split('*/')[0]);
} else if (cmd === 'serve') {
  await serve(flags);
} else {
  await client(cmd, rest, flags);
}
