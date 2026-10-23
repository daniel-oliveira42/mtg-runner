/**
 * V1.6 fase 3 (ADR-047): `reactStarter` (called by `fileFeedback`, ADR-044)
 * puts a 👍 on the starter post of every new #relatos thread, so voting is one
 * click and the count shows on the thread itself. Nobody read the cron that
 * summed those reactions into `votos:N` labels and a pinned ranking, so it is
 * gone; the reactions stay in Discord.
 */
import { edgeLog } from './log';

export const VOTE_EMOJI = '👍';

export interface VoteEnv {
  DISCORD_BOT_TOKEN?: string;
}

function discordHeaders(token: string): HeadersInit {
  return { Authorization: `Bot ${token}`, 'Content-Type': 'application/json', 'User-Agent': 'mtg-runner-edge' };
}

/**
 * Best-effort: called right after a thread is created (ADR-044). A forum
 * post's starter message shares the thread's id, so this is the only id a
 * caller needs. A failed react just means the count starts one reaction
 * short of what the bot itself would have added — never blocks filing.
 */
export async function reactStarter(env: VoteEnv, threadId: string): Promise<void> {
  if (!env.DISCORD_BOT_TOKEN) return;
  try {
    const res = await fetch(
      `https://discord.com/api/v10/channels/${threadId}/messages/${threadId}/reactions/${encodeURIComponent(VOTE_EMOJI)}/@me`,
      { method: 'PUT', headers: discordHeaders(env.DISCORD_BOT_TOKEN) },
    );
    if (!res.ok) edgeLog('votes.react-failed', { threadId, status: res.status });
  } catch (e) {
    edgeLog('votes.react-failed', { threadId, error: e instanceof Error ? e.message : 'erro' });
  }
}
