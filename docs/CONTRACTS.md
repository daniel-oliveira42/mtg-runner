# Contratos

O que não pode quebrar. O porquê longo de cada número de ADR está em `docs/archive/adr/ADR-NNN.md`, um arquivo por ADR (índice em `docs/archive/DECISIONS.md`) — abra só o ADR citado se o motivo histórico importar. Mudança de contrato atualiza este arquivo.

## Produto

Mesa de Commander no **browser** (Vite em `apps/desktop`, nome legado; publicado no Cloudflare Pages) com autoridade online num Durable Object `Room`. Não há app nativo: Tauri, Electron e `tauri-plugin-sql` estão fora. SQLite (`data/cards.sqlite`, FTS5) é pipeline Node (`pnpm cards:*`), nunca runtime do cliente. O cliente joga bundles JSON; decklist colada no online resolve nome no D1.

IA não é pilar. `RandomController` é o fuzzer; `LinearBot` preenche assento vazio. Horde e perfil de bot por deck são V2.

## `apply`

```ts
apply(state, action) → { steps: { event, state }[], state, pending, error? }
```

- Um estado por evento (Immer). A UI renderiza `steps[i].state` enquanto anima `steps[i].event`. Nunca o estado final antes da fila drenar.
- Enquanto o jogo corre, a engine espera escolhas entre opções enumeradas. Controlador (humano ou bot) escolhe; não calcula legalidade.
- Pré-jogo (quem começa, mulligan): `GameState.open` guarda um pedido por assento ainda decidindo, e `pending` espelha `open[0]`. `dispatch` valida contra `open`, então qualquer assento responde sem esperar a vez dos outros. Fora do pré-jogo, `open` está vazio no jogo automatizado; na mesa ele guarda as sessões de grimório (abaixo).
- Ação inválida → `error`, estado intacto.
- No modo mesa (`play: 'table'`), fora do pré-jogo, nada é pedido além das sessões de biblioteca abertas à mão (`librarySearch`/`arrangeTop`). Elas ficam em `GameState.open`, no máximo uma por assento e várias ao mesmo tempo, com `pending` espelhando `open[0]` como no pré-jogo (e `null` quando ninguém olha). Uma sessão não suspende nada (`suspended` só existe no automatizado), e nem `manual.setStep`, nem `manual.passTurn`, nem o gesto de outro assento a fecham. Depois de cada gesto, a sessão cujas cartas mudaram é pedida de novo com id novo; a que não mudou mantém o id. Quem sai da partida perde a própria sessão. A sessão pode ser sobre o grimório de outro jogador: `manual.searchLibrary`, `manual.lookTop` e `manual.lookLibrary` aceitam `player?` (padrão: o autor), recusam jogador inexistente (`no such player`) ou que saiu (`that player has left the game`) e dão `player ≠ seat` na decisão. Só quem olha vê as cartas e responde pela folha (`manual.moveCard` sobre elas continua do dono, que não as vê). O que sai vai para a zona do dono — mão, cemitério, exílio — e para o campo sob o controle de quem olha; embaralhar e topo/fundo valem no grimório olhado. A carta que vai para a mão do dono ganha, no mesmo passo que fecha a sessão, um reveal só para quem olhou, que o `cardMoved` desfaz: o movimento leva o `cardId` a quem olhou e ao dono, e a mais ninguém. Quando o dono sai da partida, a sessão sobre o grimório dele fecha. A mesa joga com `manual.*`, sem esperar escolha. A busca à mão (`librarySearch` sem `origin: 'effect'`) aceita `{ kind: 'cancel' }`, como o olhar o topo: fecha com `libraryClosed { cancelled: true }`, sem tirar nada nem embaralhar. Os destinos da busca incluem `bottom`; as cartas para `top` e `bottom` são postas depois do embaralhar, num `libraryArranged { top, bottom }`. Busca pedida por efeito continua sem cancelar.

Decisão nova é um `DecisionRequest.kind` com opções enumeradas, nunca um callback.

## Identidades

Contadores inteiros em `state.counters`. Nunca UUID.

| id | estável | uso |
|---|---|---|
| `PrintId` | impressão | arte |
| `OracleId` | regras, por face | script |
| `CardId` | a partida | `layoutId`, comandante, undo |
| `ObjectId` | uma zona (CR 400.7) | alvos |

Ficha (token) tem `OracleId` sintético tirado da spec inteira (`tokenOracleId`): nome, P/T, tipos, subtipos e cores legíveis, e palavras-chave, supertipos e script num hash curto. Duas fichas só dividem a definição quando a spec é igual; cópia (`copyOf`) leva também a carta copiada. A arte curada fica sob `tokenArtId` (nome e P/T, o começo do id), e o cliente cai nela a partir do id completo (`tokenArtIdOf`).

RNG só via `state.rng`.

## Modos de jogo

`GameConfig.play` decide a partida inteira e fica em `GameState.play` e na projeção. Nenhuma ação muda o modo no meio do jogo. Online, o modo e quem começa são da sala: o criador manda os dois no `POST /rooms` (`{ play, firstPlayer }`, repassados ao `/init`), qualquer assento sentado os troca pelo `/claim` e o payload da sala os mostra a todos. O `/start` usa os da sala; um corpo que ainda os nomeie (cliente antigo) vence, como antes. Daí seguem por `roomConfig`.

- **`'scripted'`:** é o padrão, e omitir o campo dá o mesmo jogo. É o jogo descrito em "Papelão e mana" abaixo. Exige pelo menos dois jogadores e aceita bot.
- **`'table'`:** é a mesa à mão, no estilo EDHPlay.
  - Todo assento precisa de `manualAllowed`, então `createGame` recusa bot, e a sala recusa `botCount > 0` e `awayAct 'bot'`. Online são pelo menos duas pessoas.
  - Com um jogador só, é o **Goldfish**: local, sem sala e sem Durable Object.
  - A engine guarda e transmite as zonas, virar, vida, marcadores, dados, revelações, o grimório, o comandante na zona de comando, de quem é o turno e um marcador de fase.
  - O marcador (`turn.step`) vai de `untap` a `end`, com o combate guardado como `beginCombat`. `manual.setStep` só move o marcador.
  - `manual.passTurn` entrega o turno ao próximo assento vivo. O número sobe, o round fecha pela mesma regra de sempre e o marcador volta a `untap`. No Goldfish o turno fica com o mesmo assento.
  - `manual.startTurn` ("Começar turno") é do assento ativo e só antes de `main1` (`untap`, `upkeep` ou `draw`). Num passo só, e portanto num Ctrl+Z, desvira as permanentes que ele controla, menos as com `doesntUntap` (marcador de atordoamento sai no lugar de desvirar), compra 1 (menos no turno 1 quando o formato pula a primeira compra), vai para `main1` e emite por último `turnStarted { seat, untapped, drew }`. O relato faz disso uma linha só, com a compra dentro. Nunca acontece sozinho.
  - Passar o turno também expira o que vale "até o fim do turno" (revelação, modificador) e zera os contadores `mana:*`. Mais nada acontece: ninguém desvira, compra ou descarta, e o dano marcado fica.
  - Só o ativo move a fase e passa o turno. Quando o ativo concede, a engine passa o turno dele. Quando ele está ausente online, `awayAct 'pass'` passa o turno no lugar dele.
  - Em `'table'` a engine **não** tem:
    - prioridade nem `priorityOptions`;
    - prompt de alvo, modo ou gatilho;
    - `fireTriggers`;
    - pilha que resolve sozinha nem `unscriptedResolved`;
    - dano de combate;
    - SBA. Vida, veneno, dano de comandante, toughness e regra das lendas não tiram nada de jogo. A partida acaba quando sobra um assento, ou nenhum no Goldfish, e só `concede` elimina. `{ type: 'concede', seat, away: true }` é a mesa tirando um ausente (o `awayAct 'concede'` do host): o `playerLost` sai com `reason: 'away'` em vez de `'concede'`.
  - O campo `script` é ignorado inteiro:
    - `createGame` não valida script;
    - a carta entra como impressa, sem entrar virada, sem marcadores e sem lealdade;
    - o P/T não soma estático scriptado;
    - `scripted` é `false` na view.
  - Ficam recusados, com `error` e o estado intacto:
    - `cast`, `activate` e `playLand`, porque não há `pending` para decidir;
    - `manual.addMana` e `manual.produceMana`;
    - `manual.addCombat`, `manual.grantPlay` e `declareLoop`.
  - Cada assento mexe só no próprio lado, como no EDHPlay. A carta é de quem a controla no campo ou na pilha, e do dono em qualquer outra zona (`handlerOf`). Gesto em carta de outro assento é recusado com `error` e o estado intacto: mover, virar, marcadores, P/T, modificadores, transformar, dar controle, anexar ela a algo e revelar. Em `moveCards` a carta alheia cai em `failed` e as outras seguem; numa macro, recusa a macro inteira. Também são recusados `untapAll`, `mill`, `draw` e `shuffle` com `player` de outro assento, e `manual.counter` num item da pilha que outro controla.
    - A carta alheia se alcança pelas suas: anexar a sua nela (`manual.attach` com `to` alheio), dar o controle da sua (`manual.setController`), copiá-la como ficha sua (`manual.copyToken`) e apontar setas. Quem recebe o controle passa a mexer na carta, e o dono deixa de mexer até recebê-la de volta.
    - Continuam abertos vida, contadores de jogador, dano de comandante, designações, ordem da pilha e fichas criadas para outro controlador.
    - No modo `'scripted'` nada disso vale: os bots não executam papelão, então o humano alcança toda carta que vê.
  - A pilha é gesto: `manual.moveCard` para `'stack'` empilha um item opaco, e tirar a carta de lá não resolve nada. `manual.reorderStack { stackId, position }` move um item para a posição contada do topo (0 = topo), emite `stackReordered` e não resolve nada; é recusado em `'scripted'`. Em `'scripted'` mover para a pilha ou tirar dela continua recusado ([ADR-027](archive/adr/ADR-027.md)).
  - Item de texto na pilha: `manual.stackNote { text, sourceObjectId? }` põe no topo um `StackItem` com `kind: 'note'`, `name` = o texto (aparado, 1 a 200 caracteres), `controller` = o autor, `cardId: null` e `objectId` = a carta de origem, se houver. A origem só precisa ser uma carta que o autor vê (de qualquer assento e zona; a virada no campo vale); ela não é mexida e pode mudar de zona depois sem levar a nota. A nota é opaca: nunca resolve, e a projeção não mostra a origem pelo item (`spell: null`); o cliente acha a origem nos objetos que o assento já vê, então carta oculta ou virada alheia não ganha nome. Emite `stackNoteAdded { seat, stackId, text, sourceObjectId }`. Reordena por `reorderStack` como os outros itens; sai por `manual.counter` (só quem a pôs), que para nota emite `stackNoteRemoved { seat, stackId, text }` e não move carta. Tirar a carta de origem da pilha (`moveCard`, `returnCommander`) não tira a nota. Recusado em `'scripted'`.
  - `manual.reorderPermanents { objectIds, before }` arruma o próprio campo: os objetos (uma carta ou uma pilha de cópias, na ordem dada) vão logo antes de `before` (`null` = fim). Só permanentes que `seat` controla, e `before` também. É só exibição: grava `GameState.boardOrder`, `project` desenha `battlefield` nessa ordem (`displayOrder`: ids guardados que ainda estão lá, depois os outros por timestamp, então quem entra depois vai para o fim) e toda regra continua lendo `state.battlefield`. Emite `permanentsReordered`, vale nos dois modos e não entra no log.
  - O dano de comandante é ajustado à mão com `manual.adjustCommanderDamage { player, commander, delta, life? }`. É contado por comandante e nunca fica abaixo de 0. Com `life` (padrão `true`) a vida anda junto, `-delta` do que o dano realmente mudou, na mesma ação: `commanderDamageChanged` sai com `life { before, after }` e um `lifeChanged` manual logo depois. `life: false` só mexe no dano. Chegar a 21 não elimina.
  - Comandante (CR 903.8, 903.9a): na mesa manual o comandante não volta sozinho para a zona de comando. Seu próprio comandante saindo da zona de comando para a pilha ou o campo por `manual.moveCard` (ou `moveCards`) soma 1 em `commanderCasts`, por comandante, na mesma ação: depois do `cardMoved` sai `commanderCastsChanged { reason: 'leftCommandZone' }`, e um desfazer leva a taxa junto. Mover o comandante de outro assento é recusado, como qualquer carta alheia. `manual.returnCommander { cardId }` manda seu comandante, de qualquer zona menos a de comando, de volta para ela (`cardMoved` com `reason: 'commanderReturn'`), sem taxa; acha a carta pelo `CardId`, então alcança a que está no seu grimório sem você vê-la. A UI pergunta ao dono quando o comandante cai no cemitério, no exílio, na mão ou no grimório; nada é automático.
  - Para acompanhar a mana, há os contadores `mana:W/U/B/R/G/C` por jogador, movidos com `manual.adjustPlayerCounter`. Virar com `manual.tap` um terreno com exatamente um tipo básico impresso soma 1 na cor dele, e desvirar não subtrai.
  - Monarca e iniciativa são só a designação de `manual.setDesignation`. Não há compra nem passagem automática.
  - Setas de combate são anotação, não regra. `GameState.marks` (e `PlayerView.marks`, pública) guarda ligações `{ kind: 'attack' | 'block' | 'point', source, target, by }`: `attack` aponta para um assento ou um planeswalker; `block` aponta para um permanente que é origem de um `attack`; `point` é uma seta só para mostrar, de qualquer permanente para qualquer assento ou permanente. A UI usa `point` quando a seta cai numa permanente que não é planeswalker nem atacante marcado. A identidade é tipo/origem/destino; `by` é o autor.
    - Qualquer assento mexe com `manual.addMarks` / `manual.removeMarks { marks }` e `manual.clearMarks`, sempre operações explícitas, nunca a coleção inteira. Cada pedido leva o `turn` em que o gesto começou, e um pedido de um turno que já passou é recusado.
    - `manual.clearMarks` apaga só as setas que o próprio assento desenhou (`by`), mais os bloqueios que apontavam para um ataque dele, num `marksRemoved` com autoria. As setas dos outros ficam.
    - Uma origem tem um único `attack`: marcar outro substitui o anterior. Bloqueios e `point` são independentes: um bloqueador pode apontar para vários atacantes, e uma permanente para várias outras. Repetir uma ligação existente não faz nada; a UI apaga com `removeMarks`, quando o jogador clica numa seta que ele mesmo desenhou (as dos outros não reagem ao clique) ou redesenha a mesma ligação.
    - Destino sumido recusa o pedido inteiro. Origem que saiu do campo é pulada e aparece em `skipped` no evento `marksAdded`. Só permanentes do campo são origem, e nada aponta para si mesmo. Não há validação de tipo, enjoo, virar, evasão nem quantidade.
    - O host limpa as setas ao passar o turno (`passTableTurn`, inclusive por concessão ou ausência do ativo) e ao fim da partida. Mudar só a fase não limpa. Depois de cada ação some a seta cujo permanente saiu do campo, o ataque a um assento que saiu e o bloqueio a quem deixou de estar marcado como atacante. A carta que volta é outro `ObjectId` e não recupera nada.
    - Eventos com autoria: `marksAdded` e `marksRemoved` (`by: null` quando a limpeza é do host). `marksCleared` é só do host (`by: null`), ao passar o turno. Nenhuma seta causa dano, prioridade, gatilho, SBA ou vira carta.
    - As marcações entram no snapshot e no rewind como o resto do estado. `migrateState` dá `marks: []` a snapshot antigo.
  - Virada para baixo no campo (morph, manifest, disfarce, cloak — tudo à mão): `manual.moveCard` (ou `moveCards`) com `to: 'battlefield'` e `faceDown: true` põe a carta no campo virada para baixo (`GameObject.faceDown`), e o `cardMoved` sai com `faceDown: true`. Virada no campo, ela é uma criatura 2/2 sem nome, texto, subtipos, cor nem custo (CR 708.2, `FACE_DOWN_FACE` em `faceOf`); marcadores e modificadores somam por cima. Em `'scripted'` só o exílio aceita `faceDown`.
    - `manual.turnFaceUp { objectId }` vira para cima no lugar (mesmo `ObjectId`, mesmos marcadores, dano e anexos) e emite `turnedFaceUp { seat, objectId, cardId, name }`, que é público. Só quem controla vira; carta já para cima é recusada (`already face up`).
    - Saindo do campo para a mão, o grimório ou o exílio virado, a carta é revelada a todos antes (CR 708.9): sai um `revealed { to: 'all', until: null }` do objeto no campo, e o `cardMoved` seguinte leva o `cardId` a todos. Para uma zona pública ela simplesmente chega para cima.
    - Virada no campo não transforma (`turn it face up first`) nem vira ficha cópia (`cannot copy a face-down permanent`): a cópia levaria nome e arte da face.
  - Outra face ao entrar: `manual.moveCard` (ou `moveCards`) com `to: 'battlefield'` e `faceIndex: 1` põe uma carta `transform` ou `modal_dfc` no campo com a face de trás para cima (CR 711.8, MDFC). Recusado para carta de uma face ou outro layout (`only a double-faced card enters with its other face`), para outra zona (`only the battlefield takes a card by its other face`) e junto com `faceDown` (`a face-down card shows no face`). Vale nos dois modos, como `manual.transform`.
  - Exílio virado por outro jogador ("exile it face down; you may look at it"): `manual.moveCard` (ou `moveCards`) com `to: 'exile'`, `faceDown: true` e `exiledBy: assento` guarda `GameObject.exiledBy`; sem `exiledBy`, quem exila é o autor. Quando o exilador é o próprio dono, o campo não é gravado. O exilador vê a carta (`project` e `seesObject`) e o `cardMoved` lhe chega com `cardId`; mexer nela continua sendo do dono. Sai com a carta: qualquer mudança de zona cria objeto novo sem `exiledBy`. `exiledBy` sem exílio virado é recusado (`only a face-down exile is exiled by someone`).
  - `setStep`, `passTurn`, `startTurn`, `returnCommander`, `adjustCommanderDamage`, `addMarks`, `removeMarks`, `clearMarks`, `reorderStack`, `stackNote` e `turnFaceUp` são recusados em `'scripted'`.
- **Pré-jogo:**
  - Na mesa de dois ou mais vale o d20 ou o sorteio ([ADR-051](archive/adr/ADR-051.md)) e o mulligan London. Com as mãos mantidas, o turno 1 abre no `untap`, sem prioridade.
  - No Goldfish não há quem começa: a regra de quem começa é ignorada e o único assento já é o ativo. O mulligan London continua.

## Papelão e mana

No modo `'scripted'`, pilha, fases, prioridade e combate são rigorosos para todo mundo. Carta com `script` resolve sozinha. Carta sem script é papelão: a engine paga o mana, põe um item opaco na pilha (`scripted: false`), emite `unscriptedResolved`, e o humano executa com `manual.*` (ações da engine, geram eventos). Com humano em todo assento, papelão é o caminho normal. Bots têm `manualAllowed: false` e só jogam carta com script.

O planejador (`manaSources` / `planPayment`) é o caminho normal de pagamento. Geração que a engine não enxerga usa o pool flutuante: `manual.addMana` / `manual.produceMana`; o pagamento gasta o pool como cobertura extra; o resto esvazia no fim do step. Com o pool vazio, o planejador não muda. Bots não enxergam o pool.

Três gestos `manual.*` valem nos dois modos:

- `manual.moveCards { objectIds, to, position?, faceDown?, faceIndex?, exiledBy? }` é `manual.moveCard` por objeto, cada um tudo ou nada. Um movimento recusado volta ao estado de antes dele e os outros seguem; carta que já está na zona de destino fica onde está. A lista vem na ordem visual da mesa, e a primeira fica por cima no topo do grimório e na pilha. Termina com `cardsMovedBatch { seat, to, moved: { from, to }[], failed: { objectId, reason }[] }` — só ids, nenhum nome que uma zona oculta vazaria.
- `manual.adjustCounters { objectId, counter, delta }` soma um delta inteiro ao total que o host tem agora, nunca abaixo de 0, então dois assentos clicando ao mesmo tempo somam os dois. `manual.setCounters` (valor absoluto) continua existindo.
- `manual.adjustPlayerCounter { player, counter, delta }` faz o mesmo com os contadores de jogador (veneno, energia, `mana:*`): delta inteiro sobre o total atual, nunca abaixo de 0; em 0 o contador some. `manual.setPlayerCounter` (valor absoluto) continua existindo. O nome do contador é livre (o Kit cria qualquer um, como "rad" ou "saga"): de 1 a 40 caracteres, sem espaço nas pontas; fora disso as duas ações são recusadas.

Valores digitados direto: `manual.setLife { player, life }` vira um `lifeChanged` manual com a diferença sobre a vida atual do host; `manual.setMana { player, pip, count }` grava o total de uma cor (contador `mana:*` na mesa, pool flutuante no automatizado). `manual.setPowerToughness { objectId, power?, toughness? }` acerta o P/T exibido de qualquer permanente no campo calculando contra o estado vivo (numa não criatura, contra o P/T impresso ou 0, mais marcadores e modificadores), num único modificador permanente por objeto (nota `manual P/T correction`): uma edição nova se soma a ele, e voltar ao valor sem correção o remove. O `modifierRemoved` dessa correção leva a mesma nota, e a mesa pinta o P/T novo sem esperar a fila. Os valores são inteiros; contagens nunca negativas.

Marcadores com nome de P/T (`+1/+0`, `-2/+1`…) somam ao P/T por unidade; o nome é normalizado com sinal (`3/0` → `+3/+0`). Uma permanente não criatura com marcador de P/T ou correção manual passa a ter `power`/`toughness` na projeção, mas continua não sendo criatura: não combate e não morre por resistência 0. Marcador de habilidade (`flying`, `lifelink`…) concede a palavra-chave; a UI trata como ligado/desligado, sem quantidade.

`apply` pode levar `requestId`; o host responde só a quem enviou com `actionResult { requestId, ok, life? }` (`life` nas ações de vida). A UI usa isso para segurar a vida otimista: cliques seguidos em ±vida são acumulados localmente e só vão ao host depois de uma pausa, como um único `manual.adjustLife`.

`manual.createToken { token, count?, controller? }` cria `count` fichas iguais (inteiro de 1 a 99, padrão 1) numa ação só: entram juntas, e um desfazer leva todas. O controlador padrão é quem age; controlador fora da mesa ou já eliminado é recusado.

`manual.sequence { label, actions }` é a macro da mesa: de 1 a 60 gestos `manual.*` do mesmo assento, aplicados em ordem como uma ação só. Cada gesto passa pelas próprias checagens (modo, "só age sobre o que vê", sessão de grimório) no mesmo passo de `apply`; um recusado recusa a macro inteira e o estado fica intacto. Ação interna de outro assento, fora de `manual.*` ou outra `manual.sequence` dentro é recusada. Antes dos gestos sai `macroUsed { seat, label }`, que não muda nada: vira a linha de cabeçalho no relato e o rótulo do ponto de desfazer. Como só o primeiro passo de uma ação enviada leva o assento, a macro inteira é um Ctrl+Z. As macros moram no navegador de quem as criou (`mtg-runner:keys`), junto com as teclas trocadas; o host só vê a ação.

Quem sai da partida (concessão ou derrota) leva junto o que é dele, e o controle que tinha sobre permanente alheio acaba (CR 800.4a): depois do `playerLost`, cada um volta ao dono com `controllerChanged`.

A taxa de comandante (CR 903.8) é `players[].commanderCasts` por `CardId`, público na projeção: conjurar da zona de comando soma sozinho; `manual.setCommanderCasts` corrige à mão (só os próprios comandantes). Em `'scripted'` o caminho papelão para o campo não conta como conjuração; na mesa manual, sair da zona de comando para a pilha ou o campo conta (ver "Modos de jogo").

`manaSources` enxerga tipo básico de terreno e habilidade de mana de custo `{T}`, com quantidade e tipo separados. Fonte cujo custo não é exatamente `{T}`, filtro híbrido, phyrexiano/snow e quantidade computada continuam sem script automático.

## Efeitos

Habilidades são JSON puro (`effects.ts`): sem closures. Álgebra própria, pequena, do que vale automatizar nos decks da mesa. O schema não se curva ao Forge. Script de carta real só entra travado contra o texto de oracle (`pnpm cards:script` recusa divergência e o que `unsupportedScriptFeatures` não aceita). Scripts derivados do Forge, se um dia houver transpilação, herdam GPL-3.

## `project`

`project(state, seat | 'god')` é a única coisa que cruza o Worker e, no online, a fronteira de segurança. Mão alheia = placeholders com `objectId`; biblioteca = contagem; exílio virado = placeholder, exceto para o dono, para quem o exilou (`exiledBy`, também na `ObjectView`) e para quem recebeu reveal; `pending` completo só para o assento decisor; reveals são concessões com validade — o evento `revealed` leva `by` (quem revelou). `waiting` / `firstPlayer` são públicos no pré-jogo e não expõem mão nem rolagem alheia; na mesa, depois do pré-jogo, `waiting` lista quem está com uma sessão de grimório aberta, e `libraryLooks: { seat, player }[]` diz quem olha o grimório de quem (público, como o `libraryOpened`; vazio no automatizado). As cartas de uma sessão só aparecem para o assento dela, e só ele age sobre elas. `'god'` nunca chega a um cliente de rede.

Permanente virada para baixo: quem a controla (e quem recebeu um reveal dela) vê a carta inteira, com `faceDown: true`, o nome da face e o P/T 2/2. Os outros recebem só o que a mesa vê: `oracleId: FACE_DOWN_ORACLE` (`'face-down'`, sem definição em `defs`), `cardId` = −`objectId` (único no campo e nunca uma carta real), `name: ''`, sem `printId`, `faceIndex: 0`, e o resto como está (virada, marcadores, dano, anexos, ataque, 2/2). `hidesFace(card)` diz se a view esconde a face. O dono, como dono, não vê (CR 708.5); quem recebe o controle passa a ver, e quem perde deixa de ver. Ela continua no campo para todos: anexar algo nela e apontar setas valem para qualquer assento.

Os eventos também são projetados por assento: o host passa cada passo por `projectEvent(event, viewer, antes, depois)`. Um `cardMoved` de carta que o assento não viu de onde saiu (estado antes do passo) nem onde chegou (estado depois) vai com `cardId` e `oldObjectId` nulos — compra, busca, mulligan, topo, fundo, exílio virado e campo virado alheios. `newObjectId` fica, para a caixa oculta ter chave; o cliente usa o `objectId` como `layoutId` dela. A pilha conta como pública.

A seed nunca vai ao cliente online: o `gameStarted` não a carrega, nem `POST /rooms`, `/init` e o payload da sala. A sala sorteia a própria seed (32 bits de `crypto.getRandomValues`) e ignora a que vier no corpo do `POST /rooms`; online ela só reparte os decks que sobram. O RNG da partida online sai de `GameConfig.entropy`: 128 bits de `crypto.getRandomValues` sorteados a cada distribuição (`/start` e reinício), carregados direto no estado do xoshiro128** (`rngFromWords`). Com 32 bits, um assento acharia a seed por busca a partir da própria mão inicial. `entropy` vive só no host, em `state.rng`, que `project` não expõe. Sem `entropy` (solo, sim, testes), o RNG continua saindo de `seed`, reprodutível. O reinício sem config novo (`restart` do host) segue do `state.rng` da partida anterior em vez de repetir a `entropy`. No solo, quem joga é o host e conhece a seed.

Você só age sobre o que vê. Uma `manual.*` que cita objeto oculto ao autor — mão alheia, carta da biblioteca fora de uma sessão de grimório, exílio virado alheio — é recusada com o estado intacto (`cannot act on a card you cannot see`). O critério é o mesmo de `project` (`seesObject` em `view.ts`): o dono age na própria mão e no próprio exílio virado, uma sessão de grimório abre as cartas dela a quem a decide, e um reveal abre a carta aos assentos a quem foi mostrada. A permanente virada para baixo alheia é a exceção: a face é oculta, mas o objeto está no campo e pode ser alvo de `manual.attach` e de setas. Objeto inexistente segue a resposta de cada gesto (`no such object`, `gone`). Em `manual.moveCards`, a carta oculta falha sozinha e as outras andam. Mão de bot também é oculta para o humano. Nos testes, `fixtures.showTo(state, assento, ...ids)` concede um reveal de preparo, que some quando a carta se move.

Tokens de assento só saem do `/claim`: `POST /rooms` e `/init` devolvem `roomId`, `lobbyToken`, fase, rótulos e catálogo, nunca os tokens. O criador pega o seu no claim, como os outros.

Apelido e regras da sala. No lobby, o `/claim` aceita `nickname`, `play` (`'scripted' | 'table'`) e `firstPlayer` (`'d20' | 'random'`); valor de regra desconhecido é 400 e nada muda. O apelido é limpo na sala (`sanitizeNickname`: sem caractere de controle ou de formatação, espaços colapsados, até 24 caracteres); vazio apaga e o assento volta a jogar com o nome do deck. O cliente manda o apelido do aparelho em todo claim. O payload da sala traz `names` (assento → apelido; assentos do lobby antes do início, assentos da partida depois), `play` e `firstPlayer` (`null` numa sala de antes disso: começa o assento 0). No início, o apelido vira `PlayerConfig.name`, e com ele `players[].name` na projeção, no relato, nos avisos, na tela de fim e no "Voltar ao assento de X". A sala perde o apelido junto com o assento quando a graça do lobby expira. Depois do início o claim ignora esses campos.

Volta à partida. O cliente guarda o assento por sala no `sessionStorage` da aba (vence no F5) e no `localStorage` do navegador (`mtg-runner.room.<id>`); uma aba nova no convite usa o do navegador só se a partida já começou. Depois do início, o `/claim` com um token que ainda é de um assento humano devolve esse assento (`phase: 'playing'`, mais o `url` do socket) sem mudar nada; sem token válido responde 409 `started`. Com `{ seat, takeover: true }` senta num assento humano vindo de outro aparelho: o token do assento gira, o socket antigo cai com 4409 (`replaced`) e os outros sockets recebem `{ type: 'seatReclaimed', seat }`. Qualquer assento humano pode ser tomado, ausente ou não — entre amigos, um socket meio aberto não pode trancar o dono fora; o aviso é o que protege. Assento de bot ou fora da mesa: 400. Na fase `playing`, `GET /rooms/:id?lobby=` traz `game`: por assento, `name`, `bot`, `lost`, `connected` e `awaySince`.

Próxima partida. `POST /rooms/:id/next { seat, token }`, com o token de um assento humano da partida, devolve a sala à fase `lobby` quando a partida acabou (`over`); antes do fim, 409 `not-over`; com a sala já no lobby, 409 `not-playing` (o segundo clique chega depois do primeiro); token errado, 403. Quem tem socket de jogo nesse momento (e quem pediu) volta ao assento do lobby de onde saiu, com o mesmo token, deck (do catálogo ou colado) e apelido, e com a graça do lobby contando, como um socket de lobby que acabou de fechar (`backToLobby`, `lobby.ts`). Os outros — bots e ausentes — deixam o assento vago, com token novo: um link antigo não senta em lugar nenhum. Modo e quem começa ficam os da sala; a seed é nova, o host e o anel de desfazer são apagados. Todo socket de jogo recebe `{ type: 'nextGame', by, roomId, lobbyToken }` e fecha com 4410 (`next game`), que o cliente não tenta reconectar; o cliente guarda o assento da sala e abre a sala de espera, que senta de novo pelo token. O botão "Jogar de novo" (`restart`) fica só no solo e no Goldfish.

Presença: `{ type: 'presence', away, since }`. `away` lista os assentos humanos sem socket — os que saíram e os que nunca conectaram 20 s depois do início da partida (`NEVER_JOINED_AWAY_MS`), para o pré-jogo não travar neles. `since[assento]` é o epoch do host em que ficou ausente (o início da partida para quem nunca veio) e vai no snapshot. No DO, o fechamento de um socket religa os sinks a partir dos sockets ainda abertos antes de transmitir, então a presença sai mesmo quando o objeto acorda da hibernação só para o fechamento; religar não reenvia a vista. Um alarme acorda o DO no instante em que um assento que nunca veio passa a ausente. Enquanto a partida não acabou, `awayAct` de um assento eliminado volta como `error` e não muda nada: só quem segue no jogo passa, põe bot ou elimina um ausente.

Expiração da sala. Lobby vazio dura 5 minutos; lobby ocupado expira após 30 minutos sem atividade. Partida sem humanos conectados dura 60 minutos; em andamento, o limite de inatividade é de 6 horas. Partida encerrada dura até 30 minutos desde o término. Vence sempre o primeiro prazo aplicável; bots não contam como presença. No lobby, o assento sem socket fica reservado por 45 segundos desde o claim inicial ou por 60 segundos após desconexão; enquanto essa graça corre, o assento conta como ocupado e outro claim não o toma. O prazo vazio começa ao terminar a última reserva. Refresh HTTP do token não renova essa reserva; abrir o socket cancela a ausência. Ao começar a partida, sockets de lobby não contam mais: abre-se a janela de 60 minutos, cancelada pela primeira conexão humana de jogo.

Atividade é nova ocupação de assento, mudança efetiva de deck, apelido ou regras, ou alteração aceita de estado de jogo, política ou pedido de consentimento. Persistência, limpeza de assentos, leitura, heartbeat, mensagens inválidas, ações recusadas, reconexão e takeover não renovam `lastActiveAt`. O início da ausência e o término são persistidos separadamente. Reinício concluído e “Próxima partida” começam um novo ciclo; pedidos pendentes não adiam o prazo pós-jogo. A expiração é conferida no alarme e antes de atender HTTP ou mensagens: apaga estado, anel e metadados, cancela o alarme e fecha sockets com `1001 / room expired`. Sala inexistente continua respondendo 404 por HTTP; um upgrade de WebSocket para ela é aceito e fechado na hora com `1001 / room expired`, que o cliente trata como fim (mesa e lobby). Escrita recusada pelo storage fecha todos os sockets com `1011 / save failed` e recarrega a sala do que foi gravado; a requisição que a causou falha. Sala que não carrega do storage responde 503 `room unavailable` no HTTP e fecha o socket com `1011 / room unavailable`, sem apagar nada nem rodar alarme. As duas razões não são terminais: o cliente reconecta. No lobby, expiração ou 404 interrompem reconexão e consultas e mostram “A sala expirou”, mantendo a volta disponível.

Compatibilidade dos prazos. Salas antigas são normalizadas ao próximo despertar, sem varredura: preservam `lastActiveAt`, recuperam o término pelo snapshot quando disponível e recebem uma única janela de ausência desde a migração se não houver instante confiável. Sem término no snapshot, uma partida já encerrada usa o momento da migração. A normalização e os prazos sobrevivem às próximas hibernações; salas antigas adormecidas podem aguardar seu alarme anterior. Os novos campos são internos, sem mudança de rotas ou payloads públicos.

`GET /rooms/:id/art` exige o token de assento (o `lobbyToken` é de todos e não abre nada ali). Devolve a arte do deck colado do próprio assento inteira e, dos outros decks colados, só das cartas que a projeção do assento mostra (oracle id, print id e a carta copiada por uma ficha). O cliente (`useRemoteArt`) pede de novo quando entra em vista uma carta sem arte que ainda não pediu. A resposta leva também `tokens: TokenSpec[]`, as fichas do deck do próprio assento (colado ou do catálogo), nunca as de outro assento; sem deck escolhido, a lista vem vazia. Leva ainda `counters: string[]`, os tipos de marcador que o oracle do deck do próprio assento cita (`deckCounterKinds`, engine), para o "Outro marcador…" do menu da carta; no solo o cliente lê do bundle. As sugestões juntam `COMMON_COUNTER_KINDS` a essa lista; o texto livre continua.

O cliente manda `Action` e recebe a própria projeção. Quem decide legalidade é a engine do host (Worker local no solo; Durable Object no online). Reconexão entrega a projeção atual, não um replay. Ação recusada pela engine volta como `error` só para quem a mandou (num `awayAct`, quem apertou o botão); sem socket desse assento — o Worker local vendo outro assento ou a vista god — vai a todos. O anel de rewind volta a fita só dentro do turno e sobrevive à hibernação e ao deploy: `Host.ringSnapshot()` devolve, por entrada, os patches inversos (formato Immer) que desfazem o evento dela, encadeados a partir do estado do snapshot, e o DO os grava numa chave própria (`ring`) junto da `host`, na mesma escrita. `restore(snap, ring)` refaz os estados de trás para frente; o anel só vale com o mesmo `ringVersion` do snapshot, e senão começa vazio. Acima de `Host.RING_BYTES_CAP` (1 MiB) as entradas mais antigas ficam só na memória. `nextSeq` vai no snapshot, então os `seq` seguem crescendo depois de acordar.

Desfazer com aval. O cliente manda `{ type: 'rewindRequest', to }`, com `to` uma das âncoras (`anchors`) do turno; o assento é o da conexão. Cada entrada do anel lembra quem agiu (o assento da `Action` que abriu o lote; num `awayAct`, quem apertou o botão). Se todas as entradas de `to` em diante são do próprio autor, de bot ou de ninguém (passe automático), o host volta na hora e todos recebem `rewound`. Senão abre um pedido e manda a todos `{ type: 'rewindPending', id, by, to, undone, waiting, accepted }`: `waiting` são os humanos cujas ações ele desfaria — só quem já sentou nesta partida e não foi eliminado. Cada um responde `{ type: 'rewindRespond', id, accept }`; o autor cancela com `accept: false`. Cada aceite reenvia o `rewindPending`; o último aceite manda `rewindResolved` com `outcome: 'accepted'` e em seguida o `rewound`. Uma recusa (`refused`, com `seat`), o cancelamento (`cancelled`) ou qualquer passo novo na mesa (`stale`, "a mesa mudou"; ação recusada pela engine não conta) encerram o pedido com `rewindResolved`. Há no máximo um pedido aberto: outro `rewindRequest` enquanto isso recebe `error`. Quem conecta com um pedido aberto recebe o `rewindPending` logo depois da vista. O anel nunca atravessa a passagem do turno, um `playerLost` (concessão incluída) nem o `gameEnded`: as âncoras de antes somem. Assento eliminado recebe `error` ao pedir desfazer, e também ao pedir `restart` enquanto a partida não acabou. O pedido aberto vai no snapshot e o anel vem junto: se o DO dormiu antes de todos responderem, o pedido continua valendo depois de acordar. Só quando o anel não voltou (snapshot antigo, anel de outro momento) a primeira resposta ou ação o encerra como `stale` para todos.

Reiniciar online com aval. `{ type: 'restart' }` abre `{ type: 'restartPending', id, by, waiting, accepted }` para os outros humanos conectados e não eliminados; bots, desconectados e eliminados não votam. O pedido já conta como aceite do autor. Cada resposta `{ type: 'restartRespond', id, accept }` usa o assento da conexão; qualquer recusa encerra com `restartResolved` (`refused`), e o autor pode cancelar (`cancelled`). Só depois de todos os aceites o host gera a nova seed, emite `restartResolved` (`accepted`), `restarted` e a nova distribuição com os mesmos decks. Sem outros votantes, reinicia imediatamente. Quem desconecta ou é eliminado durante o pedido sai de `waiting`; o fechamento de socket também reavalia o pedido depois da hibernação. Pedido e contador de ids vão no snapshot, e a reconexão recebe o pedido depois da vista. Outra criação de partida encerra o pedido como `stale`.

Ping (clique do meio): o cliente manda `{ type: 'ping', target }` e o host devolve `{ type: 'pinged', by, target, at }` a todos os assentos conectados, quem pingou incluso. `target` é carta (`objectId`, com `owner: { seat, zone }` quando fora do campo e da pilha), jogador (`seat`) ou pilha (`seat` + `hand | library | graveyard | exile | command`) — nunca posição de tela, porque cada cliente gira os assentos. `by` é o assento da conexão. Não passa pela engine, não entra no histórico, no rewind nem no snapshot; o host descarta pings de um assento mais próximos que 250 ms.

## Lista negativa

Não implemente sem atualizar este arquivo:

- sistema de camadas (CR 613); estáticos somam e casam contra características base
- efeitos de substituição (CR 614), semântica de cópia, modificadores de custo
- mana phyrexiano/snow em custo de conjurar (`ManaCost.unsupported`)

Ainda em aberto (ver `docs/ROADMAP.md`): regra das lendas e a escolha "para a zona de comando?" — hoje o comandante volta sozinho.

## Dados

`pnpm cards:deck` exporta `DeckBundle` (lista, definições, URL de arte do Scryfall). O browser baixa a arte antes da carta aparecer (`game/artWarmup.ts`): o deck do próprio assento, os `art_crop` dos comandantes e os decks do catálogo dos outros assentos, achados pelo comandante. Deck colado de outro assento nunca é pré-carregado; a arte dele chega por `/art` quando a carta fica visível e entra na fila na hora. Com economia de dados, só o próprio deck. JPEG de carta não entra no git nem no `dist`. Anotação `(SET) número` na decklist escolhe a impressão. Comandante no bundle é por oracle id.

Fichas do deck: `DeckBundle.tokens?: TokenSpec[]` lista as fichas que as cartas do deck criam, nos três caminhos (`pnpm cards:deck`, `/claim` com `decklistText`, `POST /decks/resolve`). A arte de cada uma vai no próprio `art`, sob `tokenOracleId(spec)` e, se livre, sob `tokenArtId(spec)`. A lista sai de `cardTokens`/`deckTokens` (`packages/cards/src/cardTokens.ts`):

- entram as fichas dos scripts (`collectTokenSpecs`) e as relações `all_parts` do Scryfall (componente `token`) de **todas** as cartas do banco;
- uma relação igual a uma ficha de script ou da paleta da engine (nome, P/T, cores, tipos e subtipos) usa a spec dela, então o Treasure relacionado sai com a habilidade de mana;
- a arte curada (`TOKEN_ART`) vence a da impressão relacionada;
- ficha sem tipo (a "Copy" do Scryfall) não entra; carta sem relação fica só com os caminhos sem sugestão.

A janela de fichas do cliente (N) sugere, nessa ordem, as fichas do script da carta de onde foi aberta, as do deck (do bundle no solo, do `/art` no online) e as recentes do aparelho (`localStorage` `mtg-runner:recent-tokens`, até 8, uma por `tokenOracleId`). A ficha livre nasce do formulário; sem subtipos, o nome vira subtipo, e sem nome, os subtipos viram nome.

Pipeline: `cards:import` grava as relações em `token_parts`; `cards:tokens` busca todas as impressões de ficha relacionadas mais as curadas (`/cards/collection`), inclusive fichas de duas faces, guardadas pelo print id. Impressão de ficha nunca responde a busca por nome (`getCardByName`, `searchCards`) nem vai para `cards`/`card_names` no D1. `cards:sync-d1` grava a lista já resolvida de cada carta em `card_tokens` (D1). O primeiro sync de um banco (ou `--full`) reescreve a tabela inteira; os seguintes reescrevem só as linhas das cartas que mudaram desde o último sync aceito, pelo manifesto local `data/d1-sync.manifest.json`; o resolvedor do edge só junta as linhas e, num D1 sem `card_tokens`, resolve o deck sem fichas.

Emblemas com arte são separados das fichas permanentes: `DeckBundle.emblems?: EmblemSpec[]`, com
`{ name, text, artId? }`, e a imagem no mapa `art[artId]`. O import mantém também relações `all_parts`
cujo `type_line` contém `Emblem`, mesmo quando `component` é `combo_piece`. Aceita o layout `emblem`
e a face de emblema de `double_faced_token` (The Ring), sem adicionar Emblem aos tipos de permanente.
As relações locais continuam em `token_parts`; o D1 recebe `card_emblems` (carta, chave de arte,
spec e URL), separado de `card_tokens`. Ambos os resolvedores e o exportador do catálogo incluem
essas sugestões. Um D1 anterior à migração ainda resolve o deck, sem sugestões de emblemas.

O `/art` envia `emblems` apenas ao dono do deck. Depois de criado, o emblema e sua chave de arte são
públicos; a arte correspondente pode ser enviada aos outros assentos. `manual.createEmblem` aceita
`artId?` e `controller?` (padrão: autor). Nome e texto livres continuam válidos.

O emblema criado à mão é uma carta na mesa: `manual.createEmblem` cria uma ficha no campo com
`TokenSpec.emblem` (linha de tipo `Emblem`, sem tipos de carta), `text` (o texto impresso) e `artId`
(a chave de arte do deck). Com `artId`, o id da ficha começa com `token:~<artId escapado>:` e
`tokenArtIdOf` devolve a chave de volta, para o cliente e o filtro de arte do edge. Assim ele recebe
marcadores, menu, cópia e sai da mesa como qualquer ficha — e, para a engine, é uma permanente. Os
emblemas de script (`createEmblem` de Chandra, Sephiroth) continuam em `state.emblems`, na zona de
comando, onde seus gatilhos funcionam; o selo na barra do jogador mostra só esses. Níveis, portador e
habilidades do Ring não são automatizados.

A arte de uma ficha cópia resolve a identidade completa da origem, inclusive quando a origem é outra
ficha. Novos ids escapam o `copyOf` com `encodeURIComponent`; a leitura aceita também ids antigos que
continham `:` sem escape. O fallback de arte de ficha vale também para a origem de uma cópia, e o
filtro de arte pública do edge inclui essa origem e sua chave de arte.

Oficina (deck builder): o cliente busca cartas ao vivo no Scryfall (`api.scryfall.com`, uma requisição por vez, cache em memória) e guarda os decks no `localStorage` (`mtg-runner.customDecks`) como lista por nome mais um cache de metadados. Nada disso vira `CardDefinition` no cliente: para jogar, a lista vira texto de decklist e o edge resolve no D1, o mesmo resolver do `/claim`.

- Online: a aba "Meus decks" da sala de espera manda o texto pelo `/claim` (`decklistText`). Um claim com decklist gasta o mesmo limite do `POST /decks/resolve`; acima dele, 429 e ninguém senta.
- Solo: `POST /decks/resolve` com `{ decklistText }` devolve `{ deck: DeckBundle }`, ou 422 com `{ error: 'missing', missing }` / `{ error: 'empty' }` / `{ error: 'too-large' }`, ou 501 sem D1. `too-large` é texto acima de 20 mil caracteres ou mais de 120 cartas somando as quantidades; o `/claim` responde o mesmo em `deckError`, sem consultar o D1. Não grava nada; limite de 30 por 15 min por identidade.
- `TableSource` solo aceita `customDeck?: DeckBundle`, que vence `yourDeckIndex`. Os bots continuam sorteando da caixa inteira. Solo com deck da caixa segue sem rede.
- Regras de Commander (100 cartas, singleton, identidade, quem pode comandar) só geram aviso na Oficina; nada bloqueia salvar nem jogar.
