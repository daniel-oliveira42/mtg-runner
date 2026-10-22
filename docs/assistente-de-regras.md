# Assistente de regras (modo aprendiz)

Ajuda para quem está aprendendo Magic na mesa manual. Os veteranos não veem nada dele: vem **desligado**, e desligado
não acrescenta nenhum elemento à mesa.

## Princípios

- **Liga quem quer.** Configurações → Ajuda e aprendizado → "Assistente de regras", ou a escolha "Estou aprendendo Magic" no
  convite do primeiro acesso: com ela, "Fazer tutorial" abre o curso "Aprenda a jogar". Vale só neste aparelho e não muda nada para os
  outros jogadores.
- **Nada de regra de carta.** A dica lê só a vista pública: fase marcada, de quem é o turno, pilha, setas e fim de jogo.
  Por isso vale para qualquer deck.
- **Prioridade é por voz.** A mesa manual não controla prioridade, e a dica nunca finge que controla: ensina a perguntar
  "alguém responde?" antes de resolver ou mudar de fase.
- **Não cobre a mesa.** A dica é uma pílula de uma linha na sua barra de jogador, depois de "Comprar 1", nas duas vistas
  (faixas e clássica). O detalhe só abre num clique. Em janela estreita, a pílula vira só a lâmpada. O centro do topbar
  não serve: no notebook de 13" sobram ali uns 160 px.

## Peças

| Peça | Onde |
|---|---|
| `rulesAssistant` (ligado/desligado) | `apps/desktop/src/game/settings.ts` |
| Qual dica mostrar e dicas dispensadas | `apps/desktop/src/game/rulesHints.ts` |
| Pílula e detalhe | `apps/desktop/src/ui/RulesHint.tsx`, montada nas ferramentas da sua barra (`seatTools` em `ui/Table.tsx`) |
| Explicação no `title` de cada fase | `TableStepBar` em `ui/PhaseBar.tsx` (`explain`) |
| Aprenda a jogar | curso `turno` em `ui/Onboarding.tsx`; exercícios e cena em `game/onboarding.ts` |

## Qual dica aparece

A primeira regra que valer:

1. mesa automatizada, antes da partida ou depois do fim: nenhuma;
2. pilha com algo: a dica da pilha;
3. seta de ataque na mesa, com o marcador em Principal 1 ou Combate: bloqueios e dano;
4. turno de outro jogador: o que você pode fazer fora do seu turno;
5. senão: a dica da fase marcada.

"Já entendi" recolhe aquela dica para a lâmpada, guardado no aparelho. "Mostrar de novo as dicas dispensadas", nas
Configurações, traz todas de volta.

## Aprenda a jogar (o curso do turno)

Ensina Magic, não o app. Cada passo abre pela regra (o que acontece e por quê) e termina com um bloco "Na mesa"
dizendo como registrar aquilo aqui. Roda na mesa de treino, com o mesmo guia ancorado do tutorial da mesa; a cena
começa com uma Forest e um Test Bear seus no campo, para o terreno do turno pagar o Test Bear de duas manas.

| # | Passo | O que se aprende | O que se faz |
|---|---|---|---|
| 1 | O objetivo do jogo | 40 de vida, comandante, 21 de dano de comandante, cinco fases | — |
| 2 | Desvirar e manutenção | desvirar devolve os recursos; ninguém joga mágicas | marcar Manutenção |
| 3 | Compra | uma carta por turno; com 3+ jogadores ninguém pula a 1ª compra | marcar Compra e comprar |
| 4 | Terrenos | um por turno, na fase principal, sem usar a pilha | baixar uma Forest |
| 5 | Gerar mana | virar terreno; carta virada já foi usada; mana some no fim da etapa | virar uma Forest |
| 6 | Conjurar uma criatura | custo da carta, momento de feitiço, enjoo de invocação | pagar 2 e pôr o Test Bear |
| 7 | A pilha | responder antes de resolver; resolve quando todos passam | pôr e tirar um item da pilha |
| 8 | Atacar | quem ataca quem, atacar vira, enjoo de invocação | seta de ataque |
| 9 | Bloqueio e dano | bloqueio, poder e resistência, dano ao jogador | tirar 2 de vida de Sam |
| 10 | Segunda principal | igual à primeira, sem segundo terreno | marcar Principal 2 |
| 11 | Fase final | gatilhos da etapa final, limpeza: descarte até 7, dano some | marcar Final |
| 12 | Passar a vez | a vez segue para a esquerda | passar o turno |
| 13 | No turno dos outros | instantâneas, lampejo, habilidades, bloqueio | ler a dica da barra |

Fontes: o [How to Play](https://magic.wizards.com/en/how-to-play) da Wizards (ordem dos assuntos), a página oficial
do [Commander](https://magic.wizards.com/en/formats/commander) e as Regras Completas de 19/06/2026
(103.8, 117, 302.6, 305, 405.5, 500–514, 702.10, 702.20, 903). O texto dos passos segue essas regras; quem mudar um
passo confere a regra antes.

## Como acrescentar uma dica

1. Dê um `HintId` novo e a regra em `rulesHint()`, lendo só a vista pública.
2. Textos com `tr()`, com a tradução em `i18n/en.ts` e `i18n/pt.ts`.
3. Teste em `apps/desktop/test/rulesHints.test.ts`.
