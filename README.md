# Mesão

Mesa virtual de **Magic: The Gathering** para jogar Commander com até quatro pessoas pelo navegador. Cada jogador vê a própria mão e o campo compartilhado. É possível praticar com três bots, testar um deck sozinho (*Goldfish*) ou convidar amigos para uma partida online.

A mesa oferece dois modos de jogo. No manual, os jogadores movem cartas e resolvem os efeitos como fariam com um baralho físico. No automatizado, a engine conduz fases, combate e habilidades implementadas. Cartas com efeitos ainda sem script podem ser resolvidas à mão.

O cliente usa React e TypeScript. A mesma engine que roda no navegador durante o treino também conduz as partidas online, em um Durable Object da Cloudflare por sala.

![Início de uma partida solo. Os quatro assentos rolam um d20 para decidir quem começa.](docs/images/inicio-da-partida.jpg)

## Executar localmente

Use a versão atualizada da linha Node.js 22 (indicada em [.nvmrc](.nvmrc)) e pnpm 9.15.0. Se precisar instalar o pnpm, rode `npm install --global pnpm@9.15.0`. Na raiz do clone, execute

```sh
pnpm install --frozen-lockfile
pnpm dev
```

Abra [localhost:1420](http://localhost:1420). Para experimentar, escolha **Pular** no tutorial, feche as novidades se aparecerem e selecione **Jogar sozinho → um deck → Jogar**. O solo usa os sete decks incluídos e funciona sem conta ou banco local. As imagens vêm do Scryfall. Para testar dois jogadores no mesmo computador, siga o [guia de multiplayer local](docs/OPERACAO.md#multiplayer-local). O ambiente hospedado é restrito ao beta.

Para acompanhar as decisões dos bots pelo terminal, rode uma partida com seed fixa.

```sh
pnpm sim 1 1
```

O primeiro argumento é a seed, o segundo é o número de partidas entre dois bots com baralhos de teste. Na versão atual, a primeira linha de resultado é `seed 1: 7 turns, 161 decisions, 368 events, winner seat 0`. Em seguida aparece o histórico daquela partida. Repetir a seed na mesma versão reproduz o resultado.

## Decisões de engenharia

Quando um jogador compra duas cartas, o oponente vê duas cartas chegarem à mão. Ele precisa de um identificador para animar cada verso, mas o nome de cada carta continua privado. O teste `a draw keeps its ids for the drawer and loses them for the opponent` compara o que os dois recebem para a mesma jogada. [Teste de projeção](packages/engine/test/project-event.test.ts) · [Fila de animações](apps/desktop/src/game/animationQueue.ts)

| Problema | Decisão e consequência | Onde verificar |
| --- | --- | --- |
| Manter o solo e o multiplayer com as mesmas regras | Um único `Host` recebe ações, aplica as regras e envia a visão de cada assento. No solo ele roda em um Web Worker. Online, um Durable Object por sala mantém o estado oficial e os clientes aguardam sua resposta. | [Host](packages/host/src/host.ts) · [Worker local](apps/desktop/src/game/engine.worker.ts) · [Sala online](apps/edge/src/room.ts) |
| Mostrar uma compra de carta sem revelar a mão ao oponente | A projeção filtra estado **e eventos** por jogador antes da transmissão. A interface consegue animar a compra mesmo quando só o dono pode ver qual carta entrou. | [Projeção](packages/engine/src/view.ts) · [Testes de visibilidade dos eventos](packages/engine/test/project-event.test.ts) |
| Retomar uma partida depois de queda de conexão ou reinício | A sala persiste snapshots após mudanças e reenvia a visão do assento na reconexão. Isso permite retomar do último estado salvo com o custo de escrever a cada mudança. Um replay integral exigiria um histórico adicional. | [Decisão de persistência](docs/archive/adr/ADR-050.md) · [Testes de snapshot](packages/host/test/host.snapshot.test.ts) |
| Abrir uma partida sem baixar todo o catálogo de Magic | O pipeline Node/SQLite gera bundles JSON dos decks. O navegador carrega o catálogo incluído e o Worker consulta D1 para resolver listas coladas. Atualizar cartas envolve regenerar os dados derivados. | [Geração de decks](scripts/build-deck.ts) · [Resolução no edge](apps/edge/src/decklist.ts) |

## Verificar uma mudança

| Comando na raiz | O que verifica |
| --- | --- |
| `pnpm typecheck` | Tipos do domínio, scripts, cliente React e Worker da Cloudflare. |
| `pnpm test` | Suíte Vitest de regras, projeções, bots, persistência, rede e interface. |
| `pnpm build` | Build de produção do cliente Vite em `apps/desktop/dist`. |
| `pnpm edge:check` | Empacotamento do Worker com Wrangler em modo local de verificação. |

O mesmo conjunto roda nos pull requests. Para explorar um caso isolado, `pnpm exec vitest run packages/engine/test/project-event.test.ts` mostra como um mesmo evento aparece para jogadores diferentes. [Workflow de CI](.github/workflows/ci.yml)

## Documentação

- [Arquitetura](docs/ARCHITECTURE.md) — comunicação entre cliente React, engine TypeScript e serviços Cloudflare.
- [Contratos do domínio](docs/CONTRACTS.md) — invariantes de identidade, informação oculta, decisões e undo.
- [Operação e dados](docs/OPERACAO.md) — multiplayer local, catálogo, configuração do beta e deploy.
- [Decisões registradas](docs/archive/DECISIONS.md) e [roadmap](docs/ROADMAP.md) — contexto das escolhas e trabalho em aberto.

Mesão é um projeto de fãs independente, sem vínculo ou endosso da Wizards of the Coast. Parte do material de jogo pertence à Wizards of the Coast LLC. © Wizards of the Coast LLC. [Dados de cartas no Scryfall](https://scryfall.com/) · [Política de conteúdo de fãs](https://company.wizards.com/en/legal/fancontentpolicy)
