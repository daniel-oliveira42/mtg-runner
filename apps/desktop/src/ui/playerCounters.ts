import { Clock, Radiation, Skull, Ticket, Zap, type LucideIcon } from 'lucide-react';

/** The player counters the table offers by hand, in the order the kit and the macro editor list them. */
export const PLAYER_COUNTERS = ['poison', 'energy', 'experience', 'rad', 'ticket'] as const;

export type PlayerCounter = (typeof PLAYER_COUNTERS)[number];

export const PLAYER_COUNTER_ICON: Record<string, LucideIcon> = {
  poison: Skull,
  energy: Zap,
  experience: Clock,
  rad: Radiation,
  ticket: Ticket,
};
