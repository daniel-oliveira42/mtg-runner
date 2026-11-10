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
- Reconexão: backoff no cliente, 8 tentativas de 0,5 s a 15 s (cerca de 1 min), depois um aviso com "Reconectar"; o assento que volta desloca o socket velho. O DO grava o snapshot do host (`GameState` e controles) a cada ação que muda a mesa, então deploy e hibernação não acabam a partida. Não há recuperação além desse snapshot. Uma escrita que falha fecha todos os sockets com `1011 save failed` e recarrega a sala do storage: a mesa volta, à vista de todos, à última jogada salva. Uma sala que não carrega (snapshot que a migração não restaura, valor corrompido) fica guardada como está e responde `room unavailable` (503 no HTTP, `1011` no socket) até um deploy corrigir; o alarme não a apaga, e o próximo isolate tenta de novo, então um erro passageiro se resolve sozinho. Log de ações e replay estão no `docs/ROADMAP.md`.
- Volta à partida: o token do assento fica no `localStorage`, então reabrir o convite no mesmo navegador volta à mesa sem clique; de outro aparelho, o convite mostra "Partida em andamento" e "Voltar ao assento", que gira o token, derruba o socket velho e avisa a mesa.
- Presença: o fechamento de socket religa os sinks antes de transmitir, inclusive com o DO recém-acordado da hibernação; `presence.since` dá o tempo ausente. Assento que nunca conecta vira ausente 20 s depois do início (um alarme acorda o DO), e a mesa pode eliminá-lo no pré-jogo.
- Ciclo de vida: o edge calcula o menor prazo entre ausência (lobby 5 min, partida 60 min), inatividade (lobby 30 min, partida 6 h) e fim de jogo (30 min). A ausência do lobby começa após a última reserva de assento (45 s sem conectar; 60 s após desconectar, tempo de um celular lento recarregar, durante o qual ninguém mais toma o assento). Gravar estado ou reconectar não é atividade; apenas decisões efetivas renovam o prazo de inatividade. O início da ausência e o término persistem com os metadados. Um único alarme atende presença, reservas e expiração; HTTP e mensagens também conferem o vencimento antes de aceitar trabalho. A expiração apaga a sala e fecha os sockets; o lobby cancela consultas e reconexões. Salas legadas recebem a política ao próximo despertar, preservando atividade e término conhecido; os logs registram o motivo do encerramento. Socket que chega a uma sala que já não existe é aceito e fechado com o mesmo `1001 room expired`: o browser não vê o status de um upgrade recusado, e a mesa só desistiria depois das tentativas de reconexão, dizendo que a conexão caiu.
- Rewind é um anel podado por turno e por eliminação. Vai para o storage como patches inversos numa chave própria (`ring`), até 1 MiB; o que passa disso só desfaz enquanto o isolate vive. Desfazer ação de outro humano pede o aval dele (`rewindRequest`). Log de ações persistido e replay não existem.
- Storage de uma sala: `meta` (tokens, prazos, decks escolhidos e os colados inteiros, até 120 cartas cada), `host` (~600 KB com quatro decks do catálogo, dos quais ~430 KB são `defs`) e `ring`, cada valor sob o teto de 2 MiB do SQLite do DO, mais um alarme. Cada ação aceita regrava os três. O `Limiter` guarda um valor `buckets` por rota, podado a cada uso. O D1 só tem nomes e definições de carta.
- Homenagem: `BetaHonors` mantém um registro durável de participantes separado das salas. `shared/betaHonors.ts` define os marcos e os apelidos públicos; os vínculos com as contas ficam só no edge. JWT verificado identifica a pessoa; a transação conta no máximo uma presença por dia em `America/Bahia`. O cliente acompanha apenas a própria presença enquanto visível. Encerrar `BETA_TESTING_OPEN` congela progresso e inscrições, preservando a homenagem.
- Publicação: o Pages publica o cliente a cada push em `develop`, fora do CI. O CI publica o edge quando mudou, desde o último run verde em `develop`, `apps/edge`, um pacote que ele empacota (`packages/{engine,ai,host,cards}`), `shared`, `apps/desktop/src/decks` ou `pnpm-lock.yaml`, e só depois de `pnpm typecheck` e `pnpm test`. Publicar o edge reinicia todo DO: os sockets caem, o cliente reconecta pelo backoff e a sala volta do snapshot; ação em voo cujo snapshot não foi gravado se perde. Uma aba aberta antes de um deploy do Pages pede arquivos da build antiga, que o Pages já não serve: quando o worker da mesa ou um chunk não carrega, a página recarrega uma vez (no máximo uma por minuto) e o token devolve o assento.
- Orçamento: Workers Free. Os tetos diários (100 mil requisições de Worker e Pages Functions; no DO, 100 mil requisições, 100 mil linhas escritas e 13 mil GB-s; no D1, 5 milhões de linhas lidas e 100 mil escritas) zeram às 00:00 UTC, e o que estoura falha até lá. Uma partida de 4 h com ~3 mil ações gasta perto de 10% das linhas escritas do DO (três por ação) e de 15% da duração, se o DO não hibernar nunca.
- `yieldOthers` (padrão) auto-passa janelas no turno de outro assento, inclusive com pilha. Não olha a mão.

## Mesa

`apps/desktop/src/ui`. Quatro assentos: oponentes em linha no topo, você embaixo. Campo por tipo (terreno na linha do jogador; o resto na faixa do meio). Declaração de ataque e bloqueio é seta no campo, confirmada antes do `Choice`. A UI renderiza opções enumeradas; não calcula legalidade.

Cada vista chega como objetos novos; a `AnimationQueue` compartilha com a vista anterior tudo o que não mudou (`shareView.ts`), e a carta (`CardBox`) é memoizada sobre isso, com handlers estáveis. Um gesto repinta a carta que mudou, não a mesa. Como o Motion só mede o que renderiza, um nó dentro do `LayoutGroup` da mesa (`LayoutPulse`) renderiza quando muda a vista, a vista de assento, a barra lateral ou um ajuste, e marca todas as cartas para medir: as vizinhas de uma carta que entrou ou saiu ainda deslizam. No hover, nada é medido.

`NarrativeStore` monta o relato só com o que aquela projeção já viu. Recarregar a página perde o arquivo local.

## Dados de cartas

| onde | o quê |
|---|---|
| `data/cards.sqlite` | pipeline Node (`pnpm cards:*`). FTS5. Gitignorado. Não entra no bundle do browser. |
| `apps/desktop/src/decks/*.json` | bundles do catálogo: lista, definições, URL de arte |
| D1 `CARDS_DB` | nomes para decklist colada no `Room`. `pnpm cards:sync-d1 --remote` depois de cada import |
| Scryfall CDN | JPEG com `max-age` de um ano em URL estável; o cliente pré-carrega por deck (`artWarmup.ts`). `(SET) número` na lista escolhe a impressão; queda do Scryfall cai na arte padrão |

Sem bundle suficiente, a mesa solo cai nos fixtures do engine.
