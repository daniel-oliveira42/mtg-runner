import { useEffect, useId } from 'react';
import { Check, Crown } from 'lucide-react';
import { BETA_FOUNDERS, BETA_HONORABLE_MENTIONS, BETA_TRIBUTES, betaProgress, sortedBetaMembers, type BetaMember } from '../../../../shared/betaHonors';
import { plural, tr } from '../i18n';
import { fetchBetaHonors, useBetaHonors } from '../game/betaHonors';
import { useAccessIdentity } from '../game/accessIdentity';
import { Dialog } from './Dialog';
import { Icon } from './Icon';
import { BetaMedal, BETA_FRAME_LABELS } from './BetaMedal';

export function BetaProfileBadge() {
  const { data } = useBetaHonors();
  const member = data.members.find(member => member.id === data.selfId);
  if (!member) return null;
  const progress = betaProgress(member.days);
  return (
    <div className="beta-profile" data-level={progress.level}>
      <BetaMedal memberId={member.id} level={progress.level} small />
      <div><span className="beta-eyebrow">{tr(BETA_HONORABLE_MENTIONS.some(tribute => tribute.id === member.id) ? 'Menção honrosa' : 'Mesa fundadora')}</span><strong>{tr(BETA_FRAME_LABELS[progress.level]!)}</strong>
        <span>{plural(member.days, '1 dia de presença', '{0} dias de presença')}</span>
      </div>
    </div>
  );
}

function PersonalProgress({ member, open }: { member: BetaMember; open: boolean }) {
  const progress = betaProgress(member.days);
  return (
    <section className="beta-journey" data-level={progress.level} aria-label={tr('Sua moldura')}>
      <BetaMedal memberId={member.id} level={progress.level} />
      <div className="beta-journey__copy">
        <span className="beta-eyebrow">{tr('Sua moldura')}</span>
        <h3>{tr(BETA_FRAME_LABELS[progress.level]!)}</h3>
        <p>{plural(member.days, '1 dia de presença', '{0} dias de presença')}</p>
        {progress.next && open ? <>
          <div className="beta-progress" role="progressbar" aria-label={tr('Até o próximo marco')} aria-valuemin={member.days < progress.current.days ? 0 : progress.current.days} aria-valuemax={progress.next.days} aria-valuenow={member.days}>
            <span style={{ width: `${100 * progress.fraction}%` }} />
          </div>
          <span className="beta-journey__next">{tr(progress.remaining === 1 ? 'Falta 1 dia para a próxima moldura' : 'Faltam {0} dias para a próxima moldura', [progress.remaining])}</span>
        </> : <span className="beta-journey__complete"><Icon icon={Check} size={14} />{tr(progress.next ? 'Sua presença ficou na história do Mesão.' : 'Sua moldura está completa. Obrigado por cada volta.')}</span>}
      </div>
    </section>
  );
}

export function BetaHonors({ onClose }: { onClose: () => void }) {
  const { status, data } = useBetaHonors();
  const identity = useAccessIdentity();
  useEffect(() => { if (identity) void fetchBetaHonors(); }, [identity]);
  const self = data.members.find(member => member.id === data.selfId);
  const otherMembers = data.members.filter(member => !BETA_TRIBUTES.some(tribute => tribute.id === member.id));
  const descriptionId = useId();
  return (
    <Dialog title={tr('Mesa fundadora')} eyebrow={tr('Quem ajudou o Mesão a existir')} width="wide" className="beta-honors" descriptionId={descriptionId} onClose={onClose}>
      <p className="beta-dedication" id={descriptionId}>{tr('Para quem encarou os bugs, testou mais uma vez e ajudou esta mesa a existir!')}</p>
      <section aria-labelledby={`${descriptionId}-founders`}>
        <div className="beta-section-head"><h3 id={`${descriptionId}-founders`}>{tr('Quem esteve aqui desde o início')}</h3><span>{tr('Em ordem alfabética, com a mesma gratidão.')}</span></div>
        <ul className="beta-founders beta-founders--featured">
          {BETA_FOUNDERS.map(founder => {
            const member = data.members.find(member => member.id === founder.id) ?? { ...founder, days: 0 };
            const progress = betaProgress(member.days);
            return <li key={member.id} data-level={progress.level}>
              <span className="beta-eyebrow">{tr('Mesa fundadora')}</span>
              <BetaMedal memberId={member.id} level={progress.level} />
              <strong>{member.name}{member.id === data.selfId && <span className="beta-you">{tr('você')}</span>}</strong>
              <span>{tr('Beta tester')}</span>
            </li>;
          })}
        </ul>
        {BETA_HONORABLE_MENTIONS.map(tribute => {
          const member = data.members.find(member => member.id === tribute.id) ?? { ...tribute, days: 0 };
          const progress = betaProgress(member.days);
          return <div key={member.id} className="beta-honorable" data-level={progress.level}>
            <BetaMedal memberId={member.id} level={progress.level} small />
            <div><span className="beta-eyebrow">{tr('Menção honrosa')}</span><strong>{member.name}{member.id === data.selfId && <span className="beta-you">{tr('você')}</span>}</strong></div>
            <p>{tr('Por também fazer parte do começo desta mesa.')}</p>
          </div>;
        })}
      </section>
      {self && <PersonalProgress member={self} open={data.open} />}
      {!data.open && <p className="beta-closed">{tr('O beta terminou. A homenagem e as conquistas continuam aqui.')}</p>}
      {otherMembers.length > 0 && <section aria-labelledby={`${descriptionId}-others`}>
        <div className="beta-section-head"><h3 id={`${descriptionId}-others`}>{tr('Mais gente nesta história')}</h3><span>{tr('Em ordem alfabética, com a mesma gratidão.')}</span></div>
        <ul className="beta-founders">
          {sortedBetaMembers(otherMembers).map(member => {
            const progress = betaProgress(member.days);
            return <li key={member.id} data-level={progress.level}>
              <BetaMedal memberId={member.id} level={progress.level} small />
              <div><strong>{member.name}{member.id === data.selfId && <span className="beta-you">{tr('você')}</span>}</strong><span>{tr(BETA_FRAME_LABELS[progress.level]!)}</span></div>
            </li>;
          })}
        </ul>
      </section>}
      <p className="beta-rules">{tr('As molduras evoluem com a presença. Cada homenageado mantém seu próprio símbolo.')}</p>
      <p className="beta-history">{tr('A contagem de dias começa com esta homenagem; os acessos antigos não foram contabilizados.')}</p>
      {status === 'loading' && <p className="beta-status" role="status">{tr('Buscando os dias de presença…')}</p>}
      {status === 'error' && <div className="beta-status" role="status">{tr('Não foi possível atualizar a presença agora. A homenagem continua aqui.')} <button type="button" className="btn-ghost" onClick={() => void fetchBetaHonors()}>{tr('Tentar novamente')}</button></div>}
    </Dialog>
  );
}

export function BetaHonorsLink({ onClick }: { onClick: () => void }) {
  return <button type="button" className="beta-invitation" title={tr('Uma homenagem a quem constrói esta mesa.')} onClick={onClick}>
    <Icon icon={Crown} size={15} /><span>{tr('Mesa fundadora')}</span>
  </button>;
}
