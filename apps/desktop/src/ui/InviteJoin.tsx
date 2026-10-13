import { tr } from '../i18n';
import { useState } from 'react';
import { Ticket } from 'lucide-react';
import { edgeHttpBase, edgeWorkerUrl } from '../game/edgeBase';
import { parseOnlineInvite, type ParsedInvite } from '../game/onlineInvite';
import { Icon } from './Icon';

/** Shared invite entry, available before and after choosing a table mode. */
export function InviteJoin({ initial = '', onJoin }: { initial?: string; onJoin: (invite: ParsedInvite) => void }) {
  const [invite, setInvite] = useState(initial);
  const [error, setError] = useState<string | null>(null);
  return (
    <form className="joincard" onSubmit={(event) => {
      event.preventDefault();
      if (!invite.trim()) return;
      const parsed = parseOnlineInvite(invite);
      if (!parsed) {
        setError(tr("Convite inválido — cole o link da sala ou um link de assento."));
        return;
      }
      if (parsed.kind === 'lobby' && !(edgeWorkerUrl() && edgeHttpBase())) {
        setError(tr("Este build não tem servidor configurado para entrar na sala."));
        return;
      }
      setError(null);
      onJoin(parsed);
    }}>
      <span className="joincard__icon"><Icon icon={Ticket} size={22} /></span>
      <h2 className="joincard__title">{tr("Já tem um convite?")}</h2>
      <p className="joincard__hint">{tr("Cole o link para entrar direto. A partida segue o modo definido por quem iniciar a sala.")}</p>
      <input
        className="field-input"
        value={invite}
        onChange={(event) => { setInvite(event.target.value); setError(null); }}
        placeholder={tr("cole o convite da sala")}
        aria-label={tr("Convite da sala ou link de assento")}
        aria-invalid={!!error}
      />
      <button type="submit" className="btn-hero joincard__cta" disabled={!invite.trim()}>{tr("Entrar")}</button>
      {error ? <p className="banner banner--error" role="alert">{error}</p> : null}
    </form>
  );
}
