import { tr } from '../i18n';
/**
 * A deck builder link in a decklist box (Archidekt, Moxfield) → the list's
 * text, via `POST /decks/import` on the edge: the sites answer no CORS to the
 * browser. Anything that is not a lone link passes through untouched, so the
 * caller can run every paste through here.
 */
import { edgeHttpBase } from './edgeBase';
import { edgeHttpError } from './edgeHttp';

export type DeckImportResult =
  | { ok: true; name?: string; decklistText: string; fromLink: boolean }
  | { ok: false; error: string };

/** One line that looks like a URL — `https://…` or a bare `moxfield.com/decks/…`. */
export function looksLikeDeckLink(text: string): boolean {
  const t = text.trim();
  return !/\s/.test(t) && (/^https?:\/\/\S+$/i.test(t) || /^(www\.)?[a-z0-9-]+\.[a-z]{2,}\/\S+$/i.test(t));
}

export async function expandDeckLink(text: string, fetchImpl: typeof fetch = (...a) => fetch(...a)): Promise<DeckImportResult> {
  if (!looksLikeDeckLink(text)) return { ok: true, decklistText: text, fromLink: false };
  const base = edgeHttpBase();
  if (!base) return { ok: false, get error() { return tr("Importar por link precisa do servidor online, e este build não tem um configurado."); } };
  let res: Response;
  try {
    res = await fetchImpl(`${base}/decks/import`, {
      method: 'POST',
      credentials: 'same-origin',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ url: text.trim() }),
    });
  } catch {
    return { ok: false, get error() { return tr("Sem conexão com o servidor para importar o link."); } };
  }
  const denied = edgeHttpError(res);
  if (denied && res.status !== 429) return { ok: false, error: denied };
  if (res.status === 429) return { ok: false, get error() { return tr("Muitos decks importados em pouco tempo. Espere um pouco e tente de novo."); } };
  const body = (await res.json().catch(() => ({}))) as { name?: string; decklistText?: string; error?: string };
  if (res.ok && typeof body.decklistText === 'string') {
    return { ok: true, decklistText: body.decklistText, fromLink: true, ...(body.name ? { name: body.name } : {}) };
  }
  switch (body.error) {
    case 'unsupported':
      return { ok: false, get error() { return tr("Só links do Archidekt e do Moxfield são importados. De outro site, exporte a lista como texto e cole aqui."); } };
    case 'not-found':
      return { ok: false, get error() { return tr("Deck não encontrado. Confira o link e se o deck é público."); } };
    case 'empty':
      return { ok: false, get error() { return tr("O deck do link está vazio."); } };
    case 'unreachable':
      return { ok: false, get error() { return tr("O site do deck não respondeu. Tente de novo ou exporte a lista como texto e cole aqui."); } };
    default:
      return { ok: false, get error() { return tr("Não deu para importar o link ({0}).", [res.status]); } };
  }
}
