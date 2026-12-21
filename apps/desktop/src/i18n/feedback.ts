import type { Language } from './index';

export const feedbackPrivacyNotice: Record<Language, string> = {
  'pt-BR': 'O nome é opcional. O relato inclui a descrição, o nome informado e o diagnóstico. Dependendo da configuração, o relato pode ser publicado no GitHub ou enviado à equipe no Discord.',
  en: 'Your name is optional. The report includes the description, the name you enter and diagnostics. Depending on server settings, it may be published on GitHub or sent to the team on Discord.',
};

export const feedbackTriageReceipt: Record<Language, string> = {
  'pt-BR': 'A equipe recebeu seu relato para triagem. Referência',
  en: 'The team received your report for review. Reference',
};
