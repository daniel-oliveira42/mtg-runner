# Arquitetura

## Visão macro

O alvo (ADR-021) é uma mesa de quatro amigos, cada um na sua máquina: um deles hospeda a engine, os
outros entram como clientes.

```
   Cliente (amigo)                 HOST (um dos amigos)
┌────────────────────┐      ┌──────────────────────────────────────────┐
│ UI thread: React…  │      │  UI thread: React 19 + Motion + PixiJS   │
│   ▲ ViewStep[]     │      │      ▲ ViewStep[] + pending   │ Action   │
│   │ do SEU assento │      │      │                        ▼          │
│   │        Action  │◀────▶│  engine (TS puro, Immer) — a autoridade  │
└────────────────────┘ rede │      │ SQL (tauri-plugin-sql)            │
                            │      ▼                                   │
                            │  data/cards.sqlite (FTS5) + images/*.jpg │
                            └──────────────────────────────────────────┘
```

Hoje existe só a coluna do host, e o "transporte" é o `postMessage` do Web Worker
(`apps/desktop/src/game/protocol.ts`). Isso é intencional: a fronteira do Worker tem a mesma forma
da fronteira de rede — mensagens serializáveis, uma projeção por assento —, então a rede troca o
transporte, não a arquitetura.

- A UI **nunca** segura um `GameState`. Recebe `ViewStep[]` (`{event, view}`) e um `pending`, e os consome pela `AnimationQueue`.
- A engine roda no Worker para a UI nunca travar, e para que a fronteira "mensagens serializáveis" fique estabelecida desde o dia 1 (se um dia houver MCTS em Rust/WASM, a porta está aberta).
- Bots rodam no Worker também: recebem `project(state, seat)` — a mesma informação que um humano naquele assento teria. Eles são ferramenta de teste e preenchimento de assento, não o caso de uso (ADR-021).

## Relato no cliente

`NarrativeStore` resolve os fatos na chegada dos `ViewStep`s usando somente a projeção daquele
observador e nomes de objetos que ele já viu, por `ObjectId` — nunca por associação de `CardId`
com uma carta oculta. Cada linha guarda texto, turno, assento, categoria e `seq`; não arquiva
views. Uma compra alheia continua genérica mesmo que a carta seja revelada depois. Arquivos de
assentos e god view são separados; o diagnóstico do feedback usa sempre o assento jogador.

`AnimationQueue.onConsume` publica fatos na ordem em que o campo avança, incluindo passos de
duração zero e `flush`. No solo, conjuração, ataque e primeiro dano ganham batidas de 800 ms em
1× nos turnos alheios; velocidade e proteção contra rajadas grandes continuam válidas. O botão
Relato na barra existente abre um popover com os fatos ao vivo e os três resumos alheios recentes,
sem reservar altura do campo nem abrir automaticamente. Escape ou clique fora o recolhe.
Esses registros não dependem do tempo dos efeitos. O histórico guarda
a sessão inteira em memória e renderiza blocos de 20 turnos; busca percorre todos os fatos.

O anexo de feedback conserva 40 linhas resolvidas e a seed separada do anel bruto de 200 eventos.
Rewind preserva o prefixo válido e marca fatos publicados desfeitos; eliminações seguem o mesmo
retorno. Reconexão preserva o recebido e sinaliza lacunas. Reinício limpa o registro, e recarregar
a página perde o arquivo local. Isso não acrescenta persistência no host, replay nem recuperação
de eventos que o cliente não recebeu (ADR-026 / ADR-045).

## Contrato 1 — Action → Engine → Steps

```ts
apply(state: GameState, action: Action): {
  steps: { event: GameEvent; state: GameState }[];  // um estado por evento
  state: GameState;                                  // == steps.at(-1).state
  pending: DecisionRequest | null;                   // sempre presente enquanto o jogo corre
  error?: string;                                    // ação inválida: estado intacto
}
```

Exceção ao "sempre exatamente um assento" (ADR-051): no pré-jogo (rolagem de quem começa e mulligan),
`GameState.open` guarda um pedido por assento ainda decidindo, e `pending` é o espelho de `open[0]` —
`dispatch` valida contra `open`, não contra o espelho, então qualquer assento responde a qualquer
momento. Fora do pré-jogo isso não existe: `open` está sempre vazio e o contrato acima vale ao pé da
letra.

Três artefatos, três usos — não os misture:

| artefato | uso | fonte de verdade? |
|---|---|---|
| log de ações + seed | replay, save, testes de regressão | sim (reconstrói tudo) |
| estados imutáveis retidos | undo, fork para IA | sim |
| eventos semânticos | feed de UI e bots | **não** — descrevem o que mudou, não o estado |

Por que um estado por evento e não `{events, nextState}`: se a UI renderiza o estado final enquanto a fila ainda toca, o `layoutId` leva as cartas ao destino na hora e a coreografia do wrath acontece num campo já vazio. Com Immer isso custa quase nada (structural sharing).

## Contrato 2 — DecisionRequest com opções enumeradas

A engine nunca pergunta "o que você quer fazer?". Pergunta "qual destes?":

- `priority`: `pass`, `playLand(objectId)`, `cast(objectId, fromZone)` — só o que é legal e pagável agora.
- `chooseModes`: os modos de uma mágica modal em ordem impressa, cada um com `legal` (tem alvo agora?), mais `min`/`max` — antes do X e dos alvos (ADR-042).
- `targets`: `specs[]` + `legal[i][]` por slot, mais `context.effect` (a árvore JSON) para o bot ler a polaridade.
- `attackers`: candidatos com os defensores possíveis.
- `blockers`: atacantes que chegam e, para cada candidato, quais pode bloquear.

Consequência: `LinearBot` tem ~150 linhas e nunca calcula uma regra. Toda decisão nova do jogo (ordenar gatilhos, mulligan, escolher zona de comando) entra como um `kind` novo com opções enumeradas.

### Projeção visual das decisões na mesa

`Interaction` (`apps/desktop/src/ui/interaction.ts`) é estado efêmero de UI: traduz as opções do
`pending` em cartões selecionáveis, sem virar estado da partida. No combate, atacantes permanecem
visíveis e destacados mesmo quando não são uma escolha; durante `blockers` e `attackers`,
`CombatArrows.tsx` / `AttackArrows` desenham as atribuições provisórias e permitem arrastar a
criatura até o alvo legal (atacante no bloqueio; barra do oponente ou planeswalker no ataque). A
barra inferior confirma todas as atribuições de uma vez e só então envia o `Choice` à engine.

O tabuleiro não mantém coordenadas nem uma ordem manual das cartas. Terrenos e não-terrenos continuam
nas linhas derivadas de `PlayerView`; isso preserva a reconciliação por `CardId` e deixa o único
arraste do campo com significado de regra — declarar ataque ou bloqueio.

## Contrato 3 — PlayerController

```ts
interface PlayerController { decide(view: PlayerView, request: DecisionRequest): Promise<Choice> | Choice }
```

Humano (UI), `LinearBot`, `RandomController` (fuzzer) e `HordeController` implementam a mesma coisa. `runGame` (headless) e o `engine.worker.ts` (app) usam o mesmo loop.

O retorno é `Promise<Choice>` desde o dia 1, então **um controlador remoto cabe aqui sem mudar a assinatura**: a latência da rede ocupa o mesmo lugar que a latência de um humano pensando. O host não precisa saber se o assento é gente na sala, gente na rede ou bot.

## Yield e rewind (ADR-027 item 5, ADR-045)

A engine pede prioridade a cada assento em cada janela (CR rigoroso, ADR-004); sem ajuda, quatro
humanos veriam um "passar" por objeto na pilha. `drive()` (`packages/host/src/drive.ts`) é o laço que
carrega o jogo de uma decisão humana à próxima: bots respondem os próprios assentos, e para todo
assento sem bot, `shouldAutoPass` (`packages/host/src/autoPass.ts`) decide se essa janela é
respondida automaticamente por uma `YieldPolicy` por assento (`fullControl`, `passTurn`,
`yieldOthers`, `holdOnce`, `stops`) ou se `drive()` para ali para um humano decidir de verdade. Nada
nessa política olha para o conteúdo da mão — só para de quem é o turno, quem controla o topo da
pilha e o que o assento marcou — porque parar (ou não) com base no que a mão contém vazaria
informação pelo relógio. A própria mágica no topo cede (não pergunta "Responder?" a você mesmo)
salvo `fullControl` (segurar prioridade). Todo auto-pass ainda passa por `apply()`: emite
`priorityPassed` e aparece no log como qualquer decisão, só que decidida pela política em vez de por
um clique.

`Host` mantém, só em memória, um anel dos estados por onde o jogo passou nesta partida
(`{seq, state, label, seat?}[]`, podado no início de cada turno). `Host.rewind(seat, to)` volta o
estado autoritativo para antes da entrada `to`, arma um `holdOnce` de uma janela no assento que pediu
(sem isso o re-drive, determinístico, auto-passaria esse assento de volta ao mesmo lugar) e transmite
`{type:'rewound'}` para a mesa inteira — unilateral, sem aprovação alheia, com o log como antídoto
(mesmo princípio do papelão, ADR-021/027). O anel **não** entra em `HostSnapshot`: sobrevive à sessão
do host, não a uma hibernação do Durable Object nem a um deploy — mesmo com a partida em si já
sobrevivendo a ambos desde a ADR-050, rewind continua sendo rede de segurança de sessão, não log de
partida.

## Enforcement híbrido por carta

| | carta com `script` | carta sem script ("papelão") |
|---|---|---|
| custo de mana | engine paga (terreno e habilidade de mana) | engine paga |
| pilha / prioridade | rigoroso | rigoroso — item opaco `scripted: false` |
| resolução | interpreter executa o JSON | `unscriptedResolved`; humano executa com `manual.*` |
| permanentes | entram no campo por tipo | entram no campo por tipo |
| efeitos contínuos | `static` no script | `manual.addModifier` (P/T, keywords, flags) — visível na view do bot |

Bots (`manualAllowed: false`) só jogam cartas com script. Com humano em todo assento (ADR-021), papelão é o caminho **normal**, não a exceção: script é automação e conforto, não pré-requisito para a carta entrar na mesa, então o pool a scriptar é "o que vale a pena automatizar", nunca "Magic inteiro".

A linha de mana **foi** a exceção dura: até a ADR-049 não existia `manual.addMana` nem pool, então
pagar custo passava só por `manaSources`/`planPayment`. Fonte que a engine não enxergava era
permanente morto. O modelo de mana (ADR-022) veio antes de ampliar o pool de efeitos por isso.

Hoje o planejador continua o caminho normal (clicar o feitiço auto-paga). O pool flutuante
(`PlayerState.mana`, ADR-049) é o papelão de **geração**: `manual.addMana` / `manual.produceMana`
creditam pips já escolhidos, o pagamento gasta o pool como cobertura extra, e o que sobrar esvazia
no fim do step (CR 500.4). Com o pool vazio, `planPayment` é idêntico ao de antes. Bots não
enxergam o pool.

`manaSources` enxerga tipo básico de terreno e habilidade de mana `{T}` de qualquer permanente, com
quantidade e opções de tipo separadas (`ManaYield { amount, types }`) — Sol Ring, Thran Dynamo,
Birds of Paradise e terreno sem tipo básico pagam custo. Fonte cujo custo não é exatamente `{T}`
(Signets, Lotus Petal) e filtro híbrido continuam sem script automático: o humano produz à mão e
põe o pip. `unsupportedScriptFeatures` recusa esses scripts na instalação.

## Identidade (4 ids)

| id | tipo | estável? | usado por |
|---|---|---|---|
| `PrintId` | string (Scryfall) | por impressão | UI: arte, layout, cache de imagem |
| `OracleId` | string | por carta (regras) | carregar script — **por face** (MDFC/split/adventure são 1:N) |
| `CardId` | int | a partida inteira | `layoutId`, comandante (taxa/dano), undo, fichas e cópias nascem com um |
| `ObjectId` | int | uma zona | alvos (CR 400.7), `blocking`, reveals |

UUIDs quebrariam o determinismo (replay, fork de bot): os contadores vivem em `state.counters`.

## Fronteira de informação

`project(state, viewer)` é uma política, não uma máscara estática:

- campo, cemitérios, pilha, zona de comando, exílio: públicos
- mão: dono + assentos com `Reveal` ativo; demais veem `{hidden: true, objectId}` (a UI anima "uma carta")
- biblioteca: só contagem; cartas reveladas aparecem com índice (`libraryRevealed`)
- `pending`: completo só para o assento decisor (as opções de `cast` revelariam a mão)
- `'god'`: vê tudo; usada para desenvolver bots ("por que ele não atacou?") — nunca chega a um cliente numa mesa em rede

## Fronteira de rede

Com multiplayer online (ADR-021), a fronteira de informação acima **é** a fronteira de segurança: o que não atravessa `project` é exatamente o que um cliente não consegue trapacear. Três consequências que deixam de ser boas práticas e viram compromissos:

- **Autoridade é do host.** O cliente manda `Action` e recebe `ViewStep[]` da própria projeção; quem decide legalidade é sempre a engine do host. Cliente não simula regra para "adiantar" — a mesma razão pela qual a UI nunca segura um `GameState`. O host é um Durable Object `Room` no Worker (ADR-043) — `Host` em `packages/host`. (A LAN provou esse desenho rodando o mesmo `Host` num processo Node à parte; removida na ADR-056 depois que a rede online foi validada em playtest.)
- **`pending` é endereçado.** Mandar o `pending` inteiro para todo mundo entregaria a mão do assento decisor junto com as opções de `cast` dele.
- **Reconexão reusa a projeção, não reconstrói o estado (ADR-026).** O host mantém o
  `GameState` (snapshot no storage do DO para hibernação) entre uma ação e outra; um assento que cai e
  reconecta com o mesmo `?seat=` e token simplesmente recebe `project(state, seat)` de novo — dump do agora,
  não replay do histórico. Log de ações + seed continua sendo a fonte de verdade da tabela em
  "Contrato 1", reservado (ADR-026) para o dia em que o PRÓPRIO Durable Object precisar sobreviver a
  uma queda de vez — problema diferente do cliente que cai.
- **A partida sobrevive a um deploy do Worker (ADR-050, I4), validado em playtest.** O storage do DO
  já persistia `GameState` a cada ação (ADR-043 item 4); o que faltava era o cliente voltar sozinho.
  `networkRelay.ts` reconecta com backoff exponencial em vez de só avisar `disconnected` uma vez, e um
  assento reconectando DESLOCA o socket velho (`4409`/`'replaced'`, terminal no cliente) em vez de ser
  recusado por já estar "ocupado" — sem isso a própria notificação de queda, ainda não entregue,
  trancaria o jogador do lado de fora da própria cadeira. Sem outbox: uma ação composta enquanto o
  socket está fora é descartada, não enfileirada — `manual.*` não tem `decisionId` para detectar
  reenvio duplicado.
- **Online (ADR-043):** Access no **Pages** (OTP + whitelist). HTTP do cliente via proxy
  `/api/edge` + `EDGE_PROXY_SECRET` no Worker (sem Access no hostname do Worker — cookie
  cross-site `pages.dev`↔`workers.dev` quebra o SPA). WS com token por assento. Nunca Access
  Worker-destination (quebra WebSocket). A sala nasce em espera (`lobby`); presença via WebSocket
  hibernável (sem poll HTTP); `start` preenche vazios com LinearBot. I3: `POST /rooms` limitado
  (5/15 min); logs sem mão/`pending`/token; JWT Access opcional no Worker; sala ~6 h.

Enforcement híbrido (abaixo) só fecha socialmente porque os quatro assentos são amigos: papelão resolvido à mão é confiável entre pessoas que se conhecem. O antídoto técnico disponível é o log — toda ação `manual.*` gera evento e aparece no histórico de todos.

## Formato como overlay

`rules/format.ts` — `Ruleset { startingLife, usesCommandZone, commanderDamageLoss, skipFirstDraw, maxHandSize }`. Commander é uma camada sobre as regras base; Horde (V2) é outra, com as regras do formato descritas no arquivo para virar spec. Os hooks já recebem `playersCount` — `skipFirstDraw: (n) => n === 2` é a regra de 1v1 (CR 103.8a) contra a de multiplayer (CR 103.8c).

## Dados de cartas

`packages/cards/schema.sql`: `cards` (por oracle id, com o `CardDefinition` serializado), `faces` (FTS5), `printings` (por impressão, URL da imagem), `scripts` (JSON da álgebra, `source: manual | forge-transpiled`, `verified`), `decks`. Bulk do Scryfall é um download. A mesa não hospeda JPEG: o bundle leva a URL da impressão e o browser lazy-loada do CDN (ADR-011). Cache local em `data/images/<print_id>.jpg` fica para o deck builder / Tauri offline, quando existir.
