import { tr } from '../i18n';

export function DevelopmentRibbon() {
  return (
    <span className="development-ribbon">
      <span className="development-ribbon__text">{tr('Em desenvolvimento')}</span>
    </span>
  );
}

export function DevelopmentNotice() {
  return <span className="development-notice">{tr('Modo experimental, ainda incompleto e sem polimento. O foco atual é a mesa manual.')}</span>;
}
