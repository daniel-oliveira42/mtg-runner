/**
 * MTGA-style phase strip: click a phase to stop when you have priority there.
 * Does not look at Instant/Flash — a stop is an explicit player choice.
 *
 * Combat blooms into its own read-only sub-step row only while it is actually
 * happening (progressive disclosure) — the top row stays the calm 6-phase
 * strip the rest of the turn. The current locus (phase pill outside combat,
 * sub-step pill during it) glows when the local seat holds priority there.
 */
import type { Step } from '@mtg-runner/engine';
import { PHASE_LABEL, PHASES, phaseOf, type Phase } from '../game/autoPass';
import { STEP_LABEL } from './format';

const COMBAT_STEPS: readonly Step[] = [
  'beginCombat',
  'declareAttackers',
  'declareBlockers',
  'combatDamage',
  'endCombat',
];

type CombatCell = { key: string; label: string; active: boolean };

function combatCells(step: Step, substep: 'first' | 'regular' | null): CombatCell[] {
  const splitDamage = step === 'combatDamage' && substep !== null;
  return COMBAT_STEPS.flatMap((s): CombatCell[] => {
    if (s !== 'combatDamage') return [{ key: s, label: STEP_LABEL[s], active: step === s }];
    if (!splitDamage) return [{ key: 'combatDamage', label: STEP_LABEL.combatDamage, active: step === 'combatDamage' }];
    return [
      { key: 'combatDamage-first', label: 'Dano (iniciativa)', active: substep === 'first' },
      { key: 'combatDamage-regular', label: 'Dano de combate', active: substep === 'regular' },
    ];
  });
}

export function PhaseBar({
  step,
  combatDamageSubstep,
  stops,
  onToggle,
  yourPriority,
}: {
  step: Step;
  combatDamageSubstep: 'first' | 'regular' | null;
  stops: ReadonlySet<Phase>;
  onToggle: (phase: Phase) => void;
  yourPriority: boolean;
}) {
  const current = phaseOf(step);
  const inCombat = current === 'combat';
  return (
    <nav className="phasebar" aria-label="paradas de fase">
      <div className="phasebar__row">
        {PHASES.map((phase) => (
          <button
            key={phase}
            type="button"
            className={[
              'phasebar__step',
              current === phase ? 'is-current' : '',
              stops.has(phase) ? 'has-stop' : '',
              phase === 'combat' && inCombat ? 'is-combat-expanded' : '',
              yourPriority && !inCombat && current === phase ? 'is-your-priority' : '',
            ]
              .filter(Boolean)
              .join(' ')}
            title={
              phase === 'main1'
                ? '1ª principal — parar quando você tiver prioridade aqui'
                : phase === 'main2'
                  ? '2ª principal — parar quando você tiver prioridade aqui'
                  : 'parar quando você tiver prioridade aqui'
            }
            onClick={() => onToggle(phase)}
          >
            {PHASE_LABEL[phase]}
          </button>
        ))}
      </div>
      {inCombat && (
        <div className="phasebar__substeps">
          {combatCells(step, combatDamageSubstep).map((cell) => (
            <span
              key={cell.key}
              className={[
                'phasebar__substep',
                cell.active ? 'is-current' : '',
                yourPriority && cell.active ? 'is-your-priority' : '',
              ]
                .filter(Boolean)
                .join(' ')}
            >
              {cell.label}
            </span>
          ))}
        </div>
      )}
    </nav>
  );
}
