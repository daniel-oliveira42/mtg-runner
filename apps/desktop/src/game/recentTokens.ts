/**
 * The tokens you made lately, for the token window's "Recentes" row
 * (polimento 1.4b). Kept on this device, in localStorage, newest first and one
 * entry per token identity (`tokenOracleId`): making a Treasure again moves it
 * to the front instead of listing it twice. Best effort like the settings — a
 * blocked or corrupt storage just means no recents.
 */
import { tokenOracleId, type TokenSpec } from '@mtg-runner/engine';

const RECENT_KEY = 'mtg-runner:recent-tokens';
export const RECENT_MAX = 8;

export function pushRecent(list: readonly TokenSpec[], spec: TokenSpec): TokenSpec[] {
  const id = tokenOracleId(spec);
  return [spec, ...list.filter((t) => tokenOracleId(t) !== id)].slice(0, RECENT_MAX);
}

function isSpec(v: unknown): v is TokenSpec {
  if (!v || typeof v !== 'object') return false;
  const t = v as Record<string, unknown>;
  return typeof t.name === 'string' && t.name.trim() !== '' && Array.isArray(t.colors) && Array.isArray(t.types) && Array.isArray(t.subtypes) && Array.isArray(t.keywords);
}

export function loadRecentTokens(): TokenSpec[] {
  try {
    const raw = localStorage.getItem(RECENT_KEY);
    const parsed: unknown = raw ? JSON.parse(raw) : [];
    return Array.isArray(parsed) ? parsed.filter(isSpec).slice(0, RECENT_MAX) : [];
  } catch {
    return [];
  }
}

export function rememberToken(spec: TokenSpec): TokenSpec[] {
  const next = pushRecent(loadRecentTokens(), spec);
  try {
    localStorage.setItem(RECENT_KEY, JSON.stringify(next));
  } catch {
    // private window, quota: the token was still made
  }
  return next;
}
