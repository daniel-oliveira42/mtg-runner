import { tr, type Language, type MessageKey } from './index';
import { getSettings } from '../game/settings';
import { en } from './en';
import { pt } from './pt';

const known: Record<string, MessageKey> = {
  'attachment would create a cycle': 'Não é possível criar um ciclo de anexos.',
  'game is over': 'A partida terminou.',
  'player has lost': 'Você já saiu da partida.',
  'stale decision': 'A decisão mudou. Confira as opções atuais.',
  'not your decision': 'Aguarde sua vez de decidir.',
  'no pending decision': 'Não há uma decisão pendente.',
  'manual actions are not allowed for this seat': 'Ações manuais não estão disponíveis neste assento.',
  "cannot act on another player's cards": 'Não é sua carta para esta ação.',
  'cannot copy a face-down permanent': 'Vire a carta para cima antes de copiá-la.',
  'turn it face up first': 'Vire a carta para cima primeiro.',
  'already face up': 'A carta já está virada para cima.',
  'only exile, or the battlefield at the table, can hold a face-down card': 'Só o exílio e, na mesa manual, o campo recebem carta virada para baixo.',
  'only a double-faced card enters with its other face': 'Só carta de duas faces entra pela outra face.',
  'only the battlefield takes a card by its other face': 'Só o campo recebe a carta pela outra face.',
  'a face-down card shows no face': 'Carta virada para baixo não mostra nenhuma face.',
  'only a face-down exile is exiled by someone': 'Só carta exilada virada para baixo tem quem a exilou.',
  'that player has left the game': 'Esse jogador já saiu da partida.',
  // Host.requestRewind / respondRewind
  'quem saiu da partida não desfaz': 'Quem saiu da partida não desfaz.',
  'já há um pedido de desfazer esperando resposta': 'Já há um pedido de desfazer esperando resposta.',
  'fora do alcance — só dentro do turno': 'Só dá para desfazer dentro do turno.',
  'esse pedido de desfazer não está mais aberto': 'Esse pedido de desfazer não está mais aberto.',
  'quem saiu da partida não reinicia': 'Quem saiu da partida não reinicia.',
  'já há um pedido de reinício esperando resposta': 'Já há um pedido de reinício esperando resposta.',
  'esse pedido de reinício não está mais aberto': 'O pedido de reinício não está mais aberto.',
};
const escape = (text: string) => text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
const patterns = (Object.keys(en) as MessageKey[]).flatMap(key => [pt[key], en[key]].map(template => ({
  key,
  // Only application error messages go through this lookup, never card/player/user content.
  pattern: new RegExp('^' + template.split(/\{\d+\}/).map(escape).join('(.*?)') + '$', 's'),
  slots: [...template.matchAll(/\{(\d+)\}/g)].map(match => Number(match[1])),
})));

export function errorMessage(raw: string, language: Language = getSettings().language): string {
  if (known[raw]) return tr(known[raw], [], language);
  if (/unknown object|no object|object .* not found|not on battlefield/i.test(raw)) return tr('Esta carta não está mais disponível.', [], language);
  if (/not your (card|object|permanent)|not controlled/i.test(raw)) return tr('Não é sua carta para esta ação.', [], language);
  for (const entry of patterns) {
    const match = entry.pattern.exec(raw);
    if (!match) continue;
    const args: string[] = [];
    entry.slots.forEach((slot, index) => { args[slot] = match[index + 1]!; });
    return tr(entry.key, args, language);
  }
  return tr('Não foi possível executar a ação. Tente novamente.', [], language);
}
