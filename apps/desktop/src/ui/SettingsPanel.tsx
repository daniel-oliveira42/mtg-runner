/**
 * Settings overlay opened from the topbar gear button: visual/performance
 * preferences, all client-only (apps/desktop/src/game/settings.ts) — the
 * engine and the network never see any of it. Shell copied from
 * HelpPanel.tsx (same overlay, same Escape-closes behavior).
 */
import { useEffect, useSyncExternalStore } from 'react';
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

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onClose]);

  return (
    <div className="history-overlay" onClick={onClose}>
      <div
        className="history-overlay__panel help-modal"
        role="dialog"
        aria-modal="true"
        aria-label="Configurações"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="history-overlay__head">
          <span>Configurações</span>
          <button type="button" onClick={onClose}>
            Fechar
          </button>
        </div>

        <div className="help-modal__body">
          <section className="help-section">
            <h2 className="help-section__title">Velocidade de animação</h2>
            <p className="settings-section__hint">
              O mesmo controle do menu ⋯ da mesa — mudar aqui também muda lá, e vice-versa. Só afeta quanto tempo cada
              evento fica na tela, nunca a regra.
            </p>
            <div className="settings-row">
              {ANIMATION_SPEEDS.map((s) => (
                <button
                  key={s}
                  type="button"
                  className={settings.animationSpeed === s ? 'btn--picked' : ''}
                  onClick={() => updateSettings({ animationSpeed: s })}
                >
                  {s}x
                </button>
              ))}
            </div>
          </section>

          <section className="help-section">
            <h2 className="help-section__title">Intensidade de efeito</h2>
            <div className="settings-row settings-row--stack">
              {EFFECT_INTENSITIES.map((opt) => (
                <label key={opt.value} className="settings-option">
                  <input
                    type="radio"
                    name="effectIntensity"
                    checked={settings.effectIntensity === opt.value}
                    onChange={() => updateSettings({ effectIntensity: opt.value })}
                  />
                  <span>
                    <strong>{opt.label}</strong>
                    <span className="settings-option__body">{opt.body}</span>
                  </span>
                </label>
              ))}
            </div>
          </section>

          <section className="help-section">
            <h2 className="help-section__title">Nome da carta na mesa</h2>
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
            <h2 className="help-section__title">Playmat do seu campo</h2>
            <p className="settings-section__hint">Só no seu cliente — ninguém mais na mesa vê essa escolha.</p>
            <div className="settings-row settings-row--swatches">
              {PLAYMATS.map((pm) => (
                <button
                  key={pm.value}
                  type="button"
                  className={`settings-swatch settings-swatch--${pm.value}${settings.playmat === pm.value ? ' is-picked' : ''}`}
                  title={pm.label}
                  aria-label={pm.label}
                  onClick={() => updateSettings({ playmat: pm.value })}
                />
              ))}
            </div>
          </section>
        </div>
      </div>
    </div>
  );
}
