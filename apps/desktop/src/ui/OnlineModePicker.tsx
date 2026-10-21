import { tr } from '../i18n';
import { Hand, Sparkles } from 'lucide-react';
import type { PlayMode } from '@mtg-runner/engine';
import { Icon } from './Icon';
import { DevelopmentNotice, DevelopmentRibbon } from './DevelopmentRibbon';
import { Frame } from './frontdoor/Frame';
import { InviteJoin } from './InviteJoin';
import type { ParsedInvite } from '../game/onlineInvite';

/** Picking the table creates the room; the invite field is the only other way in. */
export function OnlineModePicker({ onPick, onBack, onInvite, initialInvite }: {
  onPick: (mode: PlayMode) => void;
  onBack: () => void;
  onInvite: (invite: ParsedInvite) => void;
  initialInvite?: string;
}) {
  return (
    <Frame title={tr("Como vocês querem jogar?")} subtitle={tr("Jogar online · escolha a mesa e a sala abre na hora")} onBack={onBack} width="wide">
      <div className="joincards online-mode__choices">
        <section className="joincard">
          <span className="joincard__icon"><Icon icon={Hand} size={22} /></span>
          <h2 className="joincard__title">{tr("Mesa manual")}</h2>
          <p className="joincard__hint">{tr("Vocês movem as cartas e resolvem os efeitos e as regras à mão, como numa mesa física. Só pessoas, sem bots.")}</p>
          <button type="button" className="btn-hero joincard__cta" onClick={() => onPick('table')}>{tr("Criar sala")}</button>
        </section>
        <section className="joincard joincard--development">
          <DevelopmentRibbon />
          <span className="joincard__icon"><Icon icon={Sparkles} size={22} /></span>
          <h2 className="joincard__title">{tr("Mesa scripted")}</h2>
          <p className="joincard__hint">{tr("O app cuida da prioridade, da pilha, do combate e dos efeitos com script. Efeitos sem script ficam com vocês. Aceita bots.")}</p>
          <DevelopmentNotice />
          <button type="button" className="btn-hero joincard__cta" onClick={() => onPick('scripted')}>{tr("Criar sala")}</button>
        </section>
        <InviteJoin initial={initialInvite} onJoin={onInvite} />
      </div>
    </Frame>
  );
}
