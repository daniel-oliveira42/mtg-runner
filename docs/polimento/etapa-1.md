# Etapa 1 — Pronta para a noite

> Parte do plano de polimento da mesa manual. Índice, decisões e fluxo de trabalho em [README.md](README.md).
> Ler só o item da sessão.
> Os números de seção (§) são os do plano original e valem em todos os arquivos — ver o mapa no README.

## 5. Backlog em etapas (legenda)

Esforço: P ≤ 1 dia · M 2–4 dias · G 1–2 semanas. Confiança A (alta), M (média) ou B (baixa). Cada item vira uma feature
branch a partir de `develop`, com regra nova testada em `packages/engine/test/` e `pnpm typecheck && pnpm test`
verdes antes do PR.

### Etapa 1 — Pronta para a noite (recursos essenciais e leitura da mesa)

Resultado esperado: quatro pessoas jogam duas partidas no 13" e no desktop sem travar nem perder informação.
Depende da etapa 0, exceto 1.1 e 1.2, que podem correr em paralelo.

**1.1 Layout "seu campo + faixas"** (G, M)
- Escopo:
  - §4.1 em `Table.tsx`, `Board.tsx`, `seatOrder.ts` (`tableSeatLayout`), `boardLayout.ts`, `SidebarSeats.tsx` e
    `styles.css`.
  - Pilhas de fichas-criatura iguais (`boardLayout.ts:192`).
  - Docas fora da mão (`css`: `.stack-dock`, BatchDock e MarksDock).
  - Vale também no automatizado (D1).
- Riscos: densidade e legibilidade em 1280×600; regressão dos prompts do automatizado (dock "Sua vez", prompt
  ancorado).
- Regra de excesso, que vale para qualquer quantidade:
  1. fichas iguais empilham ×N;
  2. a linha de criaturas e planeswalkers quebra em até duas linhas;
  3. depois disso, a faixa rola na horizontal com o chip "+N", que abre o foco.

  Nada é cortado sem indicação.
- Aceite, mesa cheia (§7.2) em 1280×600 e 1920×960:
  - zero rolagem para ver todas as criaturas e planeswalkers dos três oponentes, até 12 objetos distintos cada (pilhas
    ×N contam como um);
  - com o deck de fichas (§7.2), 40 fichas de 3 tipos ocupam 3 pilhas;
  - P/T legível;
  - sua mão de 7 inteira e sem nada por cima;
  - terrenos alheios como resumo com contagem, virados e cores;
  - mão alheia como número;
  - 1–4 e 0 trocam o foco;
  - partida solo contra 3 bots e `pnpm sim` sem regressão.

**1.2 Personalização** (P, A)
- §4.10 em `game/settings.ts` e `SettingsPanel.tsx`.
- Aceite: as três opções persistem por aparelho e mudam só a sua tela.

**1.3 Apelido e sala sincronizada** (M, M)
- Escopo:
  - §4.2. O apelido vai no claim, a sala o guarda por assento e `PlayerView.name` passa a ser o apelido; o comandante
    aparece ao lado.
  - O payload da sala expõe `play` e `firstPlayer` a todos (hoje vêm do localStorage de quem aperta "Começar";
    `PlayModePicker.tsx:17`).
  - "Eliminado pela mesa (ausente)" em `gameSummary.ts`.
- Aceite:
  - o relato, os avisos e a tela de fim usam o apelido;
  - a mudança de modo na sala aparece para todos.

**1.4 Fichas** (G, M)
- Escopo:
  - Pipeline: o `pnpm cards:import` guarda as relações de ficha (`all_parts` do Scryfall) de **todas** as cartas do
    banco, não só dos decks do catálogo.
  - As cartas-ficha entram no banco por uma busca ampla, que generaliza o que `cards:tokens` faz hoje com a lista
    curada (`scripts/import-token-art.ts`).
  - `DeckBundle.tokens` (spec + arte) sai do mesmo resolvedor para os três caminhos:
    - `pnpm cards:deck`, para o catálogo;
    - `/claim` com `decklistText`, para o deck colado;
    - `POST /decks/resolve`, para a Oficina no solo.
  - Tabela `card_tokens` no D1 (`pnpm cards:sync-d1`).
  - Janela da §4.3; `manual.createToken` com `count` e `controller`, que já existem (`actions.ts:45,72`).
  - Recentes no localStorage.
- Contratos: CONTRACTS §Dados (`DeckBundle.tokens`; o resolvedor do D1 devolve as fichas).
- Riscos: tamanho do D1 e do bundle; carta sem `all_parts` no Scryfall, que fica com Recentes e Livre.
- Aceite:
  - teste do resolvedor com uma decklist inventada de cartas fixture: toda carta com relação de ficha no banco gera a
    ficha sugerida, no catálogo e no caminho colado;
  - no navegador, com um deck colado de fora do catálogo (§7.2): as fichas das cartas dele aparecem com arte;
  - 3 fichas sugeridas em até 4 ações (N, escolher, 3, Enter);
  - ficha livre funciona;
  - fichas iguais empilham ×N com "Separar".

**1.5 Teclado sobre a carta** (M, A)
- §3.3 em `useShortcuts.ts`, `CardMenu.tsx`, `BatchMenu.tsx` e `HelpPanel.tsx`; mapa num módulo novo
  `ui/tableKeymap.ts`.
- Aceite:
  - cada tecla age sobre a carta sob o mouse ou sobre a seleção;
  - os menus mostram a tecla;
  - teclas não disparam em input;
  - o automatizado mantém o mapa atual (teste em `useShortcuts.test.ts`).

**1.6 Começar turno** (P, A)
- Ação `manual.startTurn` (TABLE_ONLY) que desvira (respeitando `doesntUntap`), compra 1 e vai para `main1` como um
  passo só no anel; uma linha no relato (`narrative.ts`).
- Contratos: CONTRACTS §Modos (`'table'`).
- Aceite: teste de engine; U e o botão; um Ctrl+Z desfaz tudo junto.

**1.7 Dano de comandante num gesto** (P, A)
- `adjustCommanderDamage` ganha `life?: boolean`, padrão `true`, e emite os dois eventos; popover da §4.4
  (`Board.tsx:637-674`).
- Contratos: CONTRACTS §Modos (dano de comandante "não mexe na vida" passa a ser opcional).
- Aceite: 7 de dano em 3 ações e uma linha no relato.

**1.8 Aviso de perigo** (P, A)
- Calculado no cliente a partir da view: 0 de vida, 21 de um comandante e 10 de veneno. Sem mudança de contrato.
- Aceite: aparece e some conforme os valores; "Sair da partida" concede.

**1.9 Comandante** (M, M)
- Aviso não bloqueante para o dono.
- Na mesa manual, `moveCard` do próprio comandante da zona de comando para a pilha ou o campo soma em
  `commanderCasts`.
- Contratos: CONTRACTS §Papelão (taxa na mesa manual) e ROADMAP item 2 (parcial: só a mesa manual; regra das lendas
  continua manual).
- Aceite: teste de engine da taxa; aviso com Enter = sim; desfazer volta a taxa.

**1.10 Próxima partida** (M, M)
- `GameOver.tsx` → "Próxima partida".
- A sala volta à fase `lobby` mantendo claims, apelidos e decks marcados (`room.ts:676-684`, `lobby.ts`).
- Assento ausente vira vago.
- O Goldfish mantém "Jogar de novo".
- Aceite (multi-assento): fim, próxima partida, um jogador troca de deck, começar. O assento ausente não entra.

**→ Marco: partida real de quatro (§7.3).**
