# Etapas 2 e 3 — Fluidez, clareza e acabamento

> Parte do plano de polimento da mesa manual. Índice, decisões e fluxo de trabalho em [README.md](README.md).
> Ler só o item da sessão. A partida real reordena a etapa 2.
> Os números de seção (§) são os do plano original e valem em todos os arquivos — ver o mapa no README.

## 5. Backlog em etapas (legenda)

Esforço: P ≤ 1 dia · M 2–4 dias · G 1–2 semanas. Confiança A (alta), M (média) ou B (baixa). Cada item vira uma feature
branch a partir de `develop`, com regra nova testada em `packages/engine/test/` e `pnpm typecheck && pnpm test`
verdes antes do PR.

### Etapa 2 — Fluidez e clareza

Resultado esperado: menos cliques e mais leitura do que os outros fizeram. A partida real reordena os itens desta
etapa.

**2.1 Acompanhar os outros** (M, M)
- §4.9 em `narrative.ts`, `LiveNarrative.tsx`, `pacing.ts`, `CardBox.tsx` e `turnAlerts.ts` (visibilidade da aba).
- Aceite:
  - o contorno aparece e some como descrito;
  - o M11 vira duas linhas agrupadas;
  - o resumo aparece ao voltar à aba depois de 30 s ou mais.

**2.2 Menus, marcadores, P/T, lote e Esc** (M, A)
- §3.4, §3.5 e §3.2 (escada do Esc; "olhar o topo" minimiza em vez de cancelar; a busca ganha "Cancelar" e destino
  "fundo").
- Aceite:
  - +1/+1 em 6 criaturas em até 3 ações;
  - qualquer tipo de marcador pelo "Outro marcador…", com sugestões tiradas do oracle do deck (teste com decklist
    fixture);
  - remover um +2/+2 pelo menu e por "Em vigor".

**2.3 Vocabulário, ajuda e tutorial** (M, A)
- Ajuda e tutorial por modo, com Shift+arrastar ou W, mana de terreno básico e o mapa da §3.3 (`HelpPanel.tsx`,
  `game/onboarding.ts`, `i18n/pt.ts`).
- O deck picker do Goldfish sem "N automatizadas".
- "Principal 1/2", "Zona de comando" em todo lugar, strings não traduzidas e versão consistente.
- Aceite: nenhuma string do automatizado na mesa manual (lista conferida nas telas); exercícios do tutorial batem com
  os gestos.

**2.4 Arte indisponível** (P, A)
- No `onError` da imagem: moldura de texto (nome, custo, tipo e P/T) e uma nova tentativa, na mesa e no inspetor.
- Aceite: com a CDN bloqueada, nenhum ícone de imagem quebrada.

**2.5 Entrada online enxuta** (P, M)
- "Jogar online" → "Criar sala" num passo; modo escolhido e visível na sala; convite uma vez; molduras cabem em
  1280×600.
- Aceite: da entrada à sala em 2 cliques.

**2.6 Mecânicas gerais de Commander** (G, M). Detalhes na §4.11. Se algum deck levado para a partida real usar uma
dessas mecânicas, o item correspondente sobe para a etapa 1.
- Escopo:
  - Engine e projeção:
    - `moveCard` com `faceDown` para o campo: hoje é recusado em `engine.ts:362`;
    - "virar para cima" (`manual.turnFaceUp`);
    - `view.ts` mostra a carta virada só a quem controla, e aos outros um 2/2 sem nome;
    - ao sair do campo, a carta é revelada.
  - `moveCard` com `faceIndex` para entrar com a outra face.
  - Exílio virado visível a quem exilou: guardar `exiledBy` no objeto.
  - Sessões de grimório sobre o grimório de outro jogador (`library.ts`, `player ≠ seat`). Depende da 0.4.
  - `manual.stackNote { text, sourceObjectId? }`: item de pilha que não é carta.
  - UI: revelar a um jogador (`CardMenu.tsx:339`); dados dN (`ManualPanel.tsx:90-94`); marcador de jogador genérico.
- Contratos:
  - CONTRACTS §`project`: virada para baixo no campo; exílio virado visto por quem exilou.
  - CONTRACTS §Modos: lista de ações da mesa manual e pilha com item de texto.
  - A "semântica de cópia" da lista negativa não muda: a nota é opaca.
- Riscos: vazamento pela projeção (coberto pelo teste de isolamento da 0.1); objeto virado para baixo que muda de
  controlador.
- Aceite:
  - testes de engine com cartas fixture inventadas, um por mecânica:
    - virada para baixo no campo: a projeção não mostra nome nem `cardId` ao oponente;
    - entrar com a outra face;
    - exilador vê o exílio virado;
    - busca no grimório alheio: o dono não vê as cartas;
    - nota na pilha;
  - roteiro do navegador com o deck de mecânicas da §7.2.

### Etapa 3 — Acabamento, guiado pela partida real (caixa de tempo de 1 semana)

- Tempo ausente com o aviso "voltou".
- "Voltar ao lobby" do Goldfish confirma.
- Sons e intensidade de efeito para ações alheias.
- Detalhes de pilha e setas.
- O que a sessão apontar, triado em GitHub Issues pelo "Enviar feedback".

Cada item tem critério próprio, escrito ao entrar na etapa.
