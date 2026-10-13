import { useSyncExternalStore } from 'react';
import { getSettings, subscribeSettings } from '../game/settings';
import { en } from './en';
import { pt } from './pt';

export type Language = 'pt-BR' | 'en';
export type MessageKey = keyof typeof en;
export type MessageDescriptor = { key: MessageKey; args?: readonly (string | number)[] };
let scopedLanguage: Language | undefined;

/** Synchronous formatting scope, used to freeze observer-safe history in both languages. */
export function withLanguage<T>(language: Language, format: () => T): T {
  const previous = scopedLanguage;
  scopedLanguage = language;
  try { return format(); } finally { scopedLanguage = previous; }
}
export function tr(key: MessageKey, args: readonly (string | number)[] = [], language: Language = scopedLanguage ?? getSettings().language): string {
  const message = language === 'en' ? en[key] : pt[key];
  return message.replace(/\{(\d+)\}/g, (_, index: string) => String(args[Number(index)] ?? `{${index}}`));
}
export function plural(count: number, one: MessageKey, other: MessageKey, language: Language = scopedLanguage ?? getSettings().language): string {
  return tr(new Intl.PluralRules(language).select(count) === 'one' ? one : other, [count], language);
}
export function useLanguage(): Language {
  return useSyncExternalStore(subscribeSettings, getSettings).language;
}
