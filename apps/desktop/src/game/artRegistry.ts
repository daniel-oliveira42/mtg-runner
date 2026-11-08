/**
 * Every card art the table knows, in one place.
 *
 * Local bundles seed it at startup (`setup.ts`), and an online room adds the
 * art of decklists pasted by other seats (ADR-055) — without that, a pasted
 * deck plays as blank cards, because the client only ships the seven committed
 * bundles. Art keyed by printing wins over art keyed by oracle id: that is how
 * two printings of the same card show different pictures at the same table.
 */
import { copiedOracleId, tokenArtIdOf, type OracleId, type PrintId } from '@mtg-runner/engine';
import { resolveArtSrc, type DeckBundle } from './deck';

export interface ArtPatch {
  art?: Record<string, string>;
  artBack?: Record<string, string>;
  printArt?: Record<string, string>;
  printArtBack?: Record<string, string>;
}

const ART: Record<OracleId, string> = {};
const ART_BACK: Record<OracleId, string> = {};
const PRINT_ART: Record<PrintId, string> = {};
const PRINT_ART_BACK: Record<PrintId, string> = {};

let version = 0;
const listeners = new Set<() => void>();

/** Late art has to repaint cards that already rendered without it. */
export function subscribeArt(listener: () => void): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

export function artVersion(): number {
  return version;
}

export function registerArt(patch: ArtPatch): void {
  const before = version;
  const merge = (target: Record<string, string>, source: Record<string, string> | undefined) => {
    for (const [key, value] of Object.entries(source ?? {})) {
      if (target[key] === value) continue;
      target[key] = value;
      version++;
    }
  };
  merge(ART, patch.art);
  merge(ART_BACK, patch.artBack);
  merge(PRINT_ART, patch.printArt);
  merge(PRINT_ART_BACK, patch.printArtBack);
  if (version !== before) for (const listener of listeners) listener();
}

/**
 * Art only for keys nothing filed yet: the token catalog (tokenCatalog.ts)
 * fills the gaps and never repaints a deck's own token with another printing.
 */
export function registerMissingArt(art: Record<string, string>): void {
  const missing: Record<string, string> = {};
  for (const [key, value] of Object.entries(art)) if (!(key in ART)) missing[key] = value;
  registerArt({ art: missing });
}

export function registerBundleArt(bundle: DeckBundle): void {
  registerArt({
    art: bundle.art,
    ...(bundle.artBack ? { artBack: bundle.artBack } : {}),
    ...(bundle.printArt ? { printArt: bundle.printArt } : {}),
    ...(bundle.printArtBack ? { printArtBack: bundle.printArtBack } : {}),
  });
}

/**
 * A copy token (ADR-029) wears the art of the card it copies; a plain token,
 * the curated art filed under its name and P/T (`tokenArtId`); a transformed
 * card shows its back (ADR-032); a card whose deck named its printing wears
 * that printing (ADR-055).
 */
export function artOf(oracleId: OracleId, faceIndex = 0, printId?: PrintId): string | undefined {
  if (printId) {
    const printed = faceIndex > 0 ? PRINT_ART_BACK[printId] : PRINT_ART[printId];
    if (printed) return resolveArtSrc(printed);
  }
  const source = copiedOracleId(oracleId) ?? oracleId;
  const id = ART[oracleId] ? oracleId : ART[source] ? source : (tokenArtIdOf(source) ?? source);
  return resolveArtSrc((faceIndex > 0 ? ART_BACK[id] : undefined) ?? ART[id]);
}
