/** Related emblems stay separate from permanent tokens, including The Ring's emblem face. */
import type { CardDefinition, EmblemSpec, OracleId } from '@mtg-runner/engine';

export interface CardEmblem {
  spec: EmblemSpec;
  art?: string;
}

export function toEmblemSpec(def: CardDefinition, name?: string): EmblemSpec | null {
  const named = def.faces.findIndex((f) => f.name.toLowerCase() === name?.toLowerCase());
  const index = named >= 0 ? named : def.faces.findIndex((f) => /^Emblem\b/.test(f.typeLine));
  const face = def.faces[index];
  return face && /^Emblem\b/.test(face.typeLine) ? { name: face.name, text: face.oracleText, artId: `emblem:${def.oracleId}:${index}` } : null;
}

export function deckEmblems(perCard: readonly (readonly CardEmblem[])[]): { emblems: EmblemSpec[]; art: Record<OracleId, string> } {
  const found = new Map<string, CardEmblem>();
  for (const list of perCard) for (const item of list) {
    const key = JSON.stringify([item.spec.name, item.spec.text]);
    const prev = found.get(key);
    if (!prev || (!prev.art && item.art)) found.set(key, item);
  }
  const art: Record<OracleId, string> = {};
  for (const { spec, art: image } of found.values()) if (spec.artId && image) art[spec.artId] = image;
  return { emblems: [...found.values()].map((e) => e.spec), art };
}
