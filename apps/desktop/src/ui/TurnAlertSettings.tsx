import { useEffect, useRef, useState, useSyncExternalStore } from 'react';
import { Bell, Volume2 } from 'lucide-react';
import { tr } from '../i18n';
import { getSettings, subscribeSettings, updateSettings } from '../game/settings';
import { requestTurnNotificationPermission, turnNotificationPermission, TurnAlertPresenter } from '../game/turnAlerts';

export function TurnAlertSettings() {
  const settings = useSyncExternalStore(subscribeSettings, getSettings);
  const [permission, setPermission] = useState(turnNotificationPermission);
  const [requesting, setRequesting] = useState(false);
  const [testResult, setTestResult] = useState<boolean | null>(null);
  const preview = useRef<TurnAlertPresenter | null>(null);
  useEffect(() => {
    const refresh = () => setPermission(turnNotificationPermission());
    window.addEventListener('focus', refresh);
    return () => { window.removeEventListener('focus', refresh); preview.current?.dispose(); preview.current = null; };
  }, []);

  const enableNotifications = async () => {
    setRequesting(true);
    const result = await requestTurnNotificationPermission();
    setPermission(result);
    updateSettings({ turnAlertNotification: result === 'granted' });
    setRequesting(false);
  };
  const test = async () => {
    preview.current ??= new TurnAlertPresenter();
    setTestResult(await preview.current.show(0, getSettings(), true));
  };

  return (
    <section className="help-section">
      <h3 className="help-section__title">{tr('Aviso do seu turno')}</h3>
      <p className="settings-section__hint">{tr('Um aviso quando seu turno começa, incluindo turnos extras. Não avisa a cada fase nem ao reconectar.')}</p>
      <div className="settings-row settings-row--stack">
        <label className="settings-option">
          <input type="checkbox" checked={settings.turnAlertSound} onChange={(e) => updateSettings({ turnAlertSound: e.target.checked })} />
          <Volume2 size={16} aria-hidden /><span>{tr('Tocar som')}</span>
        </label>
        <label className="turn-alert-volume">
          <span>{tr('Volume do aviso')}</span>
          <input type="range" min={0} max={100} step={5} value={settings.turnAlertVolume} disabled={!settings.turnAlertSound}
            onChange={(e) => updateSettings({ turnAlertVolume: Number(e.target.value) })} />
          <output>{settings.turnAlertVolume}%</output>
        </label>
        <label className="settings-option">
          <input type="checkbox" checked={settings.turnAlertNotification} disabled={requesting || permission === 'unsupported'}
            onChange={(e) => { if (e.target.checked) void enableNotifications(); else updateSettings({ turnAlertNotification: false }); }} />
          <Bell size={16} aria-hidden /><span>{tr('Mostrar notificação do sistema')}</span>
        </label>
        <p className="settings-section__hint" role="status">
          {permission === 'unsupported' ? tr('Este navegador não oferece notificações do sistema nesta página.') :
            permission === 'denied' ? tr('Notificações bloqueadas. Para permitir, altere a permissão deste site no navegador.') :
              permission === 'granted' ? tr('Notificações permitidas. Clique no aviso para voltar à mesa.') :
                tr('Ao ativar, o navegador pedirá permissão para mostrar notificações.')}
        </p>
        {settings.turnAlertNotification && permission === 'default' && (
          <button type="button" className="btn-ghost" disabled={requesting} onClick={() => void enableNotifications()}>{tr('Permitir notificações')}</button>
        )}
        <label className="settings-option">
          <input type="checkbox" checked={settings.turnAlertBackgroundOnly} onChange={(e) => updateSettings({ turnAlertBackgroundOnly: e.target.checked })} />
          <span>{tr('Som e notificação só em segundo plano')}</span>
        </label>
        <label className="settings-option">
          <input type="checkbox" checked={settings.turnAlertTitle} onChange={(e) => updateSettings({ turnAlertTitle: e.target.checked })} />
          <span>{tr('Mostrar “Seu turno” no título da aba até voltar à mesa')}</span>
        </label>
        <button type="button" className="btn-ghost" disabled={!settings.turnAlertSound && !settings.turnAlertNotification} onClick={() => void test()}>{tr('Testar som e notificação')}</button>
        <p className="settings-section__hint">{tr('O teste funciona mesmo com a mesa em primeiro plano. Mantenha a mesa aberta para receber os avisos.')}</p>
        {testResult !== null && <p className="settings-section__hint" role="status">{testResult ? tr('Teste emitido com as opções selecionadas.') : tr('Não foi possível emitir um dos avisos. Confira as permissões e o áudio do navegador.')}</p>}
      </div>
    </section>
  );
}
