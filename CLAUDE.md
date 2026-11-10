# mtg-runner — instruções para o agente

Mesa de Magic: The Gathering para Commander, quatro amigos, cada um no **browser**. Publicado no Cloudflare Pages; a partida online vive num Durable Object. A pasta `apps/desktop` é o cliente Vite — o nome é legado, não há app nativo.

IA não é pilar. `packages/ai` testa a engine e preenche assento vazio.

Antes de mexer na engine: `docs/CONTRACTS.md` e `docs/ARCHITECTURE.md`. O que falta: `docs/ROADMAP.md`. `docs/archive/` é histórico — se um comentário citar um ADR e o motivo importar, abra só `docs/archive/adr/ADR-NNN.md`.

## Comandos

```bash
pnpm install
pnpm test            # vitest — packages/*/test e apps/*/test
pnpm typecheck       # tsc --noEmit na raiz, em apps/desktop e em apps/edge
pnpm sim [seed] [n]  # bots jogando entre si, headless
pnpm table:drive serve   # mesa de 4 assentos headless para validar a mesa manual (uso no cabeçalho de scripts/table-drive.ts)

cd apps/desktop
pnpm dev             # Vite no browser
```

```bash
pnpm cards:import    # Scryfall → data/cards.sqlite (gitignorado)
pnpm cards:tokens    # arte das fichas curadas
pnpm cards:script    # instala scripts; recusa oracle divergente ou script ilegal
pnpm cards:deck      # bundles dos decks/*.txt
pnpm cards:token-catalog   # catálogo da busca de fichas (apps/desktop/src/tokens/catalog.json)
pnpm cards:sync-d1 --remote   # depois de um import novo, senão /claim de decklist falha
```

Antes de dar uma tarefa por concluída: `pnpm typecheck && pnpm test` verdes. Regra nova entra com teste em `packages/engine/test/`.

## Git flow

`develop` é staging. `main` só recebe snapshot de release.

1. Feature branch a partir de `develop`.
2. `pnpm typecheck && pnpm test` verdes antes do PR.
3. PR para `develop`. No merge, Pages publica o client e o CI faz deploy do edge só se mudou, desde o último run verde, `apps/edge`, `packages/{engine,ai,host,cards}`, `apps/desktop/src/decks` ou `pnpm-lock.yaml`.
4. Aguarde o job `check` do CI e o check do Cloudflare Pages passarem no commit mais recente; depois, faça o merge para `develop` manualmente. O repositório ainda não tem merge automático configurado. Não trate CI verde como confirmação de merge; confira o estado do PR. Pré-requisitos para automatizar: `README.md`, seção Git flow.
5. Release é um snapshot de `develop` em `main`.

Commit `feat:` / `fix:` é texto pro jogador: frase curta em português, sentence case, sem emoji, sem nome de arquivo nem número de ADR. Vira nota em `#novidades` e no changelog. Outros tipos não aparecem lá.

## Layout

```
packages/engine   regras puras em TS (sem DOM, sem I/O). Roda em Web Worker.
packages/ai       RandomController (fuzzer), LinearBot (assento vazio), HordeController (stub V2)
packages/host     Host autoritativo, projeção por assento, drive, auto-pass
packages/cards    SQLite e scripts — Node only; o browser não importa este banco
apps/desktop      cliente Vite + React. src/game = Worker + fila; src/ui = a mesa
apps/edge         Worker + Durable Object Room
scripts/sim.ts    simulação bot × bot
docs/             CONTRACTS, ARCHITECTURE, ROADMAP. card-audit/ pausada (retomar só a pedido, por RETOMADA.md). archive/ não é instrução
```

## Convenções

- Código e comentários em inglês. Docs, commits e conversa com o Daniel em português.
- TS estrito, ESM, estado em JSON plano (sem classes).
- Cartas de teste são inventadas (`fixtures.ts`). Não copie texto de carta real para fixture.
- Eventos no passado (`cardMoved`). Ações são intenções (`decide`, `manual.moveCard`).
- Mudança de contrato atualiza `docs/CONTRACTS.md`. Não reescreva os arquivos em `docs/archive/`.
