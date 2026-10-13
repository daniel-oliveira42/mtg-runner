import type { MessageKey } from '../i18n';
/** Classic Magic table banter — the landing shows one per visit, the loading screen rotates them. */
export const QUIPS = [
  "Stax é pra gente malvada",
  "Mono blue não entra",
  "Não era bracket 4?",
  "1 land no mulligan é o suficiente",
  "Land destruction builds character",
  "Vamo fazer um acordo...",
  "É só um Sol Ring, pessoal",
  "Counterspell é sujeito a paulada",
  "Isso gera trigger?",
  "Board wipe só pra garantir",
  "Minha mana base é um ato de fé",
  "Combo no turno 3? Sem querer",
  "Política: você não me ataca, eu não te mato",
  "Grave é extensão da mão",
  "Quem joga azul não tem amigos, tem alvos",
] as const satisfies readonly MessageKey[];

// UI flavour, not game state: the "RNG only via state.rng" rule is about the engine.
export function pickQuip(): MessageKey {
  return QUIPS[Math.floor(Math.random() * QUIPS.length)]!;
}
