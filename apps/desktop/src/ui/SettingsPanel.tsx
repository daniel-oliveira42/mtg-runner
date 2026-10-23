import { tr } from '../i18n';
/**
 * Settings overlay opened from the topbar gear button (and the landing):
 * presentation and alert preferences, all client-only
 * (apps/desktop/src/game/settings.ts) — the engine and the network never see
 * any of it. Same Dialog.tsx shell as the help.
 */
import { useSyncExternalStore } from 'react';
import { GraduationCap, RotateCcw } from 'lucide-react';
import { Dialog } from './Dialog';
import { LanguagePicker } from './Onboarding';
import { NicknameField } from './NicknameField';
import { TurnAlertSettings } from './TurnAlertSettings';
import { KeysSettings } from './KeysSettings';
import { restoreHints, seenHints, subscribeSeenHints } from '../game/rulesHints';
import type { CourseId } from '../game/onboarding';
import {
  getSettings,
  subscribeSettings,
  updateSettings,
  type AnimationSpeed,
  type CardSize,
  type EffectIntensity,
  type HandHeight,
  type LandsPosition,
  type PermanentsDisplay,
  type Playmat,
} from '../game/settings';

const ANIMATION_SPEEDS: AnimationSpeed[] = [0.5, 1, 2, 4];

const EFFECT_INTENSITIES: { value: EffectIntensity; label: string; body: string }[] = [
  { value: 'full', get label() { return tr("Completa"); }, get body() { return tr("Brilhos pulsantes e textos flutuantes de dano/+1/+1."); } },
  { value: 'reduced', get label() { return tr("Reduzida"); }, get body() { return tr("Anéis estáticos, sem pulso; textos flutuantes mais curtos."); } },
  { value: 'off', get label() { return tr("Desligada"); }, get body() { return tr("Sem brilhos extras nem textos flutuantes — só o essencial (tapped, vida, P/T)."); } },
];

const PLAYMATS: { value: Playmat; label: string }[] = [
  { value: 'padrao', get label() { return tr("Padrão"); } },
  { value: 'verde-floresta', get label() { return tr("Verde floresta"); } },
  { value: 'azul-gelo', get label() { return tr("Azul gelo"); } },
  { value: 'roxo-arcano', get label() { return tr("Roxo arcano"); } },
  { value: 'carvao', get label() { return tr("Carvão"); } },
];

const CARD_SIZES: { value: CardSize; label: string }[] = [
  { value: 'p', get label() { return tr("Pequenas"); } },
  { value: 'm', get label() { return tr("Médias"); } },
  { value: 'g', get label() { return tr("Grandes"); } },
];

const PERMANENTS_DISPLAYS: { value: PermanentsDisplay; label: string }[] = [
  { value: 'reduzido', get label() { return tr("Modo reduzido"); } },
  { value: 'visiveis', get label() { return tr("Sempre visíveis"); } },
];

const LANDS_POSITIONS: { value: LandsPosition; label: string }[] = [
  { value: 'abaixo', get label() { return tr("Abaixo das permanentes"); } },
  { value: 'acima', get label() { return tr("Acima das permanentes"); } },
];

const HAND_HEIGHTS: { value: HandHeight; label: string }[] = [
  { value: 'compacta', get label() { return tr("Compacta"); } },
  { value: 'normal', get label() { return tr("Normal"); } },
  { value: 'grande', get label() { return tr("Grande"); } },
];

function SettingSeg<T extends string>({ label, options, value, onPick }: {
  label: string;
  options: { value: T; label: string }[];
  value: T;
  onPick: (value: T) => void;
}) {
  return (
    <div className="settings-seg">
      <span className="settings-seg__label">{label}</span>
      <div className="seg" role="radiogroup" aria-label={label}>
        {options.map((o) => (
          <button
            key={o.value}
            type="button"
            role="radio"
            aria-checked={value === o.value}
            className={value === o.value ? 'is-on' : ''}
            onClick={() => onPick(o.value)}
          >
            {o.label}
          </button>
        ))}
      </div>
    </div>
  );
}

export function SettingsPanel({ onClose, onTutorial }: { onClose: () => void; onTutorial?: (course: CourseId) => void }) {
  const settings = useSyncExternalStore(subscribeSettings, getSettings);
  const seen = useSyncExternalStore(subscribeSeenHints, seenHints);

  return (
    <Dialog title={tr("Configurações")} eyebrow={tr("Só neste aparelho")} className="settings-modal" onClose={onClose}>
      <div className="help-modal__body help-modal__body--stack">
        <section className="help-section">
          <h3 className="help-section__title">{tr("Idioma")}</h3>
          <LanguagePicker />
        </section>
        <section className="help-section">
          <h3 className="help-section__title">{tr("Apelido")}</h3>
          <NicknameField
            label={tr("Como você quer aparecer na mesa?")}
            hint={tr("Vale na próxima sala online. Sem apelido, usamos o nome do login ou, se indisponível, o nome do deck.")}
          />
        </section>
        <TurnAlertSettings />
        <section className="help-section">
          <h3 className="help-section__title">{tr("Foco da mesa")}</h3>
          <label className="settings-option">
            <input
              type="checkbox"
              checked={settings.followActivePlayer}
              onChange={(e) => updateSettings({ followActivePlayer: e.target.checked })}
            />
            <span>{tr("Seguir o jogador ativo")}</span>
          </label>
          <p className="settings-section__hint">{tr("Ao mudar o turno, mostra só a mesa do jogador ativo. Você pode trocar a vista até o próximo turno.")}</p>
        </section>
        <section className="help-section">
          <h3 className="help-section__title">{tr("Campos da mesa")}</h3>
          <p className="settings-section__hint">{tr("Só muda a sua tela. = e − também trocam o tamanho das cartas.")}</p>
          <SettingSeg label={tr("Permanentes")} options={PERMANENTS_DISPLAYS} value={settings.permanentsDisplay} onPick={(permanentsDisplay) => updateSettings({ permanentsDisplay })} />
          <p className="settings-section__hint">{tr("No modo reduzido, as faixas guardam artefatos, encantamentos e terrenos em chips, e as cartas encolhem para caber. Sempre visíveis: todas as permanentes à mostra, no mesmo tamanho para todos os jogadores, e o campo rola quando falta espaço.")}</p>
          <SettingSeg label={tr("Tamanho das cartas")} options={CARD_SIZES} value={settings.cardSize} onPick={(cardSize) => updateSettings({ cardSize })} />
          <SettingSeg label={tr("Terrenos")} options={LANDS_POSITIONS} value={settings.landsPosition} onPick={(landsPosition) => updateSettings({ landsPosition })} />
          <SettingSeg label={tr("Altura da mão")} options={HAND_HEIGHTS} value={settings.handHeight} onPick={(handHeight) => updateSettings({ handHeight })} />
        </section>
        <section className="help-section">
          <h3 className="help-section__title">{tr("Velocidade de animação")}</h3>
          <p className="settings-section__hint">{tr("O mesmo controle do menu ⋯ da mesa. Só muda quanto tempo cada evento fica na tela, nunca a regra.")}</p>
          <div className="seg seg--lg" role="radiogroup" aria-label={tr("Velocidade de animação")}>
            {ANIMATION_SPEEDS.map((s) => (
              <button
                key={s}
                type="button"
                role="radio"
                aria-checked={settings.animationSpeed === s}
                className={settings.animationSpeed === s ? 'is-on' : ''}
                onClick={() => updateSettings({ animationSpeed: s })}
              >
                {s}x
              </button>
            ))}
          </div>
        </section>

        <section className="help-section">
          <h3 className="help-section__title">{tr("Intensidade de efeito")}</h3>
          <div className="settings-cards" role="radiogroup" aria-label={tr("Intensidade de efeito")}>
            {EFFECT_INTENSITIES.map((opt) => (
              <label key={opt.value} className={`settings-card${settings.effectIntensity === opt.value ? ' is-on' : ''}`}>
                <input
                  type="radio"
                  name="effectIntensity"
                  checked={settings.effectIntensity === opt.value}
                  onChange={() => updateSettings({ effectIntensity: opt.value })}
                />
                <strong>{opt.label}</strong>
                <span>{opt.body}</span>
              </label>
            ))}
          </div>
        </section>

        <KeysSettings />

        <section className="help-section">
          <h3 className="help-section__title">{tr("Nome da carta na mesa")}</h3>
          <label className="settings-option">
            <input
              type="checkbox"
              checked={settings.showCardNameOverlay}
              onChange={(e) => updateSettings({ showCardNameOverlay: e.target.checked })}
            />
            <span>{tr("Mostrar um rótulo com o nome sobre cada carta com arte")}</span>
          </label>
        </section>

        <section className="help-section">
          <h3 className="help-section__title">{tr("Playmat do seu campo")}</h3>
          <p className="settings-section__hint">{tr("Só no seu cliente — ninguém mais na mesa vê essa escolha.")}</p>
          <div className="settings-row settings-row--swatches" role="radiogroup" aria-label="Playmat">
            {PLAYMATS.map((pm) => (
              <button
                key={pm.value}
                type="button"
                role="radio"
                aria-checked={settings.playmat === pm.value}
                className={`settings-mat${settings.playmat === pm.value ? ' is-on' : ''}`}
                onClick={() => updateSettings({ playmat: pm.value })}
              >
                <span className={`settings-swatch settings-swatch--${pm.value}`} aria-hidden />
                <span className="settings-mat__name">{pm.label}</span>
              </button>
            ))}
          </div>
        </section>
        <section className="help-section settings-learning">
          <h3 className="help-section__title">{tr("Ajuda e aprendizado")}</h3>
          <label className="settings-option">
            <input type="checkbox" checked={settings.rulesAssistant} onChange={(e) => updateSettings({ rulesAssistant: e.target.checked })} />
            <span>{tr("Assistente de regras")}</span>
          </label>
          <p className="settings-section__hint">{tr("Para quem está aprendendo Magic: uma dica na sua barra de jogador explica a fase atual, a pilha e o combate. Não muda nada para os outros jogadores.")}</p>
          {settings.rulesAssistant && seen.size > 0 && <button type="button" className="btn-ghost settings-learning__button" onClick={restoreHints}><RotateCcw size={15} />{tr("Mostrar de novo as dicas dispensadas")}</button>}
          {onTutorial && <>
            <p className="settings-section__hint">{tr("Pratique numa mesa local. Você pode repetir o treino quando quiser.")}</p>
            <div className="settings-learning__row">
              <button type="button" className="btn-ghost settings-learning__button" onClick={() => onTutorial('mesa')}><RotateCcw size={15} />{tr("Refazer tutorial")}</button>
              <button type="button" className="btn-ghost settings-learning__button" onClick={() => onTutorial('turno')}><GraduationCap size={15} />{tr("Aprenda a jogar")}</button>
            </div>
          </>}
        </section>
      </div>
    </Dialog>
  );
}
