/**
 * Idle TTL for an online room (V1.2.1 I3). The Durable Object alarm re-checks
 * `lastActiveAt`; activity (claim / start / submit) pushes the deadline.
 * ~6 h is aggressive enough that abandoned DOs don't linger on the Free tier,
 * and long enough for a Commander pod that went to dinner.
 */
export const ROOM_TTL_MS = 6 * 60 * 60 * 1000;
