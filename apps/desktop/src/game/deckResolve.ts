import { tr } from '../i18n';
/**
 * A workshop deck → a playable `DeckBundle`, for the solo table. The bundle
 * needs `CardDefinition`s, and those live in D1 on the edge, so this asks
 * `POST /decks/resolve` — the same resolution a pasted decklist gets in an
 * online room. The catalog decks never come through here: solo with them
 * stays offline.
 */
import type { DeckBundle } from './deck';
import { edgeHttpBase } from './edgeBase';
import { edgeHttpError } from './edgeHttp';

const offline = () => tr("Sem conexão com o servidor: jogar um deck da Oficina precisa dele para buscar as cartas.");

export type DeckResolveResult = { ok: true; deck: DeckBundle } | { ok: false; error: string; missing?: string[] };

export async function resolveDeckOnEdge(decklistText: string, fetchImpl: typeof fetch = (...a) => fetch(...a)): Promise<DeckResolveResult> {
  const base = edgeHttpBase();
  if (!base) return { ok: false, get error() { return tr("Jogar um deck da Oficina precisa do servidor online, e este build não tem um configurado."); } };
  let res: Response;
  try {
    res = await fetchImpl(`${base}/decks/resolve`, {
      method: 'POST',
      credentials: 'same-origin',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ decklistText }),
    });
  } catch {
    return { ok: false, error: offline() };
  }
  const denied = edgeHttpError(res);
  if (denied && res.status !== 429) return { ok: false, error: denied };
  if (res.status === 429) return { ok: false, get error() { return tr("Muitos decks resolvidos em pouco tempo. Espere um pouco e tente de novo."); } };
  const body = (await res.json().catch(() => ({}))) as { deck?: DeckBundle; error?: string; missing?: string[] };
  if (res.ok && body.deck) return { ok: true, deck: body.deck };
  if (body.error === 'missing' && body.missing?.length) {
    return { ok: false, get error() { return tr("O servidor não conhece estas cartas:"); }, missing: body.missing };
  }
  if (body.error === 'empty') return { ok: false, get error() { return tr("O deck está vazio."); } };
  if (body.error === 'too-large') return { ok: false, get error() { return tr("A lista passa de 120 cartas; um deck de Commander tem 100. Confira as quantidades ou se colou a coleção inteira."); } };
  if (body.error === 'unconfigured') return { ok: false, get error() { return tr("O servidor ainda não tem o banco de cartas configurado."); } };
  // a proxy in front of a Worker that isn't up answers 502–504
  if (res.status >= 502 && res.status <= 504) return { ok: false, error: offline() };
  return { ok: false, get error() { return tr("Não deu para preparar o deck ({0}).", [res.status]); } };
}
