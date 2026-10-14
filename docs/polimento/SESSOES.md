# Sessões de implementação

Cada divisão do [PROGRESSO.md](PROGRESSO.md) é uma sessão nova do Claude Code. Copie o prompt-padrão, troque `<DIV>`
e ajuste o esforço do modelo ao indicado na tabela do PROGRESSO.

## Prompt-padrão

```text
Sessão de implementação da divisão <DIV> do polimento da mesa manual.

1. Leia docs/polimento/README.md (só "Como trabalhar", o mapa e §1), docs/polimento/PROGRESSO.md e o bloco
   "<DIV>" de docs/polimento/SESSOES.md. Leia só o que esse bloco manda ler.
2. Confira no PROGRESSO que as dependências de <DIV> estão feitas; se não estiverem, pare e me avise.
3. Crie a branch indicada no bloco a partir de develop atualizado.
4. Implemente só o escopo de <DIV>. Regra nova de engine entra com teste em packages/engine/test/ usando
   cartas inventadas (fixtures). Durante o trabalho rode só os testes afetados.
5. No fim: pnpm typecheck && pnpm test. Se o bloco pedir, valide no navegador com pnpm table:drive.
6. Atualize docs/CONTRACTS.md se o contrato mudou e a linha de <DIV> no PROGRESSO (status "em PR",
   branch, desvios do plano, armadilhas para as próximas sessões).
7. Me mostre o resumo e espere meu OK para commitar e abrir o PR para develop.
```

Para paralelizar uma trilha independente (por exemplo 1.1a enquanto a etapa 0 anda), abra a sessão num worktree.
Ao fim de cada sessão, comece outra do zero; não emende duas divisões na mesma conversa.

## Blocos por divisão

Cada bloco diz o que ler, onde mexer e como verificar. Os "pronto quando" completos estão no item do plano.

### 0.1a — Eventos projetados por assento; seed fora do cliente
- Branch: `fix/eventos-por-assento`
- Ler: [etapa-0.md](etapa-0.md) item 0.1 (só a parte de eventos e seed); [contratos.md](contratos.md) §6, linha
  "CONTRACTS `project`".
- Mexer: `packages/engine/src/view.ts` (novo `projectEvent`), `packages/host/src/host.ts` (envio dos passos por
  assento), `apps/desktop/src/game/useTable.ts:289-296` (layoutId sem `cardId`), `apps/edge/src/index.ts`,
  `apps/edge/src/room.ts` (seed fora de respostas; seed de reinício com 32 bits), `apps/desktop/src/ui/format.ts`.
- Verificar: `apps/desktop/test/seatIsolation.test.ts` estendido a `play: 'table'` e aos eventos, nos dois modos;
  animação de compra no Goldfish.

### 0.1b — Você só age sobre o que vê; tokens de assento; arte filtrada
- Branch: `fix/acoes-sobre-o-visivel`
- Ler: [etapa-0.md](etapa-0.md) item 0.1 (regra de ação, `POST /rooms`, `/art`); PROGRESSO, notas da 0.1a.
- Mexer: `packages/engine/src/engine.ts` (checagem de visibilidade nas `manual.*`), `apps/edge/src/index.ts:140-153`,
  claim em `apps/edge/src/room.ts`, `apps/edge/src/bundles.ts` (arte), `apps/desktop/src/game/remoteArt.ts`.
- Verificar: testes de engine (ação sobre objeto oculto alheio → `error`, dono sobre a própria mão passa); teste do
  edge para `POST /rooms` sem tokens.

### 0.2 — Volta à partida e presença
- Branch: `fix/voltar-a-partida`
- Ler: [etapa-0.md](etapa-0.md) item 0.2; [interface.md](interface.md) §4.6.
- Mexer: `apps/desktop/src/game/onlineInvite.ts` (localStorage), claim de assento ausente em `apps/edge/src/room.ts`
  e `lobby.ts`, `webSocketClose` em `room.ts:696-728`, `packages/host/src/host.ts:133-146` e `:207` (pré-jogo),
  tela do convite e banner em `apps/desktop/src/ui/Table.tsx:599-641`.
- Verificar: teste de host para presença sem sinks vivos e pré-jogo com assento que nunca conecta;
  `pnpm table:drive` fechando a aba de um assento (`close`) e voltando nos dois caminhos.

### 0.3a — Desfazer com aval: protocolo e host
- Branch: `feat/desfazer-com-aval`
- Ler: [etapa-0.md](etapa-0.md) item 0.3 (sem a parte de persistência e de UI); [interface.md](interface.md) §4.5.
- Mexer: `packages/host/src/protocol.ts`, `packages/host/src/host.ts` (`rewindInner`, `restartInner`),
  `packages/host/src/route.ts`.
- Verificar: testes de host do cenário M10 (recusa, aceite, ação nova cancela, só ações próprias sai na hora,
  eliminado recebe erro, não atravessa concessão nem passagem de turno).

### 0.3b — Anel de desfazer persistido
- Branch: `feat/desfazer-persistido`
- Ler: [etapa-0.md](etapa-0.md) item 0.3 (persistência); PROGRESSO, notas da 0.3a.
- Mexer: `packages/host/src/host.ts` (snapshot/restore do anel, patches inversos do Immer), `apps/edge/src/room.ts`
  (persistência), `apps/desktop/test/snapshotSize.test.ts`.
- Verificar: teste de host com `snapshot` → `restore` no meio e desfazer funcionando depois; tamanho do snapshot
  dentro do limite.

### 0.3c — UI do desfazer
- Branch: `feat/botao-desfazer`
- Ler: [interface.md](interface.md) §4.5 e §3.6; PROGRESSO, notas da 0.3a.
- Mexer: `apps/desktop/src/ui/Controls.tsx` (botão), `apps/desktop/src/ui/useShortcuts.ts:94-102`,
  `apps/desktop/src/ui/Table.tsx:642` (banner e pedido), `apps/desktop/src/game/useTable.ts`, `i18n/pt.ts`.
- Verificar: `pnpm table:drive` reproduzindo o M10 nas três variantes, com captura do pedido e do banner.

### 0.4 — Grimório por assento
- Branch: `fix/grimorio-por-assento`
- Ler: [etapa-0.md](etapa-0.md) item 0.4; [interface.md](interface.md) §4.7.
- Mexer: `packages/engine/src/library.ts` (`openSession`), `packages/engine/src/turn.ts:401-410` (`enterStep`),
  `packages/engine/src/engine.ts:1064-1083` (`reissueTablePending`), `GameState.open` em `state.ts`,
  `apps/desktop/src/ui/ManualPanel.tsx:35`, abertura da folha sem esperar a fila
  (`apps/desktop/src/game/animationQueue.ts`).
- Verificar: testes de engine (duas sessões simultâneas; `setStep`/`passTurn` não fecham); `pnpm table:drive`
  com duas buscas ao mesmo tempo e o ativo usando o Kit.

### 0.5a — Correções de base na UI
- Branch: `fix/mesa-manual-ui-base`
- Ler: [etapa-0.md](etapa-0.md) item 0.5 (itens de UI).
- Mexer: `CardBox.tsx:229` (enjoo), `BatchMenu.tsx:79-81`, clique duplo em `CardBox.tsx`, `Dialog.tsx:44`,
  `useMarqueeSelect.ts:12-19`, `Controls.tsx:283-318` (itens do automatizado), `useShortcuts.ts` (H, E/B/R),
  `App.tsx:140-145` (Goldfish confirma reiniciar).
- Verificar: testes de UI existentes (`tableGestures`, `useShortcuts`, `marqueeHit`) mais os novos; Goldfish no
  navegador.

### 0.5b — Correções de base na engine e no host
- Branch: `fix/mesa-manual-engine-base`
- Ler: [etapa-0.md](etapa-0.md) item 0.5 (itens de engine e host).
- Mexer: novo `manual.adjustPlayerCounter` (engine e `CardActions.tsx:64-72`, `ManualPanel.tsx:51-54`),
  `packages/engine/src/cards.ts:155-160` e `ctx.ts:602` (ficha pela spec), `turn.ts:957-986` (controle volta ao
  dono), `packages/host/src/host.ts:581` (erro só para o autor).
- Verificar: testes de engine e de host (dois cliques simultâneos somam; duas fichas de mesmo nome e P/T com cores
  diferentes).

### 1.1a — Faixas dos oponentes
- Branch: `feat/faixas-dos-oponentes`
- Ler: [etapa-1.md](etapa-1.md) item 1.1; [interface.md](interface.md) §4.1 (faixa de oponente).
- Mexer: `apps/desktop/src/game/seatOrder.ts` (`tableSeatLayout`), `ui/Table.tsx`, `ui/Board.tsx`,
  `ui/SidebarSeats.tsx` (zonas vão para a faixa), `styles.css`.
- Verificar: `pnpm table:drive serve --w 1280 --h 600`, `setup`, `crowd`; capturas nos três viewports; partida solo
  contra bots (modo automatizado, D1) e `pnpm sim`.

### 1.1b — Seu campo e mão
- Branch: `feat/seu-campo-e-mao`
- Ler: [interface.md](interface.md) §4.1 (seu campo, orçamento em 1280×600) e §3.1 (princípio 5); PROGRESSO,
  notas da 1.1a.
- Mexer: `ui/Table.tsx`, `ui/Board.tsx`, `ui/StackDock.tsx`, `ui/BatchMenu.tsx` (doca), `ui/TableDragLayer.tsx`
  (doca de setas), `styles.css` (painel lateral 240/300 px).
- Verificar: mão de 7 inteira e sem nada por cima com a mesa cheia em 1280×600; prompts do automatizado visíveis.

### 1.1c — Foco e regra de excesso
- Branch: `feat/foco-de-jogador`
- Ler: [interface.md](interface.md) §4.1 (foco) e [etapa-1.md](etapa-1.md) 1.1 (regra de excesso).
- Mexer: `ui/Controls.tsx` (Vista), `App.tsx:88-95`, `ui/useShortcuts.ts` (1–4, 0), `styles.css`.
- Verificar: `pnpm table:drive` com mais de 12 objetos num oponente (chip "+N" abre o foco).

### 1.2 — Personalização
- Branch: `feat/personalizar-mesa`
- Ler: [etapa-1.md](etapa-1.md) item 1.2; [interface.md](interface.md) §4.10.
- Mexer: `apps/desktop/src/game/settings.ts`, `ui/SettingsPanel.tsx`, `styles.css`.
- Verificar: `apps/desktop/test/settings.test.ts`; capturas com cada opção.

### 1.3 — Apelido e sala sincronizada
- Branch: `feat/apelido-na-mesa`
- Ler: [etapa-1.md](etapa-1.md) item 1.3; [interface.md](interface.md) §4.2.
- Mexer: claim e payload da sala (`apps/edge/src/room.ts`, `lobby.ts`), `ui/WaitingRoom.tsx`,
  `ui/PlayModePicker.tsx:17`, `PlayerView.name`, `apps/desktop/src/game/gameSummary.ts`, `narrative.ts`.
- Verificar: testes do edge e do resumo; `pnpm table:drive setup` mostrando apelidos e o modo visível a todos.

### 1.4a — Pipeline de fichas para qualquer deck
- Branch: `feat/fichas-do-deck-dados`
- Ler: [etapa-1.md](etapa-1.md) item 1.4 (pipeline); [contratos.md](contratos.md) linha "Dados".
- Mexer: `scripts/import-cards.ts` (`all_parts`), `scripts/import-token-art.ts` (busca ampla de cartas-ficha),
  `scripts/build-deck.ts` (`DeckBundle.tokens`), `scripts/sync-cards-d1.ts` e `apps/edge/schema.sql`
  (`card_tokens`), `apps/edge/src/decklist.ts` (resolvedor dos três caminhos).
- Verificar: teste do resolvedor com decklist de fixtures; `pnpm cards:import`, `cards:tokens`, `cards:deck`,
  `cards:sync-d1` (local) rodando; um deck colado de fora do catálogo devolve fichas.
- Lembrete: depois do merge, `pnpm cards:sync-d1 --remote` (só com o seu OK).

### 1.4b — Janela de fichas
- Branch: `feat/janela-de-fichas`
- Ler: [interface.md](interface.md) §4.3; PROGRESSO, notas da 1.4a.
- Mexer: novo `ui/TokenDialog.tsx`, `ui/ManualPanel.tsx:24-29`, `ui/CardMenu.tsx` ("Criar ficha…"), atalho N.
- Verificar: 3 fichas sugeridas em até 4 ações; ficha livre; recentes persistem.

### 1.4c — Pilhas ×N de fichas iguais
- Branch: `feat/pilhas-de-fichas`
- Ler: [interface.md](interface.md) §4.3 (último parágrafo).
- Mexer: `ui/boardLayout.ts:137-192`, `ui/CardMenu.tsx` ("Separar", "Virar todas"), seleção da pilha.
- Verificar: `apps/desktop/test/boardLayout.test.ts`; `pnpm table:drive` com 40 fichas de 3 tipos.

### 1.5 — Teclado sobre a carta
- Branch: `feat/teclas-sobre-a-carta`
- Ler: [interface.md](interface.md) §3.3; PROGRESSO, notas da 1.1c e da 1.2.
- Mexer: novo `ui/tableKeymap.ts`, `ui/useShortcuts.ts`, `ui/CardMenu.tsx` e `ui/BatchMenu.tsx` (tecla no item),
  `ui/HelpPanel.tsx`.
- Verificar: `apps/desktop/test/useShortcuts.test.ts` (o automatizado mantém o mapa atual); `pnpm table:drive`
  com `key` sobre a carta sob o mouse.

### 1.6 — Começar turno
- Branch: `feat/comecar-turno`
- Ler: [etapa-1.md](etapa-1.md) item 1.6; [interface.md](interface.md) §4.4.
- Mexer: nova `manual.startTurn` (`packages/engine/src/actions.ts`, `engine.ts`, lista TABLE_ONLY), botão em
  `ui/Table.tsx:948-977`, tecla U, `narrative.ts`.
- Verificar: teste de engine; um Ctrl+Z desfaz tudo.

### 1.7 — Dano de comandante num gesto
- Branch: `feat/dano-de-comandante`
- Ler: [etapa-1.md](etapa-1.md) item 1.7; [interface.md](interface.md) §4.4.
- Mexer: `adjustCommanderDamage` em `engine.ts:858-872` (`life`), popover em `ui/Board.tsx:637-674`.
- Verificar: teste de engine; 7 de dano em 3 ações.

### 1.8 — Aviso de perigo
- Branch: `feat/aviso-de-perigo`
- Ler: [etapa-1.md](etapa-1.md) item 1.8; [interface.md](interface.md) §4.4.
- Mexer: cálculo puro novo em `apps/desktop/src/ui/` (com teste), banner e selo em `ui/Table.tsx` e na faixa.
- Verificar: teste do cálculo; captura do selo.

### 1.9 — Comandante: aviso de volta e taxa
- Branch: `feat/comandante-volta`
- Ler: [etapa-1.md](etapa-1.md) item 1.9; [interface.md](interface.md) §4.4 e §4.11 (comandantes múltiplos).
- Mexer: `moveCard` no `engine.ts` (taxa ao sair da zona de comando na mesa manual), aviso no cliente
  (`ui/Table.tsx`).
- Verificar: teste de engine da taxa (inclusive com dois comandantes); desfazer volta a taxa.

### 1.10 — Próxima partida pela sala
- Branch: `feat/proxima-partida`
- Ler: [etapa-1.md](etapa-1.md) item 1.10; [interface.md](interface.md) §4.8.
- Mexer: `ui/GameOver.tsx`, `apps/edge/src/room.ts:676-684`, `lobby.ts`, `ui/WaitingRoom.tsx`.
- Verificar: `pnpm table:drive`: fim, próxima partida, troca de deck, começar; assento ausente fica vago.

### V1 — Partida real com os quatro
- Não é sessão de código. Preparar com [validacao.md](validacao.md) §7.3 e registrar as issues; depois, uma
  sessão de triagem cria as linhas 3.x no PROGRESSO e reordena a etapa 2.

### 2.1 — Acompanhar os outros
- Branch: `feat/acompanhar-os-outros`
- Ler: [etapa-2-3.md](etapa-2-3.md) item 2.1; [interface.md](interface.md) §4.9.
- Mexer: `apps/desktop/src/game/narrative.ts`, `ui/LiveNarrative.tsx`, `game/pacing.ts`, `ui/CardBox.tsx`,
  `game/turnAlerts.ts` (visibilidade da aba).
- Verificar: `narrative.test.ts`, `pacing.test.ts`; `pnpm table:drive` com outro assento agindo.

### 2.2 — Menus, marcadores, P/T, lote e Esc
- Branch: `feat/menus-da-mesa`
- Ler: [etapa-2-3.md](etapa-2-3.md) item 2.2; [interface.md](interface.md) §3.2, §3.4 e §3.5.
- Mexer: `ui/CardMenu.tsx`, `ui/BatchMenu.tsx`, `ui/useDismiss.ts`, `ui/LibraryOverlays.tsx`, `ui/ActiveEffects.tsx`.
- Verificar: +1/+1 em 6 criaturas em até 3 ações; "Outro marcador…" com sugestões do oracle de um deck fixture.

### 2.3 — Vocabulário, ajuda e tutorial
- Branch: `fix/textos-da-mesa-manual`
- Ler: [etapa-2-3.md](etapa-2-3.md) item 2.3; [interface.md](interface.md) §3.3.
- Mexer: `ui/HelpPanel.tsx`, `game/onboarding.ts`, `i18n/pt.ts`, `ui/DeckPicker.tsx`, `ui/PhaseBar.tsx`.
- Verificar: `onboarding.test.ts`, `i18n.test.ts`; tutorial percorrido no painel do app.

### 2.4 — Arte indisponível
- Branch: `fix/arte-indisponivel`
- Ler: [etapa-2-3.md](etapa-2-3.md) item 2.4.
- Mexer: `ui/CardBox.tsx`, `ui/CardInspector.tsx`.
- Verificar: `pnpm table:drive` com a CDN do Scryfall bloqueada (ou URL inválida forçada no teste).

### 2.5 — Entrada online enxuta
- Branch: `feat/entrada-online`
- Ler: [etapa-2-3.md](etapa-2-3.md) item 2.5.
- Mexer: `ui/OnlineModePicker.tsx`, `ui/NetworkJoin.tsx`, `ui/WaitingRoom.tsx`, `ui/frontdoor/Frame.tsx`.
- Verificar: da entrada à sala em 2 cliques; molduras em 1280×600.

### 2.6a — Virada para baixo no campo
- Branch: `feat/virada-para-baixo`
- Ler: [etapa-2-3.md](etapa-2-3.md) item 2.6 (parte de virada para baixo); [interface.md](interface.md) §4.11.
- Mexer: `engine.ts:362` (`faceDown` para o campo), nova `manual.turnFaceUp`, `view.ts` (2/2 sem nome para os
  outros), `ui/CardMenu.tsx`, `ui/tableGestures.ts` (doca).
- Verificar: testes de engine com fixture; `seatIsolation.test.ts` sem nome nem `cardId` vazando.

### 2.6b — Outra face, revelar a um jogador, exilador vê
- Branch: `feat/faces-e-revelacao`
- Ler: [etapa-2-3.md](etapa-2-3.md) item 2.6 (partes correspondentes); [interface.md](interface.md) §4.11.
- Mexer: `moveCard` com `faceIndex`, `exiledBy` no objeto e `view.ts:201-205`, `ui/CardMenu.tsx:339`.
- Verificar: testes de engine e de isolamento.

### 2.6c — Grimório alheio
- Branch: `feat/grimorio-alheio`
- Ler: [etapa-2-3.md](etapa-2-3.md) item 2.6 (grimório alheio); PROGRESSO, notas da 0.4.
- Mexer: `packages/engine/src/library.ts` (`player ≠ seat`), `view.ts`, chip do grimório na faixa
  (`ui/SidebarSeats.tsx` ou o componente da faixa), `ui/LibraryOverlays.tsx`.
- Verificar: teste de engine (o dono não vê as cartas); `pnpm table:drive` com dois assentos.

### 2.6d — Pilha com texto
- Branch: `feat/nota-na-pilha`
- Ler: [etapa-2-3.md](etapa-2-3.md) item 2.6 (pilha); [interface.md](interface.md) §4.11.
- Mexer: nova `manual.stackNote`, `ui/StackDock.tsx`, `ui/Board.tsx` (itens da pilha), `ui/CardMenu.tsx`.
- Verificar: teste de engine (reordenar e remover, nada resolve).

### 2.6e — Dados dN e marcador de jogador genérico
- Branch: `feat/dados-e-marcadores`
- Ler: [etapa-2-3.md](etapa-2-3.md) item 2.6 (dados e marcador); PROGRESSO, notas da 0.5b.
- Mexer: `ui/ManualPanel.tsx:90-156`, `ui/dice/`.
- Verificar: `diceRoll.test.ts`; marcador "rad" criado e somado por delta.
