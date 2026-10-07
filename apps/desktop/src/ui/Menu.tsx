/**
 * Rows for the table's menus (topbar popovers): a group label, then 32px rows
 * with an icon, the text, and a shortcut or a check on the right.
 */
import type { ReactNode } from 'react';
import { Check, type LucideIcon } from 'lucide-react';
import type { Seat } from '@mtg-runner/engine';
import { Icon } from './Icon';

export function MenuGroup({ label, children }: { label?: string; children: ReactNode }) {
  return (
    <div className="menu__group" role="group" aria-label={label}>
      {label && <span className="menu__label">{label}</span>}
      {children}
    </div>
  );
}

export function MenuItem({
  icon,
  hue,
  hint,
  checked,
  danger,
  disabled,
  title,
  onClick,
  children,
}: {
  icon?: LucideIcon;
  /** a seat-hue dot in place of the icon */
  hue?: Seat;
  hint?: string;
  /** a radio/check row: the check shows when true, the column stays when false */
  checked?: boolean;
  danger?: boolean;
  disabled?: boolean;
  title?: string;
  onClick: () => void;
  children: ReactNode;
}) {
  return (
    <button
      type="button"
      role={checked === undefined ? 'menuitem' : 'menuitemcheckbox'}
      aria-checked={checked}
      className={['menu__item', danger ? 'menu__item--danger' : '', checked ? 'is-checked' : ''].filter(Boolean).join(' ')}
      disabled={disabled}
      title={title}
      onClick={onClick}
    >
      <span className="menu__icon" aria-hidden>
        {hue !== undefined ? <i className="menu__dot" data-hue={hue} /> : icon ? <Icon icon={icon} size={15} /> : null}
      </span>
      <span className="menu__text">{children}</span>
      {hint && <kbd className="menu__hint">{hint}</kbd>}
      {checked !== undefined && <span className="menu__check">{checked && <Icon icon={Check} size={14} />}</span>}
    </button>
  );
}
