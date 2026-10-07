/**
 * Settings overlay opened from the topbar gear button (and the landing):
 * visual/performance preferences, all client-only
 * (apps/desktop/src/game/settings.ts) — the engine and the network never see
 * any of it. Same Dialog.tsx shell as the help.
 */
import { useSyncExternalStore } from 'react';
import { Dialog } from './Dialog';
import {
  getSettings,
  subscribeSettings,
  updateSettings,
  type AnimationSpeed,
  type EffectIntensity,
  type Playmat,
} from '../game/settings';

const ANIMATION_SPEEDS: AnimationSpeed[] = [0.5, 1, 2, 4];

const EFFECT_INTENSITIES: { value: EffectIntensity; label: string; body: string }[] = [
  { value: 'full', label: 'Completa', body: 'Brilhos pulsantes e textos flutuantes de dano/+1/+1.' },
  { value: 'reduced', label: 'Reduzida', body: 'Anéis estáticos, sem pulso; textos flutuantes mais curtos.' },
  { value: 'off', label: 'Desligada', body: 'Sem brilhos extras nem textos flutuantes — só o essencial (tapped, vida, P/T).' },
];

const PLAYMATS: { value: Playmat; label: string }[] = [
  { value: 'padrao', label: 'Padrão' },
  { value: 'verde-floresta', label: 'Verde floresta' },
  { value: 'azul-gelo', label: 'Azul gelo' },
  { value: 'roxo-arcano', label: 'Roxo arcano' },
  { value: 'carvao', label: 'Carvão' },
];

export function SettingsPanel({ onClose }: { onClose: () => void }) {
  const settings = useSyncExternalStore(subscribeSettings, getSettings);

  return (
    <Dialog title="Configurações" eyebrow="Só neste aparelho" className="settings-modal" onClose={onClose}>
      <div className="help-modal__body help-modal__body--stack">
        <section className="help-section">
          <h3 className="help-section__title">Velocidade de animação</h3>
          <p className="settings-section__hint">
            O mesmo controle do menu ⋯ da mesa. Só muda quanto tempo cada evento fica na tela, nunca a regra.
          </p>
          <div className="seg seg--lg" role="radiogroup" aria-label="Velocidade de animação">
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
          <h3 className="help-section__title">Intensidade de efeito</h3>
          <div className="settings-cards" role="radiogroup" aria-label="Intensidade de efeito">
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

        <section className="help-section">
          <h3 className="help-section__title">Nome da carta na mesa</h3>
          <label className="settings-option">
            <input
              type="checkbox"
              checked={settings.showCardNameOverlay}
              onChange={(e) => updateSettings({ showCardNameOverlay: e.target.checked })}
            />
            <span>Mostrar um rótulo com o nome sobre cada carta com arte</span>
          </label>
        </section>

        <section className="help-section">
          <h3 className="help-section__title">Playmat do seu campo</h3>
          <p className="settings-section__hint">Só no seu cliente — ninguém mais na mesa vê essa escolha.</p>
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
      </div>
    </Dialog>
  );
}
