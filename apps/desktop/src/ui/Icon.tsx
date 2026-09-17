/**
 * Thin Lucide wrapper so chrome and card status share size/stroke.
 */
import type { LucideIcon, LucideProps } from 'lucide-react';

export function Icon({
  icon: Cmp,
  size = 16,
  strokeWidth = 2,
  ...rest
}: { icon: LucideIcon } & LucideProps) {
  return <Cmp size={size} strokeWidth={strokeWidth} aria-hidden {...rest} />;
}
