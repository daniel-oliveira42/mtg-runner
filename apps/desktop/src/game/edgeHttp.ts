import { tr } from '../i18n';
/**
 * User-facing errors from the online edge (V1.2.1 I3): Access JWT 401 and
 * POST /rooms 429, plus the Access login-redirect the hostname already sent.
 */
export function edgeHttpError(res: Response): string | null {
  if (res.status === 401 || res.status === 302 || res.url.includes('cloudflareaccess.com')) {
    return tr("Faça login no Access: abra o site numa aba, entre com sua conta Google, depois tente de novo.");
  }
  if (res.status === 429) {
    return tr("Muitas salas criadas neste intervalo. Espere um pouco e tente de novo.");
  }
  return null;
}
