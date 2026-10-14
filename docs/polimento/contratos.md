# Contratos e interfaces que mudam

> Parte do plano de polimento da mesa manual. Índice, decisões e fluxo de trabalho em [README.md](README.md).
> Conferir antes de abrir o PR: a mudança de contrato entra no mesmo PR em docs/CONTRACTS.md.
> Os números de seção (§) são os do plano original e valem em todos os arquivos — ver o mapa no README.

## 6. Contratos e interfaces que mudam (consolidado)

- **CONTRACTS `project`:**
  - eventos projetados por assento;
  - a seed nunca vai ao cliente;
  - você só age sobre o que vê;
  - anel de desfazer persistido no turno, com aval e sem atravessar concessão ou fim.
- **CONTRACTS `project`, mecânicas gerais:** virada para baixo no campo (vista por quem controla) e exílio virado visto
  por quem exilou.
- **CONTRACTS `apply` e modos:**
  - sessões de grimório em `open` por assento, inclusive sobre o grimório de outro jogador;
  - `moveCard` com `faceDown` para o campo e com `faceIndex`;
  - `manual.turnFaceUp` e `manual.stackNote`;
  - `manual.startTurn` e `manual.adjustPlayerCounter`;
  - `adjustCommanderDamage.life`;
  - taxa ao sair da zona de comando na mesa manual;
  - ficha identificada pela spec.
- **Protocolo do host:** `rewindRequest`, `rewindRespond`, `rewindPending` e `rewindResolved`; `presence.since`;
  erro só para o autor.
- **Edge:**
  - `POST /rooms` sem tokens nem seed;
  - claim de assento ausente depois do início;
  - payload da sala com `play`, `firstPlayer` e apelidos;
  - volta da sala para `lobby` em "Próxima partida";
  - `/art` filtrado.
- **Dados:** relações de ficha de todas as cartas no `cards.sqlite`; `DeckBundle.tokens` nos três caminhos de
  resolução; tabela `card_tokens` no D1.
- **Docs:** ARCHITECTURE (§Mesa, novo layout; §Rede, anel persistido e presença); ROADMAP (itens 2 e 3 parciais); nova
  regra na lista de CONTRACTS. Não mexer em `docs/archive/`.
