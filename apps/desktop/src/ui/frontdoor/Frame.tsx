import { tr } from '../../i18n';
/**
 * The ornate panel every front-door screen sits in: a bevelled dark slab with
 * a gold hairline and corner filigree (CSS only), a Fraunces title and an
 * optional way back.
 */
import { motion } from 'motion/react';
import type { ReactNode } from 'react';
import { ChevronLeft } from 'lucide-react';
import { Icon } from '../Icon';
import { useFx } from './useFx';

export function Frame({
  title,
  subtitle,
  onBack,
  width = 'normal',
  className,
  children,
}: {
  title?: ReactNode;
  subtitle?: ReactNode;
  onBack?: () => void;
  width?: 'narrow' | 'normal' | 'wide';
  className?: string;
  children: ReactNode;
}) {
  const fx = useFx();
  const still = fx.level === 'off';
  return (
    <motion.section
      className={`frame frame--${width}${className ? ` ${className}` : ''}`}
      initial={still ? false : { opacity: 0, y: 14, scale: 0.985 }}
      animate={{ opacity: 1, y: 0, scale: 1 }}
      transition={{ duration: fx.dur(0.42), ease: [0.2, 0.8, 0.2, 1] }}
    >
      <span className="frame__corner frame__corner--tl" aria-hidden />
      <span className="frame__corner frame__corner--tr" aria-hidden />
      <span className="frame__corner frame__corner--bl" aria-hidden />
      <span className="frame__corner frame__corner--br" aria-hidden />
      {(title || onBack) && (
        <header className="frame__head">
          {onBack ? (
            <button type="button" className="frame__back btn-ghost" onClick={onBack} title={tr("voltar")}>
              <Icon icon={ChevronLeft} size={16} />
              <span>{tr("Voltar")}</span>
            </button>
          ) : null}
          {title ? <h1 className="frame__title">{title}</h1> : null}
          {subtitle ? <p className="frame__subtitle">{subtitle}</p> : null}
        </header>
      )}
      <div className="frame__body">{children}</div>
    </motion.section>
  );
}
