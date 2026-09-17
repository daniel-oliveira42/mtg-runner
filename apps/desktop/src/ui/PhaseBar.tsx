/**
 * MTGA-style phase strip: click a phase to stop when you have priority there.
 * Does not look at Instant/Flash — a stop is an explicit player choice.
 */
import type { Step } from '@mtg-runner/engine';
import { PHASE_LABEL, PHASES, phaseOf, type Phase } from '../game/autoPass';

export function PhaseBar({
  step,
  stops,
  onToggle,
}: {
  step: Step;
  stops: ReadonlySet<Phase>;
  onToggle: (phase: Phase) => void;
}) {
  const current = phaseOf(step);
  return (
    <nav className="phasebar" aria-label="paradas de fase">
      {PHASES.map((phase) => (
        <button
          key={phase}
          type="button"
          className={`phasebar__step ${current === phase ? 'is-current' : ''} ${stops.has(phase) ? 'has-stop' : ''}`}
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
    </nav>
  );
}
