# mtg-runner — instruções para o Claude Code

Mesa de Magic: The Gathering para Commander (EDH) jogada por **quatro amigos, cada um na sua máquina** — o substituto do EDHPlay. Três pilares, nesta ordem de prioridade: (1) mesa de 4 assentos com regras confiáveis, (2) UI/UX polida estilo Hearthstone, (3) banco de cartas local e offline.

IA **não é pilar** (ADR-021): `packages/ai` é ferramenta de teste. `RandomController` é o fuzzer que prova que a engine nunca aceita ação ilegal; `LinearBot` preenche assento vazio quando não há quatro pessoas. Horde e perfis de bot por deck são V2.

Leia `docs/ARCHITECTURE.md` e `docs/DECISIONS.md` antes de mexer na engine. `docs/ROADMAP.md` diz o que vem depois.

## Comandos

```bash
pnpm install
pnpm test            # vitest — packages/*/test e apps/*/test
pnpm typecheck       # tsc --noEmit na raiz e em apps/desktop
pnpm sim [seed] [n]  # bots jogando entre si, headless

cd apps/desktop
pnpm dev             # só o Vite, no browser — o loop de iteração rápido
pnpm tauri dev       # a janela nativa (precisa de rustup + MSVC C++)
```

## Git flow

`develop` é o ambiente de staging — todo trabalho nasce dela. `main` só recebe snapshots de release.

1. Feature branch a partir de `develop` (nunca a partir de `main`).
2. Valida local: `pnpm typecheck && pnpm test` verdes antes de abrir PR.
3. PR da feature branch para `develop`. Check (typecheck) no PR; no merge,
   Pages publica o client e `.github/workflows/ci.yml` faz `wrangler deploy` do edge
   só se mudou path relevante (`apps/edge`, `packages/{engine,ai,host}`,
   `apps/desktop/src/decks`, `pnpm-lock.yaml` — `CLOUDFLARE_API_TOKEN` +
   `CLOUDFLARE_ACCOUNT_ID` nos secrets do repo).
4. Com o PR aberto e os checks verdes, o merge para `develop` é automático — não espera aprovação
   manual a cada vez.
5. Quando `develop` está estável o suficiente para release, corta-se um snapshot dela para `main`.

Banco de cartas (nesta ordem; tudo em `data/` é derivado e gitignorado):

```bash
pnpm cards:import                    # bulk do Scryfall → data/cards.sqlite (~30s, 32k cartas)
pnpm cards:tokens                    # fetch dirigido das fichas curadas em tokenArt.ts (ADR-053)
pnpm cards:script                    # instala os scripts (vanilla em massa + os escritos à mão) e
                                     # valida a arte de fichas; recusa script cujo texto de oracle
                                     # mudou, arte de ficha órfã, ou o que a engine não aceita
pnpm cards:deck                      # bundles dos decks/*.txt (arte = URL do Scryfall, cartas e fichas)
pnpm cards:deck decks/<nome>.txt     # um deck só
```

Antes de dar uma tarefa por concluída: `pnpm typecheck && pnpm test` verdes. Toda regra nova entra com teste em `packages/engine/test/`.

## Layout

```
packages/engine   regras puras em TS (sem DOM, sem I/O). Roda em Web Worker.
packages/ai       controladores de teste: RandomController (fuzzer), LinearBot (preenche assento), HordeController (stub V2)
packages/cards    Scryfall bulk → SQLite (db.ts, Node-only); scripts de cartas reais em scripts.ts
apps/desktop      Tauri 2 + Vite + React 19. src/game = Worker + fila; src/ui = a mesa
scripts/sim.ts    simulação bot × bot
docs/             arquitetura, ADRs, roadmap
```

## Os contratos (não mude sem atualizar docs/DECISIONS.md)

1. `apply(state, action) → { steps: {event, state}[], state, pending, error? }`
   - um estado por evento (Immer, structural sharing). A UI renderiza `steps[i].state` enquanto anima `steps[i].event`; nunca o estado final antes da fila drenar.
   - `pending` está SEMPRE presente enquanto o jogo corre: a engine está sempre esperando exatamente um assento escolher entre opções enumeradas. Controladores (humano ou bot) escolhem, não calculam legalidade. Única exceção, e só no pré-jogo (rolagem de quem começa e mulligan, ADR-051): `GameState.open` guarda um pedido por assento ainda decidindo, e `pending` é o espelho de `open[0]` — `dispatch` valida um `decide` do pré-jogo contra `open`, nunca contra o espelho, então qualquer assento responde a qualquer momento sem esperar a vez dos outros.
   - ação inválida → `error`, estado intacto (atômico).
2. Quatro identidades: `PrintId` (arte), `OracleId` (regras → script, por face), `CardId` (carta física da partida: `layoutId`, comandante, undo), `ObjectId` (objeto de regras, novo a cada troca de zona, CR 400.7: alvos). Contadores inteiros no estado, nunca UUID.
3. Enforcement híbrido por carta: pilha, fases, prioridade e combate são rigorosos para todo mundo. Carta com `script` resolve sozinha; carta sem script é "papelão": a engine paga o mana e a põe na pilha como item opaco (`scripted: false`), emite `unscriptedResolved`, e o humano executa o efeito com ações `manual.*` (que passam PELA engine e geram eventos). Com humano em todo assento, papelão é o mecanismo PRINCIPAL, não a exceção (ADR-021) — script é automação, não pré-requisito para a carta existir na mesa. Bots só têm `manualAllowed: false` e só jogam cartas com script. **Mana scriptada continua o caminho normal** (`manaSources`/`planPayment`); geração que a engine não enxerga tem contorno de papelão (ADR-049): `manual.addMana` / `manual.produceMana` creditam um pool flutuante que o pagamento gasta como cobertura extra e que esvazia no fim do step. Com o pool vazio o planejador é idêntico ao de antes. Hoje `manaSources` enxerga tipo básico de terreno e habilidade de mana de custo `{T}`, com quantidade e tipo separados (ADR-022).
4. Habilidades são JSON puro (`effects.ts`): sem closures, para bots inspecionarem a árvore (`effectPolarity`) e para a mesa descrever o que vai acontecer. Álgebra própria, pequena, dimensionada pelo que vale a pena automatizar nos decks da mesa. Um transpilador Forge → JSON é um adaptador futuro; o schema não se curva ao Forge.
5. `project(state, seat | 'god')` é a única coisa que cruza a fronteira do Worker — e, com multiplayer online (ADR-021), a fronteira de SEGURANÇA: é o que impede um cliente de ver o que não é dele. Mão alheia = placeholders com `objectId`; biblioteca = contagem; `pending` completo só para o assento decisor; reveals são concessões dinâmicas com validade. `PlayerView.waiting`/`firstPlayer` (ADR-051) são públicos pros dois: quem ainda decide no pré-jogo e quem começa/como está sendo decidido, sem expor a mão ou a rolagem de ninguém além da própria.

## Lista negativa (não implemente sem uma ADR)

- sistema de camadas (CR 613); estáticos são somados e casados contra características base
- efeitos de substituição (CR 614), semântica de cópia, modificadores de custo, mana phyrexiano

Já saíram desta lista e ENTREGARAM: planeswalker completo — lealdade, habilidades, dano e ataque (ADR-033); indestrutível, hexproof e shroud como regra (ADR-036); mana de mais de um por ativação, `{C}` incolor, "cor qualquer" e
terreno sem tipo básico (ADR-022); X no custo de mágica e de habilidade ativada (ADR-025); mana
híbrido de duas cores em custo de conjurar (`ManaCost.hybrid`, ADR-035) — phyrexiano/snow CONTINUAM
fora (mesmo `ManaCost.unsupported`; nunca foi `unsupportedScriptFeatures` quem recusava X, correção de
texto que a ADR-025 documenta).

Ainda fora, mas como trabalho planejado (cada um precisa da sua ADR — ver ROADMAP): mana
phyrexiano/snow em custo de conjurar; regra das lendas e escolha "para a zona de comando?"
(V1.5, hoje o comandante volta automaticamente).

## Convenções

- Código e comentários em inglês; docs, commits e comunicação com o Daniel em português.
- TS estrito, ESM, sem classes no estado (JSON plano). RNG só via `state.rng` (nunca `Math.random`).
- Cartas de teste são inventadas (`fixtures.ts`). Cartas reais vêm do import Scryfall; não copie textos de cartas para os fixtures.
- Nomes de eventos são fatos no passado (`cardMoved`, `spellCast`). Nomes de ações são intenções (`decide`, `manual.moveCard`).
- Quando uma decisão nova for necessária (ex.: ordenar gatilhos), ela vira um `DecisionRequest.kind` novo com opções enumeradas — nunca um callback.
- Scripts do Forge são GPL-3: se algum dia houver transpilação, o resultado distribuído herda a licença. Uso pessoal é livre.
- Mensagem de commit `feat:`/`fix:` é texto pro jogador (ADR-048): frase curta em português, sentence case, sem emoji, sem nome de componente/arquivo nem número de ADR — é ela que vira nota em `#novidades` e no changelog do app, com a primeira letra normalizada para sentence case. Os tópicos nesses dois lugares também vão em sentence case e sem emoji ("Novidades"/"Correções"). Outros tipos (`chore`, `refactor`, `docs`, `style`, `test`, `ci`, `build`) são internos e nunca chegam lá; `scripts/announce-release.ts`'s `classifyNotes` descarta qualquer coisa que não comece com `feat:`/`fix:`.

## Estado atual (M0 + mulligan + ativadas + gatilhos com alvo/ordenados + combate multi-fase + descarte no cleanup + mana de EDH, mesa de 4 assentos, primeira metade do M2, rede online V1.2.1 I1–I4 validada em playtest, quem começa + pré-jogo simultâneo, import de decklist online V1.4 I1)

**Engine (M0 + mulligan + ativadas + gatilhos com alvo/ordenados + combate multi-fase + descarte no
cleanup + mana de EDH)** — jogável para decks lineares: turnos, prioridade, pilha, SBA, dano e taxa de comandante, estáticos de P/T,
tokens, ações manuais, reveals, view por assento, **mulligan London completo** (`kind: 'mulligan'` +
`kind: 'bottom'`, simultâneo por assento — ADR-013 + ADR-051), **habilidades ativadas** (custo tap/sacrifício/
mana, alvo opcional, pela pilha — `activate.ts`) **e habilidades de mana** (off-stack, CR 605.3a,
direto no `planPayment`/`manaSources`, sem pool — ADR-014). **Pagamento de
mana com planejador** (ADR-015): terreno e artefato antes de criatura, menor corpo primeiro;
`Choice.cast/activate.pay.prefer` reserva fontes; `pay.confirmCreatures` abre `pending: 'payment'`
antes de tapar um dork não reservado, validado por `paysCost`. A mesa sempre pede
confirmação; bots nunca veem a decisão. Toda partida começa pela decisão de manter ou não a mão; no
Commander, o primeiro redraw é grátis e não exige carta no fundo. `test/helpers.ts`'s `start()` resolve
isso por trás para quem não está testando o mulligan em si.
**Mana de EDH real** (ADR-022): `ManaType = Color | 'C'`, e quantidade deixou de se confundir com
tipo — `ManaYield { amount, types }` no script, `ManaSource.mana: ManaType[][]` na view (um item por
mana, com as opções daquele mana). Sol Ring, Thran Dynamo, Birds of Paradise e terreno sem tipo
básico pagam custo; escolher a cor de um mana de "qualquer cor" não é decisão de ninguém, é o
emparelhamento dentro do pagamento (habilidade de mana não pode abrir `pending`). Morreu o invariante
"uma fonte, um mana": `paysCost` cobra MINIMALIDADE do conjunto de fontes em vez de tamanho igual ao
custo, e `planPayment` compara uma ordem cautelosa com uma eficiente e escolhe o melhor plano.
`validateScriptForM0` virou `unsupportedScriptFeatures`.
**Fontes de mana computadas** (ADR-024): `ManaYield.types` também aceita `ComputedManaTypes`, resolvido
contra `GameState` em vez de fixo no script — identidade de cor do comandante (Command Tower, Arcane
Signet) e o que os terrenos de outro jogador (ou os próprios, Reflecting Pool) poderiam produzir
(Fellwar Stone, Exotic Orchard); uma unidade que resolve para zero cores (comandante incolor) some da
fonte em vez de pagar genérico de graça — bug que existia em `coverable` antes desse cuidado.
**X no custo de mana** (ADR-025): `ManaCost.x` separa `{X}` de `unsupported` (híbrido/phyrexiano/snow
continuam recusados); `kind: 'chooseX'` enumera antes do alvo (CR 601.2b/602.2b — a engine sempre
enumera, ADR-003), e `withX` dobra o valor escolhido em `generic` no mesmo ponto onde a taxa de
comandante já mexe no custo, nunca um modificador de custo genérico. `Amount` ganha a variante `'x'`,
lida por `dealDamage`/`draw`/`loseLife`/`createToken`/`Condition.compare` de graça. Mágica e habilidade
ativada, incluindo a combinação `{X}`+tap+sacrifício (Cinder Elemental).
**Mágicas modais** (ADR-042): a variante `spell` de `Ability` virou união com
`ModalSpellAbility { modes: { min, max, maxIf?, list: { label, targets?, effect }[] } }`; `kind:
'chooseModes'` enumera os modos antes do X e dos alvos (CR 601.2b), com `legal: false` para modo sem
alvo legal (CR 700.2a), e os modos escolhidos (crescentes, sem repetir) viajam pelos contextos como o
X. `composeModes` achata os alvos e encadeia os efeitos em ordem impressa, deslocando os índices de
alvo com `mapTargetRefs` (walker genérico; pula scripts de ficha/emblema) — um `env` por resolução,
fizzle intacto. `TargetSpec` `playerOrPlaneswalker`. Boros Charm, Cleansing Nova, Farewell, Austere
Command, Sheoldred's Edict e Akroma's Will (parcial, `maxIf` de comandante) saíram do papelão; ativada
e gatilho modais, Tiered e spree ficam de fora. O prompt de papelão perdeu os cinco botões fixos que
pareciam modos e mostra o `manualText` da carta.
**Gatilhos com alvo e ordenados** (ADR-016 + ADR-018): `GameState.triggerBatches` agrupa gatilhos que
dispararam juntos por controlador — lote de 1 empilha/enfileira direto como antes; lote maior abre
`kind: 'order'` primeiro (CR 603.3b), com ou sem alvo dentro do lote —, drenado em `requestPriority`;
gatilho sem alvo legal nunca chega a empilhar (CR 603.3c) e `Choice.cancel` é recusado tanto pro alvo
de um gatilho quanto pra ordenação (ambos obrigatórios, CR 603.2/603.3b/603.3c). **Combate multi-fase** (ADR-017):
flying/reach/deathtouch/lifelink/haste/vigilance/defender, mais **trample** (excedente vaza pro jogador
defensor), **first strike/double strike** (sub-fase `TurnState.combatDamageSubstep` dentro do step
`combatDamage` existente, sem step novo), **menace** (validado em `declareBlockers`: bloqueado exige
≥2 criaturas) e **múltiplos bloqueadores por atacante** (já era possível estruturalmente; o que faltava
era a distribuição de dano entre eles). Planeswalkers como alvo de dano continuam fora — exigem
modelar lealdade do zero. **Descarte no cleanup** (ADR-019): `kind: 'discard'` no cleanup do PRÓPRIO
assento ativo, sempre antes do resto da limpeza (CR 514.1 antes de 514.2) — `TurnState.discardPending`,
`Ruleset.maxHandSize` (separado do `handSize` de mulligan de propósito).

**Mesa (4 assentos, local)** — `apps/desktop` roda em Tauri 2 e no browser: Worker com a engine,
`AnimationQueue` animando um evento por vez, prompts sobre as opções enumeradas (mulligan, bottom,
ativar habilidade), god view, kit manual (gestos numa carta no botão direito dela — campo, mão,
cemitério, exílio, comando: `CardMenu.tsx`; o resto da mesa no modal ⚡ Atalhos; a lateral só mostra),
auto-pass das janelas de prioridade vazias. O combate
mantém atacantes destacados e declara bloqueadores no próprio campo por setas, com confirmação antes
de enviar `Choice.blockers` (ADR-020). **Quatro assentos** (ADR-023): `SEATS`/`YOU`/`BOT_SEATS` em
`setup.ts`, bot em todo assento sem gente, oponentes em linha no topo (`.seats--{n}`, contagem vinda
da view) e você embaixo em tamanho cheio; declarar atacante é escolher o PAR (criatura, defensor) —
clique na barra do oponente ou na linha de defensores, chip `Criatura → Jogador` para remover
(`attackAssign.ts`); dano de comandante por comandante na barra. **Campo organizado**
(`ui/boardLayout.ts`): cada permanente vai para a primeira seção cujo tipo tem — Terreno → Criatura →
Planeswalker → Batalha → Artefato → Encantamento → Outros —; terrenos sempre sozinhos na linha junto do
jogador, criaturas/planeswalkers/batalhas e o suporte dividem a faixa do meio da mesa enquanto cabem.
Ordem de entrada, virar nunca move carta; cópias idênticas fora de criatura empilham (abrem quando uma
decisão oferece alguma); anexos espiam atrás do hospedeiro, com a cor de quem controla se for outro.

**Kit manual estilo EDHPlay (ADR-029)** — buscar no grimório e olhar o topo (`librarySearch`/
`arrangeTop`, decisões enumeradas cujas cartas só o decisor recebe em `libraryRevealed`; a decisão
anterior fica em `GameState.suspended`), embaralhar, revelar topo/mão (só o dono revela a própria),
marcadores de jogador (veneno 10 perde), monarca/iniciativa, dado/moeda pelo RNG, ficha cópia com
`overrides`, exílio face para baixo, `mayPlay` para carta alheia, desvirar tudo, combate extra e emblemas.
**Primitivas de efeito (ADR-030)** — resolução retomável (`GameState.resolution`: a fila de efeitos para
numa decisão e continua de onde parou), `move`/`searchLibrary`/`shuffle`/`mill`/`scry`/`surveil`/
`discard`/`sacrifice` (edito)/`optional` ("você pode pagar")/`designate`, `subject`/`chosen`/`inZone`,
gatilhos `dealsCombatDamage`/`attacks` por seletor/`castSpell`/`sacrificed`/`leavesGraveyard` com "if"
interveniente, custos de sacrifício/vida/descarte (`costs.ts`, `chooseObjects` com `forCost`),
`timing: 'sorcery'`, Treasure que sacrifica ao pagar, monarca como regra.
Terrenos dos decks (ADR-028): `entersTapped`/`enterUntapped`, mana com `sideEffect`/`requires`/dívida
genérica e `manualText`.

**Rede com host autoritativo (V1.2 → ADR-026, LAN removida na ADR-056)** — `Host` (`packages/host/src/
host.ts`) projeta uma view por assento conectado em vez de uma só, transporte-agnóstico. V1.2 provou
o desenho rodando o listener como processo Node à parte na LAN (`pnpm host`); com V1.2.1 validada em
playtest, a LAN nunca testada com gente de verdade saiu (ADR-056) — o Durable Object `Room` é o único
listener agora. O parsing de uma mensagem de assento (options/awayAct/rewind/restart/action, sempre
validado contra o assento que a conexão reivindicou — `action.seat !== seat` → erro) mora em
`packages/host/src/route.ts` (`routeSeatMessage`), usado por `room.ts`; o mesmo roteador é testado
sobre um transporte em memória (`apps/desktop/test/support/memoryTransport.ts`) que ainda round-trips
cada mensagem por `JSON.stringify`/`parse`, provando isolamento multi-cliente
(`apps/desktop/test/seatIsolation.test.ts`) sem precisar de um socket real.

**Rede na internet (V1.2.1 I1–I4, ADR-043 + ADR-050) — código e playtest, ENTREGUE** — `packages/host`
é a fronteira compartilhada; `apps/edge` é um Worker + Durable Object `Room` por partida (Free,
hibernação, snapshot). Access no **Pages** (PIN + whitelist); HTTP via `/api/edge` +
`EDGE_PROXY_SECRET`; WS com token por assento; `VITE_EDGE_URL` no cliente. **I2:** `POST /rooms` abre
espera (`phase: lobby`, sem `createGame`); um convite `?room=&lobby=`; ocupação por WebSocket de
lobby (sem poll HTTP); `POST /start` preenche vazios com LinearBot e só então sobe a mesa. **I3:**
rate limit em `POST /rooms` (5/15 min), logs sem vazar mão, JWT Access opcional no Worker
(`ACCESS_TEAM_DOMAIN` + `ACCESS_AUD`), TTL ~6 h. **I4 (ADR-050) — a partida sobrevive a um deploy do
Worker**: o storage do DO já gravava `GameState` a cada ação (ADR-043); faltava o cliente voltar
sozinho. `networkRelay.ts` reconecta com backoff exponencial em vez de avisar `disconnected` uma vez
só, e um assento reconectando **desloca** o socket velho (`4409`/`'replaced'`, fecho terminal — sem
isso duas abas do mesmo assento se expulsariam em loop) em vez de tomar 409 "seat already taken".
Heartbeat via `ctx.setWebSocketAutoResponse('ping'/'pong')` sem acordar o isolate. `HostSnapshot`
medido: ~534 KiB depois de 30 turnos com decks reais, bem dentro dos 2 MiB reais do backend SQLite do
DO (não os 128 KiB do backend KV legado) — sem precisar separar `GameState.defs` ainda. Sem outbox:
ação composta com o socket fora é descartada, não enfileirada (`manual.*` não tem `decisionId` para
detectar reenvio). Playtest real (2+ browsers, Access, deploy do Worker no meio da partida) validado.

**Feedback com registro de verdade (ADR-044)** — relato da mesa vira **issue no GitHub** (a fonte da
verdade: labels `tipo:*` + `via:mesa`, diagnóstico dobrado em `<details>`) e ganha uma **thread num
canal Forum do Discord** (a notificação, com tag de status); o canal onde os amigos conversam nunca
recebe nada automatizado. `POST /feedback` no edge Worker (`apps/edge/src/feedback.ts`) porque o PAT
do GitHub não pode viajar no bundle; entra pelo catch-all `/api/edge` já existente, herda
`gateAccess` e ganha bucket próprio no `Limiter` (`post-feedback`, 10/10 min — o DO passou a aceitar
`limit`/`windowMs` do chamador). Discord fora do ar ainda responde 200: a issue é o registro. Morreu
o proxy aberto `functions/__discord_webhook` (encaminhava qualquer webhook, sem allowlist nem
segredo) junto com a capability do Tauri e `VITE_DISCORD_WEBHOOK_URL`. `__APP_VERSION__` vem do
`vite.config.ts` (package.json + short SHA) — era `'0.0.1'` chumbado. **Fase 2 — o caminho de volta
(ADR-046)** — job `announce` do `ci.yml`, depois do deploy verde em `develop`, roda
`scripts/announce-release.ts`: chama `POST /release` (`apps/edge/src/release.ts`, mesmos segredos
do Worker da fase 1) que posta as notas em `#novidades` e, pra cada issue `via:mesa` fechada desde
o último anúncio, comenta na thread (achada pelo `<!-- discord-thread: … -->` da fase 1), troca a
tag pra `corrigido` e menciona quem relatou (`DISCORD_REPORTER_IDS`, mapa nome → id, opcional); e
escreve/comita `apps/desktop/public/changelog.json` — o push é o que faz o Pages reconstruir o
bundle com a entrada nova, `[skip announce]` no commit evita autodisparo. O app compara
`/changelog.json` contra `localStorage` (`game/changelog.ts`) e abre o modal "novidades"
(`ui/Changelog.tsx`) só com o que ainda não foi visto. **Fase 3 — votação vira prioridade
(ADR-047)** — `reactStarter` reage 👍 na mensagem inicial de cada thread assim que ela nasce (mesmo
id de thread e mensagem num Forum); um Cron Trigger no mesmo Worker (`wrangler.toml`, sem job de CI
novo) chama `tallyVotes` a cada 30 min: soma `reactions[].count` descontando a própria reação do bot,
escreve `votos:N` na issue só quando muda, e mantém um post fixado (flag `PINNED` — Forum não aceita
mensagem solta) em `#relatos` com o ranking, reencontrado por nome entre as threads ativas da guild a
cada corrida, sem armazenamento novo.

**Jogo que voa + voltar a fita (ADR-045, supersede item 5 da ADR-027)** — `yieldOthers` (padrão
ligado) auto-passa toda janela no turno de OUTRO assento, pilha cheia inclusive; no próprio turno,
objeto de outro assento ainda para, mas a **sua** mágica/habilidade/gatilho no topo cede — responder
a si mesmo só com `fullControl` (segurar prioridade, H) ou `holdOnce`. `passTurn`/F6 atravessa a
própria pilha também (F6 virou "terminei mesmo esta rodada", como no Arena de verdade). Nada disso
olha para a mão — só de quem é o turno, quem controla o topo e o que foi marcado — então não há
canal de tempo para vazar (a proibição da ADR-027, "Instant na mão nunca é critério", continua
valendo ao pé da letra). `Host` mantém um anel de estados em
memória (um por evento, podado por turno) e `Host.rewind(seat, to)` volta a mesa para antes de
qualquer ponto do turno corrente — unilateral, sem aprovação alheia, com um banner "fulano voltou a
fita" para todo mundo e o log como antídoto, mesmo princípio do papelão. `Ctrl+Z` mira a última
decisão do próprio assento. A partida em si passou a sobreviver a deploy/hibernação do DO (ADR-050,
I4) — o anel de rewind continua de fora do snapshot de propósito (multiplicaria o tamanho gravado a
cada ação pelo comprimento do anel), então só o rewind não sobrevive; log de ações persistido e
replay continuam fora, reservados para ADR própria (ADR-026).

**Quem começa e pré-jogo simultâneo (ADR-051, supersede a ordem da ADR-013)** — o host escolhe, antes
da partida, entre `'d20'` (cada assento rola no próprio botão; maior começa; empate rola de novo só
entre os empatados) e `'random'` (o app sorteia); omitido continua o de sempre, assento 0, sem evento
nem RNG gasto. `GameState.open` guarda um pedido por assento ainda decidindo (rolagem, mulligan ou
bottom) e `GameState.pending` é o espelho de `open[0]` — o único jeito de nenhum consumidor existente
(`drive`, bots, `helpers.start()`) precisar mudar. O mulligan deixou de ser um de cada vez: toda mão é
distribuída junto e todo assento decide quando quiser, sem esperar a vez de ninguém.
`FirstPlayerPanel.tsx` (mesa) mostra a rolagem/sorteio até a primeira mão sair, um d20 na placa de
cada assento, e entrega para `OpeningHand.tsx`, que é dono do mulligan/bottom até o turno 1; `FirstPlayerPicker.tsx` fica no `DeckPicker` solo e do lado do seletor de Bots
na `WaitingRoom` online — mesmo dono da escolha que Bots já tinha (quem aperta Começar).

**Import de decklist por texto — só online (V1.4 I1, ADR-054)** — LAN saiu do produto (decisão do
Daniel; `pnpm host`/`scripts/host.ts` continuam no repo mas não recebem trabalho novo) e solo não
tem host algum (ADR-011), então o host que resolve nomes é o Durable Object `Room`. Resolve contra
**D1** (não `node:sqlite` — Workers não rodam, e `data/cards.sqlite` é grande demais pro bundle do
Worker): schema próprio e mínimo (`apps/edge/schema.sql`, `cards` por oracle id com script já
anexado + `card_names` pra lookup), populado por `pnpm cards:sync-d1 [--remote]`
(`scripts/sync-cards-d1.ts`) a partir do mesmo `data/cards.sqlite` que `pnpm cards:deck` já lê.
`parseDecklist` virou `packages/cards/src/decklist.ts` (puro, reaproveitado pelo script Node e pelo
Worker). Na `WaitingRoom`, colar decklist é uma segunda aba ao lado do `<select>` de catálogo — usa
o MESMO mecanismo de "quatro decks por mesa, um por assento" que já existia desde a ADR-043/I2, só
que o "bundle" nasce resolvido na hora (`apps/edge/src/decklist.ts`'s `resolveDecklist`) em vez de
vir de JSON commitado; erro de nome (422 em `/claim`) devolve a lista de faltantes sem desmanchar o
assento. O passo manual único (`wrangler d1 create mtg-runner-cards` + `database_id` real em
`apps/edge/wrangler.toml`) **já foi feito**; `pnpm cards:sync-d1 --remote` é o que mantém o banco
populado a cada `pnpm cards:import` novo.
Fora de escopo (não esquecimento): deck builder/FTS5 (segue reservado pro app Tauri, ADR-011),
validação de legalidade Commander (singleton, identidade de cor) — só resolve
nomes, mesmo papelão de honra de sempre.

**Escolha de impressão + a arte na rede (V1.4, ADR-055)** — a anotação `(SET) número` dos exports do
Moxfield/Archidekt deixou de ser descartada por `parseDecklist` (antes ela nem casava com o regex, e
um export colado falhava inteiro como "cartas não encontradas"): `packages/cards/src/printings.ts`
resolve a arte daquela impressão no `/cards/collection` do Scryfall (o mesmo endpoint do
`pnpm cards:tokens`, ≤75 por request, teto de 150 por colagem), tanto no `Room` quanto em
`pnpm cards:deck`. O D1 continua dono do NOME: acerto cujo `oracle_id` não bate é ignorado, e
Scryfall fora do ar/timeout cai na arte padrão com a colagem ainda válida. Junto saiu o buraco que
faltava da I1: **a arte atravessa a rede** — `GET /rooms/:id/art` devolve `customArtPayload`, só a
arte dos decks colados (o catálogo é o mesmo JSON dos dois lados), e o cliente ganhou
`game/artRegistry.ts`, onde `artOf(oracleId, faceIndex, printId?)` prefere a arte por impressão. Isso
usa o `printId` que já existia de ponta a ponta no engine e nunca tinha sido lido pra arte — duas
impressões da mesma carta (as básicas de um export) mostram artes diferentes. Comandante fica por
oracle id (`DeckList.commanders` não tem `printId`). Picker de impressão na UI continua fora: é deck
builder.

**A porta de entrada tem a cara da mesa** — landing, galeria de decks (solo e sala de espera),
entrada online, tela de carregamento e o "VS" da primeira mão usam a mesma linguagem do reskin da
mesa — e o pré-jogo também ("quem começa?" e a mão de abertura em leque com o status de cada assento): Fraunces, moldura dourada, `[data-hue]` por assento e arte do comandante (`art_crop` do
Scryfall, `game/deckGallery.ts`) num palco que muda com o deck em foco (`ui/frontdoor/`). Todo
movimento ambiente obedece à intensidade de efeito das configurações (agora alcançáveis pela landing
também) e a `prefers-reduced-motion`. "Ver deck" abre um visualizador SÓ DE LEITURA (cartas por tipo,
curva, texto) — o deck builder continua sendo da ADR-011. Na sala de espera, a cor de cada assento é a
que ele terá na mesa (mesma conta de `planStart`: bots nos primeiros vazios, assentos compactados).
O fim da partida e os modais de cartas também: `ui/GameOver.tsx` é a tela de vitória/derrota/empate
do ponto de vista do seu assento, com a arte do vencedor e a linha do tempo de quem caiu em que turno
e por quê (`game/gameSummary.ts`; as quedas são coletadas à parte em `useTable.falls`, porque o log
guarda só as últimas linhas, e a arte de quem caiu vem de `useSeatPlates`, que lembra o comandante
depois que a zona de comando esvazia). Busca no grimório, organizar o topo (arrastando), cemitério/
exílio (abas por zona e por assento) e o histórico (agrupado por turno, cor de quem agiu) dividem a
casca `ui/CardSheet.tsx`: herói com a arte do dono, filtro por nome/tipo (`ui/cardFilter.ts`) e a
carta sob o mouse grande ao lado (`frontdoor/CardDetail.tsx`, o mesmo do "Ver deck"). A busca é
quieta até o ponteiro chegar (brilho só na carta apontada, as escolhas numa bandeja ao lado do
confirmar) e organizar o topo virou filas por destino (`ui/arrangeLanes.ts`); carta cuja imagem do
Scryfall ainda não chegou mostra nome e tipo em vez de moldura vazia (`CardBox`).
E o resto da mesa: a barra de cima tem altura fixa e ocupa a largura toda (o combate abre os
sub-passos dentro da faixa de fases, sem cobrir o tabuleiro); abaixo de 1200px a lateral vira gaveta.
Menus da barra são `ui/Popover.tsx` + `ui/Menu.tsx` (um aberto por vez; Conceder pede confirmação),
ajuda/configurações/kit manual são `ui/Dialog.tsx`, e Escape fecha só a camada aberta por último
(`ui/dismissStack.ts`/`useDismiss.ts` — cartas, menus, folhas, gaveta). Toda decisão que não é folha
renderiza no mesmo `ui/DecisionCard.tsx` (tipo, carta de origem com arte, progresso, ação principal
com Enter), seja ancorada na carta, no "Sua vez" ou no modal; `librarySearch`/`arrangeTop` têm
posicionamento próprio `'sheet'` (`promptPlacement.ts`). A stack lista do topo para baixo com quem
controla (cor do assento), tipo, alvos e "resolve primeiro" (`ui/stackView.ts`).

**Dados (M2, metade)** — 32.484 cartas reais em `data/cards.sqlite` com FTS5; 388 scripts instalados,
54 deles escritos à mão, **43 usando `kind: 'mana'`/`kind: 'activated'`** (Llanowar Elves e cia.,
Sol Ring, Thran Dynamo, Birds of Paradise, Command Tower, Arcane Signet, Fellwar Stone, Exotic
Orchard, Reflecting Pool, o ciclo de Myr, Mind Stone e cia., Prodigal Pyromancer, Mogg Fanatic,
Goblin Fireslinger) **e 4 usando X no custo (ADR-025)** — Blaze, Secure the Wastes, Damnable Pact,
Cinder Elemental; sete decks dos amigos (Aragorn, Giada, Prosper, Cloud, Hearthhull, Sephiroth,
Grist) — listas reais, **todas as cartas com script ou atalhos (F6, ADR-035 a ADR-041;
`pnpm cards:coverage` mostra papelão 0 em cada deck)**, scripts por deck em `packages/cards/src/decks/`, com arte por URL do Scryfall;
`apps/desktop/src/game/setup.ts` sorteia o restante pela seed (`shuffleInPlace`) para os bots.
**Fichas também têm arte real agora** (ADR-053): `pnpm cards:tokens` busca no Scryfall só os
`print_id`s curados à mão em `packages/cards/src/tokenArt.ts` (o bulk normal nunca traz fichas) e
`pnpm cards:deck` usa `collectTokenSpecs` para achar toda ficha que os scripts/atalhos de um deck podem
criar e põe a arte dela no bundle pelo mesmo id sintético (`tokenOracleId`) que a ficha carrega em
jogo — zero mudança em `artOf`/`CardBox`.

**A mesa é Commander de verdade agora**: 40 de vida, zona de comando, comandante conjurável. Os decks
vêm de bundles exportados (ADR-011); sem bundle, cai nos fixtures em vez de quebrar.

**Criatura vanilla é a chave do pool scriptado**: texto de oracle vazio = nenhuma habilidade, então
`{ abilities: [] }` é correto por construção. São 328 no banco, e ainda são o corpo dos dois decks.
Script escrito à mão só entra travado contra o texto de oracle (ADR-012) — e, desde agora, também
contra `unsupportedScriptFeatures`, para script ilegal falhar no instalador e não lá na frente, em
`createGame`. O cabeçalho de `scripts.ts` lista o que fica de fora do pool e por quê.

**A mesa é de quatro assentos, e a rede já troca o transporte sem redesenhar nada.** No modo solo os
quatro assentos continuam sendo um humano (`YOU`) e três `LinearBot` via `postMessage` local; no modo
rede, `network.worker.ts`/`networkRelay.ts` falam o mesmo `protocol.ts` com um `Host` de verdade do
outro lado de um WebSocket — trocar bot por pessoa continua sendo só registrar outro `Sink`/assento,
não redesenhar a mesa. A engine nunca soube de 1v1 — `defenders` é lista, `blockersPending` é fila,
`commanderDamage` é por comandante e `skipFirstDraw` distingue `n === 2` (por isso a mão de abertura
na main1 da mesa de quatro tem 8 cartas, não 7).

## Próximas tarefas (ordem sugerida — ver docs/ROADMAP.md)

Ordenação de gatilhos (ADR-018), combate multi-fase (trample/first strike/double strike/menace/
múltiplos bloqueadores, ADR-017), descarte no cleanup (ADR-019), mana de EDH real (ADR-022), mesa de
4 assentos local (ADR-023), fontes de mana computadas por identidade de cor do comandante e terreno
alheio (ADR-024), X no custo de mana (ADR-025), rede com host autoritativo, código completo passos
1-5/5 (V1.2, ADR-026), mágicas modais (ADR-042), rede na internet I1–I4 (ADR-043, ADR-050) e quem
começa/pré-jogo simultâneo (ADR-051) e import de decklist online (V1.4 I1, ADR-054), já ENTREGUES.

1. **Decks dos amigos** (resto da V1.4) — import de decklist por texto ENTREGUE pro online (ADR-054,
   falta só o passo manual de provisionar o D1); falta deck builder sobre FTS5, quando
   `tauri-plugin-sql` entra (ADR-011), e escolha de impressão.
2. **Regras que quatro pessoas notam** (V1.5) — regra das lendas + escolha de zona de comando
   (supersede ADR-009), UI de ações manuais à altura de papelão ser o caminho normal, undo/replay.
3. **O que sobrou do mana** (resto da V1.3) — mana phyrexiano/snow em custo de conjurar
   (`ManaCost.unsupported` continua recusando; híbrido de duas cores ENTREGOU na ADR-035), e fonte cujo custo não é exatamente `{T}` (Signets,
   Lotus Petal), mana filtrado. X no custo já ENTREGOU (ADR-025), assim como fontes computadas por
   identidade de cor do comandante (Command Tower, Arcane Signet) e por terreno alheio (Fellwar Stone,
   Exotic Orchard, Reflecting Pool — ADR-024). Cada uma das que restam precisa da própria ADR; o
   cabeçalho de `scripts.ts` lista o resto.

Playtest humano de V1.2.1 I1–I4 continua em aberto (2+ browsers, Access, e agora também derrubar o
Worker no meio de uma partida — `pnpm edge:deploy` — para confirmar a reconexão de verdade); nenhuma
sessão de código fecha isso sozinha.

Ampliar o pool scriptado deixou de ser caminho crítico (ADR-021): com humano em todo assento, carta
sem script é papelão jogável. Fast-check (determinismo, "fuzzer nunca ilegal", vida nunca sobe sem
evento) continua valendo como teste, não como IA — a dependência ainda não foi instalada.

Pendências conhecidas da mesa:

- **D1 do import de decklist (ADR-054) está provisionado, mas o conteúdo é derivado.**
  `apps/edge/wrangler.toml` já tem o `database_id` real do `CARDS_DB`; quem popula é
  `pnpm cards:sync-d1 --remote` a partir de `data/cards.sqlite`, e isso precisa rodar de novo depois
  de cada `pnpm cards:import`. Sem o binding resolvido, `/claim` com `decklistText` responde
  `unconfigured` e `pnpm edge:dev`/`pnpm edge:deploy` falham.
- **A impressão só chega pela decklist (ADR-055).** Colar um export do Moxfield/Archidekt traz a arte
  escolhida; deck do catálogo e linha sem anotação continuam na impressão padrão do Scryfall. E o
  Scryfall é dependência viva do `/claim` quando há anotação: se ele estiver fora, a colagem funciona
  mas sai com a arte padrão, silenciosamente.
- **LAN saiu do produto.** Decisão do Daniel: `pnpm host`/`scripts/host.ts`/`hostServer.ts` e a aba
  "LAN / colar URL" do `NetworkJoin` continuam no repo (nada foi desmontado) mas não recebem
  trabalho novo — só online e solo. `scripts/host.ts` também nunca usou os bundles reais (sempre
  fixtures), diferente do online.
- **Modo solo continua um humano só.** `BOT_SEATS` põe `LinearBot` em todo assento que não é `YOU`
  quando `mode: 'solo'`; uma mesa com mais de um humano de verdade precisa do modo rede.
- **Rede: seat estático, sem NAT/WebRTC.** Online (I2) espera na sala e só põe LinearBot nos
  vazios na subida — trocar de assento depois de entrar continua não existindo. Reconexão é
  automática (backoff no cliente, deslocamento de assento em vez de "seat already taken" — ADR-050),
  e a partida sobrevive a um deploy do Worker: o storage do DO já persistia `GameState`, faltava só o
  cliente voltar sozinho — validado em playtest. Sem log de ações persistido: se o PRÓPRIO Durable
  Object morrer de vez (não só hibernar/reiniciar), a partida se perde — problema diferente,
  reservado para ADR própria (ADR-026).
- **Mão de oponente ainda é uma linha de cartas viradas.** Com três oponentes isso gasta altura para
  dizer o que a barra já diz em número; um leque compacto precisa resolver o `layoutId` da carta que
  sai da mão para o campo (é o que faz a animação hand→campo funcionar).

- **Feedback só registra com o Worker no ar.** `pnpm dev` puro cai no clipboard; precisa de
  `pnpm edge:dev` junto. Sem `GITHUB_TOKEN`/`GITHUB_REPO` o endpoint responde 501. As quatro fases
  (ADR-044/046/047/048) — código, testes e playtest contra `#relatos`/`develop` de verdade — validadas.
- **Undo é só dentro do turno, e não sobrevive a deploy — a partida em si, desde a ADR-050, sim.**
  `Host.rewind` (ADR-045) usa um anel em memória podado por turno — cruzar para o turno anterior ou
  sobreviver a uma hibernação/deploy do DO fica de fora (o próprio anel fica de fora do snapshot de
  propósito). Replay pelo log de ações + seed continua sem existir, reservado para ADR própria.
- **Sem reorganização manual do campo/mão.** O protótipo de snap grid foi removido: alterava o layout
  responsivo e concorria com o arraste semântico de bloqueadores (ADR-020).
- **Uma impressão por carta, a menos que a lista escolha.** O bulk `oracle_cards` traz a impressão
  padrão do Scryfall, então a arte às vezes é uma reimpressão inesperada (Lightning Bolt sai com arte
  de um set Marvel). Desde a ADR-055, decklist que traz `(SET) número` manda — é assim que o Moxfield
  e o Archidekt exportam. Escolher impressão clicando na UI continua sendo trabalho do deck builder.
- **Decks são os dos amigos.** Aragorn, Giada, Prosper, Cloud, Hearthhull, Sephiroth e Grist —
  listas reais, todas scriptadas ou com atalhos; o que o script não faz aparece em `manualText` na carta.
  Um deck novo começa papelão: `pnpm cards:coverage <deck>` lista o que falta.
- **Fonte de mana que a engine não enxerga não trava mais o cast.** Sol Ring, Thran Dynamo, Birds of
  Paradise e terreno sem tipo básico já pagam custo (ADR-022); Command Tower, Arcane Signet, Fellwar
  Stone, Exotic Orchard e Reflecting Pool também (ADR-024); e todo terreno não-básico dos sete decks
  (ADR-028), menos os que buscam no grimório e Cabal Coffers. Fonte com custo de sacrifício ou híbrido
  (Lotus Petal, Treasure, Fire-Lit Thicket) e quantidade computada continuam sem script automático —
  o humano credita o pip na barra ou produz de uma fonte reconhecida (ADR-049). O planejador não muda.
- **Sete bundles para quatro assentos.** `tableSetup` embaralha `BUNDLES` pela seed e distribui sem
  repetir enquanto houver bundles suficientes (ADR-025) — três ficam de fora naquela partida. Os
  JSON dos amigos entram no git; arte é URL do Scryfall, não JPEG no `dist`.
- **O log do cliente guarda só as últimas 200 linhas.** `flush()` pula a animação mas entrega os
  eventos pulados ao log (`QueueSnapshot.skipped`); numa partida longa o começo cai fora, e o
  histórico chama o que sobrou do primeiro turno visível de "Mais cedo". O que não pode se perder
  (quem caiu, em que turno) é coletado à parte (`useTable.falls`).
- **`ARCHITECTURE.md` diz `state == steps.at(-1).state`; por identidade não é** — a engine emite o
  `pending` seguinte com `ctx.set()`, que avança o estado sem gerar evento. A UI não depende disso;
  `drive.test.ts` documenta o comportamento real.
- **Loop infinito não é CR 729.** Caps duros (pilha, gatilhos, objetos, eventos por `apply`,
  decisões do `drive`) param de crescer e abrem `kind: 'loopBreak'` — empate ou vitória de um
  assento vivo, atalho voluntário só com carga alta (ADR-052). Detectar "o mesmo estado se
  repete" e resolver N cópias continua fora.
