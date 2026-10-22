# Arquitetura

Como as peças se encaixam hoje. O que não pode quebrar está em `docs/CONTRACTS.md`.

## Dois modos, a mesma mesa

**Solo.** O browser fala com a engine num Web Worker (`apps/desktop/src/game/engine.worker.ts`, `protocol.ts`). Três assentos são `LinearBot`. Não há host de rede.

**Online.** O Durable Object `Room` (`apps/edge`) é a autoridade. Cada cliente manda `Action` e recebe `ViewStep[]` da própria projeção. `packages/host` é essa fronteira, transporte-agnóstico: o Worker local e o DO usam o mesmo `Host`.

```
  browser (Vite / Pages)                    Durable Object Room
┌─────────────────────────┐               ┌──────────────────────────┐
│ React                    │   Action      │ Host + engine (Immer)    │
│ AnimationQueue           │ ───────────▶  │ project(state, seat)     │
│ só PlayerView do assento │ ◀───────────  │ snapshot de GameState    │
└─────────────────────────┘  ViewStep[]    └──────────────────────────┘
```

A UI nunca segura um `GameState`. Consome `{event, view}` pela `AnimationQueue` e só mostra `pending` com a fila vazia. Antes da fila, `pacing.ts` decide quanto cada passo do lote segura a mesa: o que os outros fizeram ganha tempo cheio, a contabilidade passa rápida. Nenhum lote é pulado, salvo `loopBreak` ou um lote acima de 40 s, que perde os turnos mais antigos inteiros.

Bots recebem `project(state, seat)` — a mesma informação de um humano naquele assento.

## Rede

- Autoridade é do host. O cliente não simula regra para adiantar.
- `pending` completo só vai para o assento decisor. Eventos saem projetados por assento (`projectEvent`), e a seed da sala nunca sai do DO, nem para o log.
- A engine recusa gesto manual sobre carta que o autor não vê. Token de assento só sai do `/claim`; a arte de deck colado sai por assento, só do que ele vê.
- Sala nasce em `lobby`. `start` preenche vazios com `LinearBot`. Presença é WebSocket, sem poll HTTP.
- Access protege o Pages (login Google + whitelist de e-mails; não há conta no app). HTTP do browser vai por `/api/edge` + `EDGE_PROXY_SECRET`; o proxy repassa o `Cf-Access-Jwt-Assertion` e nunca o cookie. Com `ACCESS_TEAM_DOMAIN` + `ACCESS_AUD`, o Worker exige segredo e JWT válidos e usa o e-mail do JWT como identidade (limite de `POST /rooms`), nunca como autoridade da partida. WebSocket autentica com token de assento. O hostname do Worker não leva Access (cookie cross-site quebra o SPA).
- Reconexão: backoff no cliente; o assento que volta desloca o socket velho. O DO grava `GameState` a cada ação, então deploy e hibernação não acabam a partida.
- Volta à partida: o token do assento fica no `localStorage`, então reabrir o convite no mesmo navegador volta à mesa sem clique; de outro aparelho, o convite mostra "Partida em andamento" e "Voltar ao assento", que gira o token, derruba o socket velho e avisa a mesa.
- Presença: o fechamento de socket religa os sinks antes de transmitir, inclusive com o DO recém-acordado da hibernação; `presence.since` dá o tempo ausente. Assento que nunca conecta vira ausente 20 s depois do início (um alarme acorda o DO), e a mesa pode eliminá-lo no pré-jogo.
- Ciclo de vida: o edge calcula o menor prazo entre ausência (lobby 5 min, partida 15 min), inatividade (lobby 30 min, partida 6 h) e fim de jogo (30 min). A ausência do lobby começa após a última reserva de assento (45 s sem conectar; 25 s após desconectar). Gravar estado ou reconectar não é atividade; apenas decisões efetivas renovam o prazo de inatividade. O início da ausência e o término persistem com os metadados. Um único alarme atende presença, reservas e expiração; HTTP e mensagens também conferem o vencimento antes de aceitar trabalho. A expiração apaga a sala e fecha os sockets; o lobby cancela consultas e reconexões. Salas legadas recebem a política ao próximo despertar, preservando atividade e término conhecido; os logs registram o motivo do encerramento. Custos, limites e recuperação serão tratados na revisão geral de infraestrutura.
- Rewind é um anel em memória, podado por turno e por eliminação, fora do snapshot. Desfazer ação de outro humano pede o aval dele (`rewindRequest`). Log de ações persistido e replay não existem.
- `yieldOthers` (padrão) auto-passa janelas no turno de outro assento, inclusive com pilha. Não olha a mão.

## Mesa

`apps/desktop/src/ui`. Quatro assentos: oponentes em linha no topo, você embaixo. Campo por tipo (terreno na linha do jogador; o resto na faixa do meio). Declaração de ataque e bloqueio é seta no campo, confirmada antes do `Choice`. A UI renderiza opções enumeradas; não calcula legalidade.

`NarrativeStore` monta o relato só com o que aquela projeção já viu. Recarregar a página perde o arquivo local.

## Dados de cartas

| onde | o quê |
|---|---|
| `data/cards.sqlite` | pipeline Node (`pnpm cards:*`). FTS5. Gitignorado. Não entra no bundle do browser. |
| `apps/desktop/src/decks/*.json` | bundles do catálogo: lista, definições, URL de arte |
| D1 `CARDS_DB` | nomes para decklist colada no `Room`. `pnpm cards:sync-d1 --remote` depois de cada import |
| Scryfall CDN | JPEG com `max-age` de um ano em URL estável; o cliente pré-carrega por deck (`artWarmup.ts`). `(SET) número` na lista escolhe a impressão; queda do Scryfall cai na arte padrão |

Sem bundle suficiente, a mesa solo cai nos fixtures do engine.
