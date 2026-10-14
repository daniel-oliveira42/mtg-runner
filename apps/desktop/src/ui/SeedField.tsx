import { tr } from '../i18n';
/**
 * Optional RNG seed for a new solo table (`DeckPicker`). Empty = the app rolls
 * one. Online has no field: the room rolls its own and never tells anyone.
 * Restart always deals a fresh seed.
 */
export type ParsedSeed = number | undefined | 'invalid';

export function parseSeedInput(raw: string): ParsedSeed {
  const t = raw.trim();
  if (!t) return undefined;
  if (!/^\d+$/.test(t)) return 'invalid';
  const n = Number(t);
  return Number.isFinite(n) ? n : 'invalid';
}

export function SeedField({
  value,
  onChange,
  error,
}: {
  value: string;
  onChange: (raw: string) => void;
  error?: string | null;
}) {
  return (
    <label className="seedfield">
      <span className="seedfield__label">Seed</span>
      <input
        className="seedfield__input"
        inputMode="numeric"
        autoComplete="off"
        spellCheck={false}
        value={value}
        onChange={(e) => onChange(e.target.value)}
        placeholder={tr("vazia = aleatória")}
      />
      {error ? <span className="seedfield__error">{error}</span> : null}
    </label>
  );
}
