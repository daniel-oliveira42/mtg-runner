import { tr } from '../i18n';
/**
 * Persistent keyword/flag/counter chips on a card, plus the overflow popover
 * and the flyover that plays when P/T, keywords or counters change.
 */
import { motion } from 'motion/react';
import { useLayoutEffect, useRef, useState, type MouseEvent } from 'react';
import type { LucideIcon } from 'lucide-react';
import {
  ArrowUpToLine,
  Ban,
  BrickWall,
  CircleDot,
  CircleSlash,
  Eraser,
  Eye,
  EyeOff,
  Feather,
  Flame,
  Footprints,
  Ghost,
  Heart,
  Lock,
  Minus,
  Plus,
  Shield,
  ShieldCheck,
  ShieldOff,
  Skull,
  Sparkles,
  Sword,
  Swords,
  Zap,
} from 'lucide-react';
import type { ModifierFlag, ObjectView } from '@mtg-runner/engine';
import { Icon } from './Icon';
import {
  FLAG_LABEL,
  KEYWORD_LABEL,
  STATUS_MAX,
  STATUS_MAX_COMPACT,
  cardStatusItems,
  formatPump,
  visibleStatus,
  type StatusItem,
} from './statusItems';

const ICONS: Record<string, LucideIcon> = {
  flying: Feather,
  reach: ArrowUpToLine,
  deathtouch: Skull,
  lifelink: Heart,
  haste: Flame,
  vigilance: Eye,
  defender: BrickWall,
  flash: Zap,
  trample: Footprints,
  'first strike': Sword,
  'double strike': Swords,
  menace: Ghost,
  indestructible: ShieldCheck,
  hexproof: Shield,
  shroud: Ban,
  doesntUntap: Lock,
  cantAttack: CircleSlash,
  cantBlock: ShieldOff,
  losesAbilities: Eraser,
  unblockable: EyeOff,
  '+1/+1': Plus,
  '-1/-1': Minus,
  pump: Sparkles,
};

export function statusIcon(key: string): LucideIcon {
  return ICONS[key] ?? CircleDot;
}

export function StatusGlyph({ item, size = 12 }: { item: StatusItem; size?: number }) {
  if (item.kind === 'plus' || item.kind === 'minus' || item.kind === 'pump' || item.kind === 'counter') {
    return <span className={`card-status__text card-status__text--${item.kind}`}>{item.text ?? item.label}</span>;
  }
  return <Icon icon={statusIcon(item.key)} size={size} />;
}

export function CardStatus({ card, compact }: { card: ObjectView; compact?: boolean }) {
  const items = cardStatusItems(card);
  const max = compact ? STATUS_MAX_COMPACT : STATUS_MAX;
  const { shown, overflow } = visibleStatus(items, max);
  const [open, setOpen] = useState(false);
  if (items.length === 0) return null;

  const block = (e: MouseEvent) => {
    e.stopPropagation();
    e.preventDefault();
  };

  return (
    <div className={`card-status ${compact ? 'card-status--compact' : ''}`}>
      {shown.map((item) => (
        <span key={item.id} className={`card-status__chip card-status__chip--${item.kind}`} title={item.label}>
          <StatusGlyph item={item} size={compact ? 10 : 12} />
        </span>
      ))}
      {overflow > 0 && (
        <button
          type="button"
          className="card-status__more"
          title={tr("{0} mais — {1}", [overflow, items.map((i) => i.label).join(', ')])}
          aria-label={tr("{0} efeitos a mais", [overflow])}
          onMouseEnter={() => setOpen(true)}
          onMouseLeave={() => setOpen(false)}
          onClick={block}
          onMouseDown={block}
        >
          +{overflow}
          {open && (
            <span className="card-status__pop" role="tooltip">
              {items.map((item) => (
                <span key={item.id} className="card-status__pop-row">
                  <StatusGlyph item={item} size={12} />
                  {item.label}
                </span>
              ))}
            </span>
          )}
        </button>
      )}
    </div>
  );
}

interface FxSnap {
  objectId: number;
  power: number | null;
  toughness: number | null;
  damage: number;
  keywords: string[];
  flags: string[];
  plus: number;
  minus: number;
  loyalty: number;
  others: Record<string, number>;
}

interface Fly {
  id: number;
  text: string;
  tone: 'good' | 'bad';
  key?: string;
}

let flySeq = 0;

function takeSnap(card: ObjectView): FxSnap {
  const others: Record<string, number> = {};
  for (const [k, n] of Object.entries(card.counters)) {
    if (k === '+1/+1' || k === '-1/-1' || k === 'loyalty') continue;
    others[k] = n;
  }
  const flags = [...new Set(card.modifiers.flatMap((m) => m.flags ?? []))];
  return {
    objectId: card.objectId,
    power: card.power,
    toughness: card.toughness,
    damage: card.damage,
    keywords: card.keywords.map((k) => k.toLowerCase()),
    flags,
    plus: card.counters['+1/+1'] ?? 0,
    minus: card.counters['-1/-1'] ?? 0,
    loyalty: card.counters.loyalty ?? 0,
    others,
  };
}

/** Skip the first paint of a physical card; animate later diffs on that same object. */
export function useCardFx(card: ObjectView): { flies: Fly[]; dismiss: (id: number) => void; ptPulse: number } {
  const prev = useRef<FxSnap | null>(null);
  const [flies, setFlies] = useState<Fly[]>([]);
  const [ptPulse, setPtPulse] = useState(0);

  const cardRef = useRef(card);
  cardRef.current = card;
  const key = `${card.objectId}|${card.power}|${card.toughness}|${card.damage}|${card.keywords.join(',')}|${JSON.stringify(card.counters)}|${card.modifiers.map((m) => m.id).join(',')}`;

  useLayoutEffect(() => {
    const snap = takeSnap(cardRef.current);
    const last = prev.current;
    prev.current = snap;
    if (!last || last.objectId !== snap.objectId) return;

    const next: Fly[] = [];
    const plusDelta = snap.plus - last.plus;
    const minusDelta = snap.minus - last.minus;
    const dp = (snap.power ?? 0) - (last.power ?? 0);
    const dt = (snap.toughness ?? 0) - (last.toughness ?? 0);

    if (plusDelta !== 0) {
      next.push({ id: ++flySeq, text: formatPump(plusDelta, plusDelta), tone: plusDelta > 0 ? 'good' : 'bad' });
    } else if (minusDelta !== 0) {
      next.push({ id: ++flySeq, text: formatPump(-minusDelta, -minusDelta), tone: minusDelta > 0 ? 'bad' : 'good' });
    } else if (dp !== 0 || dt !== 0) {
      next.push({ id: ++flySeq, text: formatPump(dp, dt), tone: dp < 0 || dt < 0 ? 'bad' : 'good' });
    }

    for (const k of snap.keywords) {
      if (!last.keywords.includes(k)) {
        next.push({ id: ++flySeq, text: KEYWORD_LABEL[k] ?? k, tone: 'good', key: k });
      }
    }
    for (const f of snap.flags) {
      if (!last.flags.includes(f)) {
        next.push({
          id: ++flySeq,
          text: FLAG_LABEL[f as ModifierFlag] ?? f,
          tone: 'bad',
          key: f,
        });
      }
    }

    // damage has no flyover: only damageDealt marks it, and ImpactLayer's
    // number already lands on the card — two "−3"s read as six damage

    const loy = snap.loyalty - last.loyalty;
    if (loy !== 0) next.push({ id: ++flySeq, get text() { return tr("lealdade {0}{1}", [loy > 0 ? '+' : '', loy]); }, tone: loy > 0 ? 'good' : 'bad' });

    for (const [name, n] of Object.entries(snap.others)) {
      const d = n - (last.others[name] ?? 0);
      if (d === 0) continue;
      next.push({ id: ++flySeq, text: `${name} ${d > 0 ? '+' : ''}${d}`, tone: d > 0 ? 'good' : 'bad' });
    }

    if (next.length === 0) return;
    setFlies((f) => [...f, ...next]);
    if (dp !== 0 || dt !== 0) setPtPulse((n) => n + 1);
  }, [key]);

  const dismiss = (id: number) => setFlies((f) => f.filter((x) => x.id !== id));
  return { flies, dismiss, ptPulse };
}

export function CardFlyovers({
  flies,
  dismiss,
  reduced,
  speed = 1,
}: {
  flies: Fly[];
  dismiss: (id: number) => void;
  /** settings' "intensidade de efeito: reduzida" — a quick fade, no travel */
  reduced?: boolean;
  /** settings' animation speed — the flyover keeps pace with the queue */
  speed?: number;
}) {
  if (flies.length === 0) return null;
  return (
    <div className="card-fly">
      {flies.map((fly, i) => (
        <motion.span
          key={fly.id}
          className={`card-fly__item card-fly__item--${fly.tone}`}
          initial={{ y: reduced ? 0 : 6, opacity: 1, scale: 0.85 }}
          animate={{ y: reduced ? 0 : -22 - i * 14, opacity: 0, scale: 1 }}
          transition={{ duration: (reduced ? 0.35 : 0.85) / speed, ease: 'easeOut' }}
          onAnimationComplete={() => dismiss(fly.id)}
        >
          {fly.key && <Icon icon={statusIcon(fly.key)} size={11} />}
          {fly.text}
        </motion.span>
      ))}
    </div>
  );
}
