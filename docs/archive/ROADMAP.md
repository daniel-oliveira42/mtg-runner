# Arquivo — roadmap histórico

Narrativa das entregas já feitas. Não é instrução de trabalho. O que falta está em `docs/ROADMAP.md`.

# Roadmap

## Diretriz (ADR-021)

O produto é **uma mesa de Commander para quatro amigos, cada um na sua máquina**. Bot não é feature:
`RandomController` é o fuzzer que prova a engine, `LinearBot` preenche assento vazio quando não há
quatro pessoas. Horde e perfis de bot são V2.

Consequência prática na ordem das coisas: com humano em todo assento, carta sem script continua
jogável como papelão (ADR-004), então **ampliar o pool scriptado deixa de ser caminho crítico** — mas
**mana não era**, porque a engine era o único caminho para pagar custo e não existia `manual.addMana`.
O pool flutuante (ADR-049) é o contorno de geração — o planejador continua o caminho normal.

Os marcos M0–M3 e M5 abaixo ficam com a numeração original: comentários no código e em
`rules/format.ts` citam "M1"/"M4", e reciclar número faria comentário existente mentir.

## V1 — jogar Commander a 4 com os amigos

**Ordem executada, não numérica**: conteúdo interativo (spells reais nos decks jogados) → X no custo →
V1.2 (rede, passos 1-4/5) → o que vier depois. A ordem original planejada era adiar a rede para o
fim (resto da V1.3 → V1.4 → V1.5 → V1.2 por último) — rede não bloqueia validar regra nenhuma, dá pra
jogar contra bot, e a arquitetura (Worker/`postMessage`, ADR-021) já foi desenhada pra trocar de
transporte sem redesenhar nada. Decisão revertida com o Daniel: decisões de nível de engine (como o
host acaba funcionando) podem exigir retrabalho em cima de features solo construídas antes — import
de decklist (V1.4), UI de ações manuais (V1.5) — então a rede foi puxada para adiante em vez de
deixada para o fim.

### Conteúdo interativo: spells reais nos decks jogados — ENTREGUE

A engine e a UI já sabiam lidar com "responder à pilha" (prioridade rigorosa desde o M0, o client já
não auto-passa com a pilha não-vazia — `apps/desktop/src/game/autoPass.ts`; revisto pela ADR-045, que
passou a auto-passar pilha cheia no turno de OUTRO assento e a própria mágica no topo, salvo
segurar prioridade), mas os
dois decks que os bots realmente jogam (`decks/verde-elfos.txt`, `decks/vermelho-pingers.txt`) eram só criaturas e mana
dorks — nunca havia nada pra responder numa partida real. ~~`Giant Growth`/`Titanic Growth` no
mono-verde, `Lightning Bolt`/`Shock`/`Lava Spike` no mono-vermelho~~ ENTREGUE: sete spells já
scriptados (`packages/cards/src/scripts.ts`) agora entram nos decks reais, e o prompt de prioridade
(`usePrompt.tsx`) nomeia o topo da pilha em vez de só dizer "sua vez" quando há algo pra responder.
Duas cartas scriptadas ficaram órfãs nessa entrega — `Murder` e `Glorious Anthem` são preta/branca,
fora das duas cores dos únicos decks buildados — o que motivou o item seguinte.

### X no custo de mana — ENTREGUE (ADR-025)

Sem isso, `Fireball` e companhia eram permanente morto: `parseManaCost` jogava `{X}` no mesmo balde
`unsupported` que híbrido, e mana é a única exceção dura do enforcement híbrido (sem `manual.addMana`
nem pool, não existe contorno manual como existe para efeito sem script). ~~X em custo de mágica e de
habilidade ativada~~ ENTREGUE: `ManaCost.x` separado de `unsupported`, decisão `chooseX` enumerada
antes do alvo (CR 601.2b/602.2b), `withX` dobra o valor escolhido em `generic` no mesmo ponto onde a
taxa de comandante já mexe no custo. Quatro cartas reais (`Blaze`, `Secure the Wastes`, `Damnable
Pact`, `Cinder Elemental`) e dois decks novos para as órfãs da entrega anterior —
`decks/branco-legiao.txt` (Isamaru + Glorious Anthem + Secure the Wastes) e `decks/preto-zumbis.txt`
(Yargle + Murder + Damnable Pact) — mais `decks/feature-kitchen.txt`, que finalmente virou bundle.
Mesa de quatro passou a sortear entre os cinco bundles pela seed em vez de ciclar por módulo
(`apps/desktop/src/game/setup.ts`), então "dois bundles pra quatro assentos" saiu da lista de
pendências conhecidas.

### V1.1 — Mesa de 4 assentos (local) — ENTREGUE (ADR-023)

O layout de quatro tabuleiros era a maior incógnita de UX do projeto; foi prototipado antes da rede,
com bots preenchendo os assentos que ainda não têm gente.

- ~~layout dos quatro campos, mãos e barras de jogador sem sacrificar a leitura do próprio campo~~
  ENTREGUE: oponentes em linha no topo (`.seats--{n}`, carta menor), você embaixo em tamanho cheio;
  a contagem vem da view, então mesa de dois continua desenhando um campo largo
- ~~escolher QUEM atacar~~ ENTREGUE: `attackersPrompt` guarda `Map<ObjectId, Seat>` e o defensor é
  escolhido arrastando a criatura até a barra do oponente / planeswalker (`attackAssign.ts` +
  `AttackArrows`, mesmo idioma dos bloqueadores)
- ~~múltiplos defensores declarando bloqueadores no mesmo combate~~ ENTREGUE de graça: a fila
  `blockersPending` pergunta um assento por vez e a mesa só renderiza o `pending` que é seu
- ~~`apps/desktop/src/game/setup.ts` deixa de ser `HUMAN_SEAT`/`BOT_SEAT` e passa a uma lista de
  assentos com controlador por assento~~ ENTREGUE: `SEATS`/`YOU`/`BOT_SEATS`, um deck por assento
  ciclando os que existem
- ~~indicadores que só existem em mesa cheia: dano de comandante por par (o estado já guarda
  `Record<CardId, number>`), de quem é a vez~~ ENTREGUE: chip por comandante na barra (vermelho em
  21) e `.seat.is-active` no campo de quem está no turno

Ficou pendente daqui, sem bloquear a rede:

- mão de oponente ainda desenhada como cartas viradas para baixo — gasta uma linha de altura por
  oponente para dizer o que a barra já diz em número; trocar por um leque compacto exige resolver o
  `layoutId` da carta que sai da mão para o campo
- quem tem prioridade aparece só como chip na própria barra; em mesa cheia isso pede indicador mais forte

### V1.2 — Rede: host autoritativo — ENTREGUE (ADR-026; LAN removida na ADR-056)

Um amigo hospeda a engine; os outros entram como clientes. A fronteira do Worker já tem a forma da
fronteira de rede (ADR-001/ADR-021) — o trabalho é trocar o transporte, não a arquitetura.

- ~~extrair `apps/desktop/src/game/protocol.ts` de `postMessage` para um transporte abstrato (Worker
  local e rede implementam a mesma interface)~~ ENTREGUE: `Host` (`host.ts`) projeta por `Sink`,
  `hostServer.ts` embrulha um WebSocket real num processo Node separado (`pnpm host`),
  `networkRelay.ts`/`network.worker.ts` são o espelho do lado do browser
- ~~host resolve decks e regras; cliente só manda `Action` e recebe os `ViewStep[]` da própria
  projeção — `project(state, seat)` vira fronteira de segurança, não só higiene~~ ENTREGUE: seat vem
  da URL de conexão (`?seat=<n>`), toda mensagem é validada contra o assento que a conexão
  reivindicou
- ~~`pending` completo só para o assento decisor deixa de ser detalhe e vira requisito~~ ENTREGUE, de
  graça — `Host.run()` reusa `project()`'s própria redução de `pending` por assento/god, a mesma que
  já existia para a mesa local
- ~~lobby mínimo: criar mesa, entrar, escolher assento, começar~~ ENTREGUE: `Lobby.tsx` (jogar sozinho
  vs. conectar numa rede) + `NetworkJoin.tsx` (endereço + assento); "jogar sozinho" continua 100%
  offline, sem host, LinearBots preenchendo os assentos vazios
- ~~reconexão e ressincronização pelo log de ações + seed, em vez de dump de estado~~ ENTREGUE de
  outra forma que a original prevista, com o Daniel: dump da projeção ao vivo, não replay do log —
  o processo do host mantém `GameState` inteiro em memória entre uma ação e outra, então
  `Host.connect()` já dava conta de uma reconexão sem mudar nada; o que faltava era o cliente avisar
  quando cai (`FromWorker: {type:'disconnected', reason}`, distinto de `'error'`) e lembrar o último
  host+assento para reconectar rápido. Sempre manual, nunca retry automático. Log de ações persistido
  fica para o dia em que o PRÓPRIO processo do host precisar sobreviver a uma queda — problema
  diferente, mais raro, com ADR própria quando entrar (ver ADR-026)
- ~~passo 5: teste de isolamento multi-cliente pelo transporte de verdade~~ ENTREGUE: 4 assentos
  conectados como clientes, cada um decidido por um `LinearBot` do lado do CLIENTE (não bot do
  `Host`), forçando toda decisão de uma partida real (mulligan a combate) a ir e voltar pelo
  transporte, verificando em toda mensagem que mão alheia continua oculta e `pending` completo só
  chega pro assento decisor — não só na primeira view, mas ao longo do jogo inteiro
- **LAN removida (ADR-056).** V1.2 provou o desenho (`Host` transporte-agnóstico, `hostServer.ts`
  como listener Node à parte, `pnpm host`) rodando na Wi-Fi de casa — mas nunca chegou a ser
  playtestada com os amigos em 2+ máquinas, e com V1.2.1 (abaixo) validada, manter dois listeners
  (LAN + `Room`) parseando a mesma mensagem de assento de dois jeitos deixou de valer a pena. O
  parsing virou `routeSeatMessage` (`packages/host/src/route.ts`), usado só por `room.ts`; o teste de
  isolamento do passo 5 passou a rodar sobre um transporte em memória
  (`apps/desktop/test/support/memoryTransport.ts`, ainda round-tripping cada mensagem por
  `JSON.stringify`/`parse`) em vez de um socket TCP real. V1.2 fecha por completo aqui — o
  caso de uso que faltava (jogar sem depender da Cloudflare) é coberto pelo modo solo mais o fato de
  o online já custar US$0 no Free.

### V1.2.1 — Rede na internet (ADR-043)

Autoridade num Durable Object na Cloudflare (Workers Free + hibernação); Access no hostname
(OTP + whitelist); token por assento; cliente com `VITE_EDGE_URL`. Critérios de entrega numerados
(uma I por sessão de código):

| Iteração | Status | Entrega | Critério “amigos jogam” |
|---|---|---|---|
| **I1 — jogável a US$0** | ENTREGUE | `packages/host`; `apps/edge` (Worker Free + DO `Room`); Access hostname; tokens; `wss`; `NetworkJoin` Online; snapshot/persistência; bundles Commander | PIN Access → criar sala → 4 links → mesa Commander; $0 (Free) |
| **I2 — sala de espera** | ENTREGUE | UI: criar sala, copiar convites, assentos ocupados visíveis, bots só nos vazios na subida da sala | Menos fricção que colar 4 links crus |
| **I3 — endurecer** | ENTREGUE | TTL agressivo documentado (~6 h já no DO); rate limit `POST /rooms` (5/15 min); logs sem vazar mão; opcional validar JWT Access no Worker | Abuse/scrape mitigado |
| **I4 — sobrevivência / folga** | ENTREGUE | Partida sobrevive a *deploy* mid-game (reconexão automática + snapshot que a ADR-043 já gravava, ADR-050); Workers Paid (~US$5) **só** se quotas Free apertarem | Partida longa estável |

- ~~I1 código: DO `Room`, `packages/host`, Access+token, NetworkJoin, alias Vite `@mtg-runner/host`~~ ENTREGUE
- ~~I2 código: sala de espera (`phase: lobby` até `POST /start`); um convite (`?room=&lobby=`); ocupação por WebSocket de lobby (sem poll HTTP); LinearBot só nos vazios na subida~~ ENTREGUE
- ~~I3 código: rate limit `POST /rooms` (Limiter DO, 5/15 min por e-mail Access ou IP); logs estruturados sem mão/`pending`/token; JWT Access opcional (`ACCESS_TEAM_DOMAIN` + `ACCESS_AUD`); TTL ~6 h documentado~~ ENTREGUE
- ~~I4 código: reconexão automática com backoff no cliente (`networkRelay.ts`); deslocamento de assento em vez de 409 (`room.ts`, código `4409` terminal no cliente); heartbeat via `setWebSocketAutoResponse` sem acordar o isolate; `HostSnapshot` medido (~534 KiB/30 turnos, bem dentro do limite real de 2 MiB do backend SQLite do DO — ADR-050)~~ ENTREGUE
- ~~playtest real com Access + `.env.local` `VITE_EDGE_URL` + 2+ browsers/amigos, cobrindo I1–I4
  juntas: criar sala, jogar, e no meio da partida rodar `pnpm edge:deploy` para confirmar que os dois
  lados voltam sozinhos com o jogo intacto~~ VALIDADO — V1.2.1 fecha por completo
- **próxima sessão de código:** V1.4 ou V1.5 (ver abaixo)

Fora de V1.2.1 (não misturar): WebRTC/voz, Tunnel/`cloudflared`, Containers, identidade por conta além do Access.

### V1.3 — Mana de EDH real — ENTREGUE, menos híbrido (ADR-022, ADR-025)

Era o bloqueio duro: sem isso, toda fonte de mana que não é terreno básico é um permanente morto na
mão do amigo. O pool flutuante (ADR-049) passou a ser o contorno de geração; o planejador continua
o caminho normal.

- ~~mais de um mana por ativação (Sol Ring)~~ ENTREGUE: `ManaYield { amount, types }` separa
  quantidade de opção de tipo, e `validateScriptForM0` virou `unsupportedScriptFeatures`
- ~~`{C}` incolor~~ ENTREGUE: `ManaType = Color | 'C'`, `ManaCost.pips` indexado por `ManaType`
- ~~"uma cor qualquer" (Command Tower, Birds of Paradise)~~ ENTREGUE: `ManaSource.mana` é
  `ManaType[][]` (um item por mana, cada um com as opções daquele mana) e o pagamento emparelha pip
  contra mana individual; escolher a cor NÃO é decisão do controlador, é o emparelhamento
- ~~terreno sem tipo básico que só produz por habilidade~~ ENTREGUE: `manaSources` passou a ler
  habilidade de mana também em terreno, num caminho único (`tapYield`) para terreno e não-terreno
- ~~"uma fonte, um mana" no trio `manaSources`/`planPayment`/`paysCost`~~ ENTREGUE: `paysCost` troca
  "tamanho igual ao custo" por MINIMALIDADE do conjunto de fontes, e `planPayment` compara uma ordem
  cautelosa (terreno antes de criatura) com uma eficiente (fonte grande antes) e escolhe o melhor plano
- ~~custos com X no pagamento (em aberto desde o M1)~~ ENTREGUE (ADR-025): `ManaCost.x` separado de
  `unsupported`, decisão `chooseX` enumerada antes do alvo (CR 601.2b/602.2b), `withX` dobra em
  `generic` nos mesmos pontos onde a taxa de comandante já mexe no custo. Mana híbrido/phyrexiano/snow
  em custo de conjurar continuam recusados (`unsupported`) — nunca foi `unsupportedScriptFeatures` quem
  recusava X, correção de texto que a própria ADR-025 documenta.
- ~~terrenos dos decks dos amigos~~ ENTREGUE (ADR-028): `entersTapped` (checkland, battleland,
  slowland) e `enterUntapped` (shock paga vida, snarl revela), habilidade de mana com `sideEffect`
  (painland, Spire) e `requires` (tainted), custo genérico como dívida do mesmo pagamento (filter de
  `{1}`, Signets), `manualText` para o resto do texto. Todo terreno dos sete decks gera mana, exceto os
  que buscam no grimório (ADR-030) e Cabal Coffers (quantidade computada)
- fonte com custo de sacrifício ou híbrido (Lotus Petal, Treasure, Fire-Lit Thicket) e quantidade
  computada de mana (Cabal Coffers, Nykthos) — `packages/cards/src/lands.ts` e o cabeçalho de
  `scripts.ts` listam o que ficou de fora e por quê. **Geração de papelão** (ADR-049): o humano
  credita o pip na barra (`manual.addMana`) ou produz de uma fonte reconhecida
  (`manual.produceMana`); o feitiço acende quando pool + fontes cobrem. O script automático dessas
  fontes continua fora.
- Command Tower/Arcane Signet dependem de identidade de cor do comandante, que o schema não modela;
  Fellwar Stone/Exotic Orchard dependem dos terrenos dos outros jogadores

### V1.4 — Decks dos amigos

Hoje o picker lista os sete decks dos amigos (Aragorn, Giada, Prosper, Cloud, Hearthhull,
Sephiroth, Grist) e `tableSetup` embaralha o restante pela seed para os bots (modo solo — continua
assim, sem host algum). Trocar de lista dos bundles commitados ainda é editar `decks/*.txt` e rodar
`pnpm cards:deck`.

- ~~import de decklist por texto, resolvida contra o banco do host~~ ENTREGUE (ADR-054) — **só
  online**: `pnpm host`/LAN saiu do produto (decisão do Daniel) e solo não tem host nenhum
  (ADR-011). O host é o Durable Object `Room`, resolvendo contra D1 (`apps/edge/schema.sql`,
  populado por `pnpm cards:sync-d1` a partir de `data/cards.sqlite`) — o passo manual único
  (`wrangler d1 create` + `database_id` real em `apps/edge/wrangler.toml`) JÁ FOI FEITO.
- ~~quatro decks por mesa, um por assento, em vez de dois bundles fixos~~ ENTREGUE **no online**
  desde a ADR-043/I2 (cada assento escolhe um bundle na sala de espera) — a ADR-054 usa o mesmo
  mecanismo pra decklist colada, sem desenhar escolha por assento de novo
- deck builder sobre FTS5 — é a feature que de fato precisa de consulta viva, e é quando
  `tauri-plugin-sql` entra (ADR-011) — segue reservada pro app Tauri, não pro D1 da ADR-054
- ~~escolha de impressão~~ ENTREGUE (ADR-055) — a decklist colada escolhe: a anotação `(SET) número`
  dos exports do Moxfield/Archidekt deixou de ser descartada e resolve a arte ao vivo no
  `/cards/collection` do Scryfall, com o D1 continuando dono do nome e queda pra arte padrão quando
  o Scryfall não responde. Junto veio o buraco que faltava da I1: **a arte atravessa a rede**
  (`GET /rooms/:id/art` só com a arte dos decks colados) — antes disso deck colado jogava sem arte
  nenhuma. Vale pros bundles também (`pnpm cards:deck` honra a anotação). Fora: picker de impressão
  na UI, que é deck builder

### V1.5 — Regras que quatro pessoas notam

- regra das lendas; escolha da zona de comando (`kind: 'commanderZone'`, supersede ADR-009) — com
  quatro decks na mesa, lendas colidem de verdade
- ~~UI de ações manuais boa o bastante para papelão ser confortável~~ ENTREGUE (ADR-027): `manual.counter`
  tira um item da pilha sem ETB; `resolveUnscripted` para a mesa até o controlador apertar "feito";
  menu na carta (clique direito) + inspector; overlay de cemitério/exílio; `doesntUntap` honrado no
  untap; attach visual; `fromZone: 'exile'|'graveyard'`; mill/draw; paleta Treasure/Inseto/Zumbi;
  auto-pass estilo Arena (paradas de fase / passar o turno / controle total — não Instant na mão). Treasure é ficha scriptada (`{T}` any
  color) — sacrifício continua papelão. Sem attach de regra (SBA de aura) e sem lealdade de PW.
- ~~kit manual estilo EDHPlay~~ ENTREGUE (ADR-029): buscar no grimório e olhar o topo como decisões
  enumeradas (`librarySearch`/`arrangeTop`, cartas só para quem decide), embaralhar, revelar topo/mão,
  veneno/energia/experiência, monarca/iniciativa, dado pelo RNG, ficha cópia, exílio face para baixo,
  "pode jogar" para outro jogador, desvirar tudo, combate extra, emblemas
- ~~loops infinitos na pilha / fichas / decisões: caps duros e `kind: 'loopBreak'` (empate ou
  vitória declarada — ADR-052)~~ ENTREGUE. CR 729 (detectar repetição de estado e atalhar N
  iterações) continua fora
- log de partida legível por todos — é o que torna o enforcement híbrido auditável entre amigos
- ~~undo pelos estados retidos~~ ENTREGUE em parte (ADR-045): `Host.rewind` volta a fita dentro do
  turno corrente (anel de histórico em memória, unilateral, Ctrl+Z mira a última decisão do próprio
  assento). Faltou: cruzar turno, e sobreviver a deploy/hibernação do DO (mesma fronteira da I4).
  Replay pelo log de ações + seed continua em aberto, reservado para ADR própria (ADR-026).

### V1.6 — Feedback e integração dos jogadores (ADR-044) — ENTREGUE

O relato deixou de ser mensagem no chat do Discord e virou registro com estado. Quatro fases, todas
entregues e validadas em playtest contra `#relatos`/`develop` de verdade.

- ~~**Fase 1 — o relato vai pro lugar certo.**~~ ENTREGUE (ADR-044): `POST /feedback` no edge
  Worker abre issue no GitHub (labels `tipo:*` + `via:mesa`, diagnóstico em `<details>`) e espelha
  numa thread do canal Forum `#relatos`; o modal mostra "registrado como #N" com link. Morreu o
  proxy aberto `__discord_webhook`; `__APP_VERSION__` passou a vir do build.
- ~~**Fase 2 — o caminho de volta.**~~ ENTREGUE (ADR-046): job `announce` no `ci.yml`, depois do
  deploy verde em `develop`, roda `scripts/announce-release.ts`, que chama `POST /release` no edge
  Worker (`apps/edge/src/release.ts`) — posta as notas em `#novidades`; para cada issue `via:mesa`
  fechada desde o último anúncio, comenta na thread, troca a tag pra `corrigido` (`DISCORD_TAG_
  FIXED`) e menciona quem relatou via `DISCORD_REPORTER_IDS` (mapa `nome → id do Discord`, opcional)
  — e escreve/comita `apps/desktop/public/changelog.json`, cujo próprio push é o que faz o Pages
  reconstruir o bundle com a entrada nova. O app compara `/changelog.json` contra
  `localStorage` e abre o modal "novidades" (`ui/Changelog.tsx`) só com o que ainda não foi visto.
  `[skip announce]` no commit do changelog evita que o push se autodispare.
- ~~**Fase 3 — votação vira prioridade.**~~ ENTREGUE (ADR-047): `reactStarter`
  (`apps/edge/src/votes.ts`) reage 👍 na mensagem inicial de cada thread assim que `fileFeedback`
  (ADR-044) a cria — votar é um clique, sem conta nova. Um Cron Trigger no mesmo Worker
  (`[triggers] crons` no `wrangler.toml`, `scheduled()` em `index.ts`, a cada 30 min — mesmo
  raciocínio "bot sem processo" da ADR-044) chama `tallyVotes`: soma `reactions[].count` (descontando
  a própria reação do bot) de cada relato aberto, escreve `votos:N` na issue só quando muda (sem
  `votos:0` permanente), e mantém um POST fixado (flag `PINNED`, já que um canal Forum não aceita
  mensagem solta) em `#relatos` com o ranking — achado de novo a cada corrida por nome entre as
  threads ativas da guild, sem armazenamento novo.
- ~~**Fase 4 — notas em linguagem de jogador.**~~ ENTREGUE (ADR-048): `classifyNotes`
  (`scripts/announce-release.ts`) só deixa passar `feat:`/`fix:` pro changelog/Discord — vira
  "Novidades"/"Correções", em tópicos (sentence case, sem emoji), nos dois lugares que liam a mesma
  lista crua de subject lines (`#novidades` e o modal "novidades" do app); qualquer outro tipo de
  commit (chore/refactor/docs/style/test/ci/build) é interno e nunca aparece. Deploy sem `feat:`/`fix:`
  não anuncia nada (antes, um `refactor:` isolado já disparava post). O link de compare do GitHub
  saiu da mensagem do Discord (continua no botão "ver diff" do app); cada anúncio incrementa o patch
  a partir do próprio changelog e a versão exibida perde o sufixo do commit
  (`0.0.2+de43643` → `v0.0.2`). Nova regra em `CLAUDE.md`: subject de `feat:`/`fix:`
  é texto pro jogador, curto, em português, sentence case, sem emoji, sem nome de componente nem ADR.
- ~~playtest real: o cron contra um `#relatos` de verdade, "Gerenciar tópicos" concedido ao bot (pin)
  e o fórum aceitando post sem tag (item 6 da ADR-047)~~ VALIDADO.

## V2 — IA (adiado)

Nada aqui está no caminho crítico de jogar com os amigos.

- `LinearBot` com perfis por deck (política de "quem atacar" em mesa de 4, avaliação de trocas)
- overlay Horde (`rules/format.ts` descreve as regras) + `HordeController`
- (opcional) busca rasa em fork de estado para combate

Continua valendo desde já, porque é teste e não IA: o fuzzer (`RandomController`) responde a todo
`DecisionRequest.kind` novo, e `pnpm sim` continua sendo a maneira mais barata de rodar partidas
inteiras sem abrir a mesa.

---

## Histórico

### M0 — scaffold + engine jogável (ENTREGUE)
Monorepo, contratos, engine para decks lineares, bots, fuzzer, conversor Scryfall, contratos do app.

### M1 — engine completa para o pool dos bots
- ~~mulligan (`kind: 'mulligan'` + `kind: 'bottom'`, sequencial por assento — ADR-013)~~ ENTREGUE
- ~~habilidades ativadas (custo: mana/tap/sacrifício) — ADR-014~~ ENTREGUE. Fontes de mana ficaram
  restritas a 1 mana por ativação (Llanowar Elves); rochas de mais de um mana (Sol Ring) saíram na
  V1.3 (ADR-022).
- ~~pagamento de mana: planejador que evita tapar dork com terreno disponível, `pay.prefer` para
  reservar fonte, `pay.confirmCreatures` + decisão `payment` para confirmar antes de tapar dork não
  reservado, `paysCost` com validação de cores — ADR-015~~ ENTREGUE
- ~~gatilhos com alvo (`pending: 'targets'` reaproveitado; `GameState.triggerQueue` drena um de cada vez em `requestPriority`, `validateScriptForM0` passa a aceitar — ADR-016)~~ ENTREGUE
- ~~ordenação de gatilhos (`kind: 'order'`; `GameState.triggerBatches` — supersede parte da ADR-016 —
  ADR-018)~~ ENTREGUE
- ~~descarte no cleanup (`kind: 'discard'`, só o assento ativo — CR 514.1 — ADR-019)~~ ENTREGUE
- ~~combate: trample, first/double strike, menace, múltiplos bloqueadores por atacante — ADR-017~~
  ENTREGUE. Planeswalkers como alvo de dano ficou de fora (exige modelar lealdade do zero — ADR
  futura).
- regra das lendas; escolha da zona de comando (supersede ADR-009) — movido para V1.5
- custos com X e híbridos no `autoPay` — movido para V1.3, e é o que sobrou dela
- fast-check: propriedades (determinismo, "fuzzer nunca ilegal", vida nunca sobe sem evento)

### M2 — dados
- `packages/cards/src/import.ts` real: stream-json + node:sqlite (ou better-sqlite3), transações em lote
- ~~cache de imagens sob demanda com respeito ao rate limit do Scryfall~~ ENTREGUE como URL no
  bundle + `<img loading="lazy">` no CDN (ADR-011); o exportador não baixa JPEG.
- ~~carregar scripts do banco (`scripts` table) e anexar em `CardDefinition.faces[i].script`~~ ENTREGUE
- primeiras ~50 cartas reais scriptadas, cada uma com teste — 30 escritas à mão, 23 delas com
  `kind: 'mana'`/`kind: 'activated'`, mais 328 vanilla em massa. **Rebaixado pela ADR-021**: ampliar
  o pool era caminho crítico quando o bot precisava jogar as cartas; com humano em todo assento,
  carta sem script é papelão jogável. O que restou de crítico aqui virou V1.3 (mana), porque mana a
  engine cobra e o humano não tem como pagar à mão.

### M3 — app
- ~~scaffold Tauri 2 + Vite + React (`apps/desktop/README.md`); Worker + `AnimationQueue`~~ ENTREGUE
- ~~mesa para 2 assentos~~ ENTREGUE; ~~mesa para 4 virou V1.1~~ e saiu lá (ADR-023)
- ~~prompts de decisão em cima das opções enumeradas; god view como painel de depuração~~ ENTREGUE
- ~~clareza visual do combate: highlight persistente dos atacantes, declaração de bloqueadores por
  seta e confirmação antes de enviar `Choice.blockers`~~ ENTREGUE
- organização manual de mão/campo: adiada; o protótipo de snap grid foi removido por conflitar com o
  layout responsivo e com o gesto semântico de bloqueio
- deck builder sobre FTS5; import de decklist (texto) — virou V1.4
- undo pelos estados retidos; replay pelo log de ações + seed — virou V1.5

### M4 — IA
Virou V2 (ADR-021).

### M5 — polish
- VFX PixiJS, som (Howler), animações por tipo de evento, temas de mesa
- Electron como plano B se a WebView do Tauri decepcionar em algum OS
