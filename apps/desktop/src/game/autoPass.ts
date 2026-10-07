/** Re-export — implementation lives in `@mtg-runner/host` (ADR-043). */
export {
  DEFAULT_YIELD,
  PHASE_LABEL,
  PHASES,
  SKIP_AHEAD_OPTIONS,
  canArmPassTurn,
  parsePolicy,
  phaseOf,
  shouldAutoPass,
  wirePolicy,
  type Phase,
  type SkipAhead,
  type SkipAheadMode,
  type YieldPolicy,
  type YieldPolicyWire,
} from '@mtg-runner/host';
