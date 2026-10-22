import { tr } from '../i18n';
/**
 * MTGA-style phase strip: click a phase to stop when you have priority there.
 * Does not look at Instant/Flash — a stop is an explicit player choice.
 *
 * Combat opens up into its read-only sub-steps only while it is actually
 * happening (progressive disclosure), inline in the strip: the phases already
 * behind it this turn step aside to make the room, so the topbar never grows
 * and nothing floats over the board. The current locus (phase pill outside
 * combat, sub-step pill during it) glows when the local seat holds priority
 * there.
 */
import { TABLE_STEPS, type Step, type TableStep } from '@mtg-runner/engine';
import { PHASE_LABEL, PHASES, phaseOf, type Phase } from '../game/autoPass';
import { STEP_LABEL } from './format';
import { stepExplanation } from '../game/rulesHints';

const COMBAT_STEPS: readonly Step[] = [
  'beginCombat',
  'declareAttackers',
  'declareBlockers',
  'combatDamage',
  'endCombat',
];

/** shorter names: in combat the sub-steps share the strip with the phases still ahead */
const SUBSTEP_LABEL: Partial<Record<Step, string>> = {
  get beginCombat() { return tr("Início"); },
  get declareAttackers() { return tr("Atacantes"); },
  get declareBlockers() { return tr("Bloqueadores"); },
  get combatDamage() { return tr("Dano"); },
  get endCombat() { return tr("Fim"); },
};

type CombatCell = { key: string; label: string; title: string; active: boolean };

function combatCells(step: Step, substep: 'first' | 'regular' | null): CombatCell[] {
  const splitDamage = step === 'combatDamage' && substep !== null;
  return COMBAT_STEPS.flatMap((s): CombatCell[] => {
    const label = SUBSTEP_LABEL[s] ?? STEP_LABEL[s];
    if (s !== 'combatDamage' || !splitDamage) return [{ key: s, label, title: STEP_LABEL[s], active: step === s }];
    return [
      { key: 'combatDamage-first', get label() { return tr("Dano 1º"); }, get title() { return tr("Dano (iniciativa)"); }, active: substep === 'first' },
      { key: 'combatDamage-regular', get label() { return tr("Dano"); }, get title() { return tr("Dano de combate"); }, active: substep === 'regular' },
    ];
  });
}

const stopTitle = (phase: Phase) =>
  phase === 'main1'
    ? tr("1ª principal — parar quando você tiver prioridade aqui")
    : phase === 'main2'
      ? tr("2ª principal — parar quando você tiver prioridade aqui")
      : tr("parar quando você tiver prioridade aqui");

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
  const combatAt = PHASES.indexOf('combat');
  return (
    <nav className={`phasebar${inCombat ? ' is-combat' : ''}`} aria-label={tr("paradas de fase")}>
      <div className="phasebar__row">
        {PHASES.map((phase, i) => {
          if (inCombat && i < combatAt) return null;
          const pill = (
            <button
              key={phase}
              type="button"
              className={[
                'phasebar__step',
                current === phase ? 'is-current' : '',
                stops.has(phase) ? 'has-stop' : '',
                yourPriority && !inCombat && current === phase ? 'is-your-priority' : '',
              ]
                .filter(Boolean)
                .join(' ')}
              title={stopTitle(phase)}
              onClick={() => onToggle(phase)}
            >
              {PHASE_LABEL[phase]}
            </button>
          );
          if (phase !== 'combat' || !inCombat) return pill;
          return (
            <div key={phase} className="phasebar__combat">
              {pill}
              <div className="phasebar__substeps">
                {combatCells(step, combatDamageSubstep).map((cell) => (
                  <span
                    key={cell.key}
                    title={cell.title}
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
            </div>
          );
        })}
      </div>
    </nav>
  );
}

const TABLE_STEP_LABEL: Record<TableStep, string> = {
  get untap() { return tr("Desvirar"); },
  get upkeep() { return tr("Manutenção"); },
  get draw() { return tr("Compra"); },
  get main1() { return tr("Principal 1"); },
  get beginCombat() { return tr("Combate"); },
  get main2() { return tr("Principal 2"); },
  get end() { return tr("Final"); },
};

/**
 * The hand-played table (`play: 'table'`): the same strip, as a marker the
 * active seat clicks. Clicking only moves the marker — nothing untaps, draws
 * or triggers; passing the turn is the toolbar's (and F6's) gesture.
 * `explain` (learner mode) turns each pill's tooltip into what the step is for.
 */
export function TableStepBar({ step, canMove, onSet, explain = false }: { step: Step; canMove: boolean; onSet: (step: TableStep) => void; explain?: boolean }) {
  return (
    <nav className="phasebar" aria-label={tr("fase do turno")} data-tutorial="step-bar">
      <div className="phasebar__row">
        {TABLE_STEPS.map((s) => (
          <button
            key={s}
            type="button"
            className={['phasebar__step', step === s ? 'is-current' : '', canMove && step === s ? 'is-your-priority' : ''].filter(Boolean).join(' ')}
            data-tutorial={`step-${s}`}
            title={explain ? stepExplanation(s) : canMove ? tr("Marcar {0} — só o marcador muda", [TABLE_STEP_LABEL[s]]) : tr("Só quem está no turno move a fase")}
            disabled={!canMove}
            onClick={() => onSet(s)}
          >
            {TABLE_STEP_LABEL[s]}
          </button>
        ))}
      </div>
    </nav>
  );
}
