import { useSyncExternalStore } from 'react';
import { getAccessIdentity, useAccessIdentity, type AccessIdentity } from './accessIdentity';
import { cleanNickname, getSettings, subscribeSettings } from './settings';

/** A manual nickname wins; the login name stays a default, never a saved preference. */
export function playerNickname(nickname: string, identity: AccessIdentity | null): string {
  return cleanNickname(nickname) || cleanNickname(identity?.name ?? '');
}

export function usePlayerNickname(): string {
  const settings = useSyncExternalStore(subscribeSettings, getSettings);
  return playerNickname(settings.nickname, useAccessIdentity());
}

/** Direct invites can claim a seat before the profile corner has finished loading. */
export async function nicknameForClaim(): Promise<string> {
  const identity = await getAccessIdentity();
  return playerNickname(getSettings().nickname, identity);
}
