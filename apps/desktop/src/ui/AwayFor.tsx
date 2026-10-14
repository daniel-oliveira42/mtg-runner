import { useEffect, useState } from 'react';
import { formatElapsed } from './elapsedTime';

/**
 * How long a seat has been away, ticking every second. Its own component so
 * the tick re-renders this text, not the table around it. `since` is the
 * host's clock (`presence.since`); a skew that puts it ahead reads 00:00.
 */
export function AwayFor({ since }: { since: number }) {
  const [now, setNow] = useState(Date.now);
  useEffect(() => {
    const interval = window.setInterval(() => setNow(Date.now()), 1000);
    return () => window.clearInterval(interval);
  }, []);
  return <span className="away-for">{formatElapsed(since, now)}</span>;
}
