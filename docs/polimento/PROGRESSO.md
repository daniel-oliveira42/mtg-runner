# Progresso do polimento da mesa manual

Uma linha por divisão; cada divisão é uma sessão (prompt em [SESSOES.md](SESSOES.md)). Atualize ao terminar a
sessão: status, branch, PR, e nas notas os desvios do plano e as armadilhas que a próxima sessão precisa saber.

Status: `pendente` · `em curso` · `em PR` · `feito` · `adiado`. Esforço do modelo sugerido: alto, médio ou baixo.

## Infra

| Div. | O quê | Depende de | Esforço | Status | Branch / PR | Notas |
|---|---|---|---|---|---|---|
| S0 | Plano em `docs/polimento/`, `PROGRESSO.md`, `SESSOES.md`, `pnpm table:drive` | — | — | feito | `docs/plano-polimento` / #81 | `table:drive` verificado: `setup` e `crowd` com 4 assentos em 1280×600 (2026-10-14). Divisões que dependem de S0 só começam depois do merge, para a branch nascer do develop já com o plano e o `table:drive`. |

## Etapa 0 — Bloqueadores ([etapa-0.md](etapa-0.md))

| Div. | O quê | Depende de | Esforço | Status | Branch / PR | Notas |
|---|---|---|---|---|---|---|
| 0.1a | Eventos projetados por assento; seed fora do cliente | S0 | alto | feito | `fix/eventos-por-assento` / #82 | **Desvios:** (1) a assinatura é `projectEvent(event, viewer, before, after)`, não `(event, state, viewer)`: a origem precisa do estado de antes do passo; o host passa `null` no começo de partida. (2) a seed saiu do próprio `gameStarted` na engine, não só da projeção; o relatório de bug do solo usa a seed que o `useTable` já conhece, e no online fica sem seed. (3) a criação de sala online perdeu o campo de seed (`NetworkJoin`), porque seed escolhida pelo cliente é conhecer os embaralhamentos; o edge ignora `seed` no corpo do `POST /rooms`. (4) o host roda o início de partida (create e restart) com `before = null`; isso também tirou uma entrada falsa do anel de desfazer depois do restart, que voltaria para a partida anterior. (5) com `cardId` nulo, o verso na mão alheia virou `obj-X` e a carta alheia perdia o voo da mão para o campo; o `useTable` agora guarda um alias `cardId → obj-X` quando a carta sai de um verso, e `cardLayoutId`/`hiddenLayoutId` substituem o `cardIdOf`. **Validado:** `table:drive` online (payloads da sala e do `POST /rooms` sem seed; compra anima para quem compra e para o oponente; carta alheia voa da mão ao campo) e Goldfish (compra anima). **Armadilhas:** `seesObject` em `view.ts` espelha o `project` zona por zona, e mudar um exige mudar o outro (2.6a com o campo virado para baixo; a 0.1b pode exportá-lo para a regra "só age sobre o que vê"). `spellCast`, `abilityActivated` e `triggerPushed` ainda levam `cardId` sem projeção: hoje a origem é pública, mas habilidade ativada da mão e gatilho de carta oculta merecem olhar na 0.1b. No teste do cliente, a pilha conta como destino público, porque o `cardMoved` para a pilha vem antes do `spellCast`. O `POST /rooms` ainda devolve os tokens de assento (0.1b). O log do edge (`room.init`) ainda registra a seed, mas só no servidor. |
| 0.1b | "Você só age sobre o que vê"; `POST /rooms` sem tokens; `/art` filtrado | 0.1a | alto | feito | `fix/acoes-sobre-o-visivel` / #83 | **Desvios:** (1) a regra usa o `seesObject` de `view.ts` (agora exportado), o mesmo critério do `project`; por isso vale também para a biblioteca do próprio dono fora de uma sessão de grimório (o plano só citava mão e exílio virado como exceções; id de biblioteca é sequencial e daria para "tutorar" adivinhando). (2) Os setups de teste moviam carta direto da biblioteca: entrou `fixtures.showTo(state, assento, ...ids)`, um reveal de preparo que some quando a carta se move, e ~45 pontos de setup em engine, cards, ai e desktop passaram a usá-lo. (3) O humano não mexe mais na mão oculta do bot (`spells.test.ts` mudou de "passa" para "recusa"). (4) `/art` sem o caminho do `lobbyToken` (é de todos; nenhum cliente o usava): exige token de assento, devolve o próprio deck colado inteiro e, dos outros, só o que a projeção mostra; o cliente (`useRemoteArt(source, view)`) pede de novo quando entra em vista carta sem arte ainda não pedida. (5) Teste novo do Worker inteiro com o DO e o limiter em memória (`apps/edge/test/rooms.test.ts`). (6) `spellCast`/`abilityActivated`/`triggerPushed` com `cardId` (nota da 0.1a) não foram mexidos: a fonte de habilidade ativada ou de gatilho é anunciada na mesa [HIP]; olhar de novo se aparecer um caso real. **Validado:** `table:drive` online (sala criada pela interface sem tokens na resposta, claim dos quatro, busca para o campo nos quatro, carta da própria mão arrastada ao campo e vista pelo oponente, `/art` 200 com token de assento, console limpo). Filtro de arte de deck colado só em teste (precisa do D1 local). **Armadilhas:** `seesObject` agora decide a projeção **e** a ação: a 0.4 (sessão por assento, que olha `state.pending` hoje) e a 2.6a (virada no campo) mudam os dois juntos. Setup de teste que tira carta da biblioteca ou da mão alheia precisa de `fixtures.showTo`. O `table:drive setup` não trata empate no d20 (rolar de novo com `.firstplayer__roll` via `eval`). |
| 0.2 | Volta à partida e presença | S0 | alto | em PR | `fix/voltar-a-partida` / #84 | **Desvios:** (1) o assento segue no `sessionStorage` da aba (vence no F5) e vai também ao `localStorage`; uma aba nova usa o do navegador só com a partida já começada, para um navegador ainda ocupar vários assentos no lobby. (2) "Voltar ao assento" toma qualquer assento humano, ausente ou não (um socket meio aberto não pode trancar o dono fora); a confirmação muda quando o assento está conectado. (3) O F5 na sala de espera agora retoma por `POST /claim` com o token salvo, não por GET + `applyLobby`: na partida volta direto, e um token girado (lobby ou tomada) cai na tela "Partida em andamento" em vez de repetir o socket com 403. (4) Religar sinks depois da hibernação não reenvia a vista (`ConnectOpts.rebind`); só a presença sai. (5) Assento que nunca conectou vira ausente 20 s depois do início em qualquer fase, não só no pré-jogo; `since` é o início da partida. (6) Um banner por assento ausente ("X está ausente há 00:45"), com `formatElapsed`; o banner de ausência fica acima das telas "Quem começa?" e de mulligan, senão o "Eliminar" não era clicável justamente no pré-jogo (achado na validação). (7) `table:drive`: comando `tab` (fecha a aba, mantém o navegador) e o servidor não cai mais quando um comando falha. **Sobra:** "eliminado pela mesa (ausente)" na tela de fim (§4.6) não entrou; o item da etapa não o lista. **Validado:** `table:drive` com 3 assentos: aba reaberta no mesmo navegador volta à mesa sem clique; contexto fechado aparece "ausente há" nos outros em ~2 s; outro aparelho vê "Partida em andamento", volta com um clique e os outros veem "voltou (outro aparelho)"; F5 sem flash; tomar assento conectado manda a aba antiga para "outra aba ou dispositivo assumiu este assento"; pré-jogo com um assento fechado no lobby mostra "ausente" aos ~22 s, e "Eliminar" leva ao turno 1. Hibernação simulada em teste do Worker (`rooms.test.ts`, socket fechando num DO recém-acordado). **Armadilhas:** `Host.presence()` grava o `awaySince` na primeira vez que vê o assento ausente, então transmita a presença no próprio evento. Religar com `rebind` não manda nada além da presença: o que a 0.3a/0.3b precisar entregar no connect (pedido de desfazer pendente) tem de ir explícito para socket que já existia. `persistHost` grava o snapshot inteiro a cada fechamento de socket; se a 0.3b puser o anel no snapshot, considere outra chave. `seatReclaimed` sai da sala, não do Host. O "Reconectar" da aba que perdeu o assento tenta o token velho e fica em "desconectado" (dá para virar "abrir convite" na 2.5). "Voltar ao assento de X" usa `players[s].name`; a 1.3 troca pelo apelido. O `GET` do convite em partida religa os sinks (`ensureLive`). |
| 0.3a | Desfazer com aval: protocolo e host | S0 | alto | pendente | | |
| 0.3b | Anel de desfazer persistido no DO | 0.3a | alto | pendente | | |
| 0.3c | UI do desfazer (botão, pedido, banner) | 0.3a | médio | pendente | | |
| 0.4 | Grimório por assento | S0 | alto | pendente | | |
| 0.5a | Correções de base na UI | S0 | médio | pendente | | |
| 0.5b | Correções de base na engine e no host | S0 | médio | pendente | | |

## Etapa 1 — Pronta para a noite ([etapa-1.md](etapa-1.md))

| Div. | O quê | Depende de | Esforço | Status | Branch / PR | Notas |
|---|---|---|---|---|---|---|
| 1.1a | Faixas dos oponentes | S0 | alto | pendente | | pode correr em paralelo à etapa 0 |
| 1.1b | Seu campo, mão sempre visível, docas fora da mão, painel lateral estreito | 1.1a | alto | pendente | | |
| 1.1c | Foco 1–4/0 e regra de excesso "+N" | 1.1b | médio | pendente | | |
| 1.2 | Personalização (tamanho, terrenos, altura da mão) | 1.1b | médio | pendente | | |
| 1.3 | Apelido e sala sincronizada | 0.2 | médio | pendente | | |
| 1.4a | Pipeline de fichas para qualquer deck (`all_parts`, D1, resolvedor) | S0 | alto | pendente | | |
| 1.4b | Janela de fichas (deck, recentes, livre) | 1.4a, 0.5b | médio | pendente | | |
| 1.4c | Pilhas ×N de fichas iguais no campo | 1.1b | médio | pendente | | fecha o aceite de pilhas do 1.1 |
| 1.5 | Teclado sobre a carta | 1.1c, 1.2 | médio | pendente | | |
| 1.6 | Começar turno | S0 | baixo | pendente | | |
| 1.7 | Dano de comandante num gesto | S0 | baixo | pendente | | |
| 1.8 | Aviso de perigo | S0 | baixo | pendente | | |
| 1.9 | Comandante: aviso de volta e taxa | S0 | médio | pendente | | |
| 1.10 | Próxima partida pela sala | 1.3 | médio | pendente | | |
| V1 | Partida real com os quatro ([validacao.md](validacao.md) §7.3) | etapas 0 e 1 | — | pendente | | resultado reordena a etapa 2 |

## Etapa 2 — Fluidez e clareza ([etapa-2-3.md](etapa-2-3.md))

| Div. | O quê | Depende de | Esforço | Status | Branch / PR | Notas |
|---|---|---|---|---|---|---|
| 2.1 | Acompanhar os outros (contorno, relato agrupado, resumo) | 1.1c | médio | pendente | | |
| 2.2 | Menus, marcadores, P/T, lote e Esc | 1.5 | médio | pendente | | |
| 2.3 | Vocabulário, ajuda e tutorial | 1.5 | baixo | pendente | | |
| 2.4 | Arte indisponível | S0 | baixo | pendente | | |
| 2.5 | Entrada online enxuta | 1.3 | baixo | pendente | | |
| 2.6a | Virada para baixo no campo | 0.1b | alto | pendente | | sobe para a etapa 1 se um deck da V1 precisar |
| 2.6b | Outra face ao entrar; revelar a um jogador; exilador vê | 0.1b | médio | pendente | | idem |
| 2.6c | Grimório alheio | 0.4 | alto | pendente | | idem |
| 2.6d | Pilha com texto | S0 | médio | pendente | | |
| 2.6e | Dados dN e marcador de jogador genérico | 0.5b | baixo | pendente | | |

## Etapa 3 — Acabamento

| Div. | O quê | Depende de | Esforço | Status | Branch / PR | Notas |
|---|---|---|---|---|---|---|
| 3.x | Itens triados da V1 (issues), caixa de tempo de 1 semana | V1 | — | pendente | | uma linha por item, criada na triagem |
