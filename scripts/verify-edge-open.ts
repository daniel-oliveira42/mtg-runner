/** Exit 0 when Worker /health is reachable without Access redirect. */
export {};

const EDGE = process.env.EDGE_URL?.replace(/\/$/, '') || 'https://mtg-runner-edge.dazible-xd.workers.dev';
const res = await fetch(`${EDGE}/health`, { redirect: 'manual' });
const loc = res.headers.get('location') || '';
if (res.status === 200) {
  console.log(`OK ${EDGE}/health → 200 (Access off on Worker)`);
  process.exit(0);
}
if (res.status >= 300 && res.status < 400 && loc.includes('cloudflareaccess.com')) {
  console.error(`FAIL ${EDGE}/health → ${res.status} Access still on Worker`);
  console.error('Zero Trust → Access → Applications → delete app for mtg-runner-edge…workers.dev (keep Pages).');
  process.exit(1);
}
console.error(`FAIL ${EDGE}/health → ${res.status} ${loc}`);
process.exit(1);
