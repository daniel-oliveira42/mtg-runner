import { tr } from '../i18n';
/**
 * The profile corner: an avatar with your initial that opens a card with the
 * Google account Access let in and the way out. Hidden off Access (dev, solo
 * builds without it) — there is no account in the app itself.
 */
import { LogOut } from 'lucide-react';
import { identityInitial, signOutOfAccess, useAccessIdentity } from '../game/accessIdentity';
import { Icon } from './Icon';
import { PopoverPanel, usePopover } from './Popover';

export function AccountButton({ className }: { className?: string }) {
  const identity = useAccessIdentity();
  const pop = usePopover();
  if (!identity) return null;
  const initial = identityInitial(identity);
  const provider = identity.provider === 'google' ? 'Google' : identity.provider;
  return (
    <div className={`popover-anchor${className ? ` ${className}` : ''}`} ref={pop.ref}>
      <button
        type="button"
        className={`account__trigger${pop.open ? ' is-on' : ''}`}
        aria-label={tr("Perfil")}
        aria-expanded={pop.open}
        title={identity.email}
        onClick={pop.toggle}
      >
        <span className="account__avatar" aria-hidden>{initial}</span>
      </button>
      <PopoverPanel pop={pop} className="account" label={tr("Perfil")}>
        <div className="account__head">
          <span className="account__avatar account__avatar--lg" aria-hidden>{initial}</span>
          <div className="account__who">
            {identity.name && <strong className="account__name">{identity.name}</strong>}
            <span className="account__email">{identity.email}</span>
          </div>
        </div>
        <p className="account__note">
          {provider
            ? tr("Entrou com {0}. O login vale neste navegador até você sair.", [provider])
            : tr("O login vale neste navegador até você sair.")}
        </p>
        <button type="button" className="account__signout" onClick={signOutOfAccess}>
          <Icon icon={LogOut} size={15} />{tr("Sair da conta")}</button>
      </PopoverPanel>
    </div>
  );
}
