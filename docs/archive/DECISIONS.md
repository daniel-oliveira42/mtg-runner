# Arquivo — decisões históricas

Este arquivo não é instrução de trabalho. Agentes não leem daqui por padrão. Abra só se um comentário no código citar um número de ADR e o motivo histórico importar. Contratos vigentes: `docs/CONTRACTS.md`. O que falta: `docs/ROADMAP.md`.

# Decisões (ADRs)

Formato curto: contexto → decisão → consequências. Numeração é histórica; nada aqui se apaga, só se supersede.

## ADR-001 — TypeScript de ponta a ponta, engine em Web Worker
Contexto: o pilar nº 1 é UI polida; o Daniel é dev web; o tabuleiro de 4 assentos é UX inédita. Decisão: Tauri 2 + React 19 + Motion + PixiJS (só VFX); engine TS puro com Immer rodando em Worker; Vitest. Alternativa considerada: Godot 4 + C# se o tabuleiro fosse o produto — descartada pelo custo de aprender ferramenta nova sem ganho no que importa (regras + dados). Unity descartado. Rust/WASM só se houver busca (MCTS) no futuro; a fronteira do Worker mantém a porta aberta. Ressalva conhecida: WebView do sistema no Tauri renderiza diferente entre OS (WebKitGTK no Linux é o pior caso); Electron é o plano B.

## ADR-002 — Reducer com um estado por evento
Contexto: `{events, nextState}` gera o bug do wrath em campo vazio (reconciliação por `layoutId` corre na frente da fila). Decisão: `steps: {event, state}[]` + `pending`; a UI segura o prompt até a fila drenar. Consequência: Immer obrigatório (structural sharing); undo gratuito.

## ADR-003 — `pending` com opções enumeradas
Contexto: sem isso, UI e bots precisam saber as regras — a duplicação exata que a arquitetura existe para evitar. Decisão: a engine sempre devolve "assento X escolhe entre estas opções". Consequência: bots baratos; toda decisão nova é um `kind` novo, nunca um callback.

## ADR-004 — Enforcement híbrido por carta, sem "mover livremente"
Contexto: scriptar Magic inteiro é a engine inteira; mas "cliente permite mover livremente" tira o bot do loop. Decisão: pilha/fases/prioridade rigorosas para todos; `manual.*` são ações da engine que geram eventos; carta sem script vira item opaco na pilha; `manual.addModifier` para efeitos contínuos não scriptados. Lista negativa do MVP em `CLAUDE.md`.

## ADR-005 — Álgebra de efeitos própria em JSON, Forge só como adaptador
Contexto: "primitivas compostas" e "espelhar a DSL do Forge" são contraditórias. A semântica do Forge mora no Java (100+ APIs) e o monstro é a linguagem de seletores. Decisão: álgebra própria, pequena, JSON puro (bots inspecionam a árvore); um transpilador Forge → JSON é um adaptador futuro para o subconjunto coberto. Licença: Forge é GPL-3 — scripts derivados distribuídos herdam a licença.

## ADR-006 — Quatro identidades com contadores inteiros
Contexto: "Triforce" com `InstanceId` UUID quebra determinismo e não serve de `layoutId`. Decisão: `PrintId`, `OracleId` (por face), `CardId` (carta física da partida), `ObjectId` (por zona, CR 400.7), contadores em `state.counters`.

## ADR-007 — View como política com concessões dinâmicas
Contexto: isolamento absoluto é incompatível com papelão (Thoughtseize, mill). Decisão: `project(state, seat|'god')`; `Reveal { objectId, to, until }`; biblioteca expõe só contagem; `pending` completo só para o decisor.

## ADR-008 — Mana M0 só de tipos básicos de terreno
Contexto: pagar mana é um solver; decks de bot do MVP são mono/bicolores com básicos. Decisão: `autoPay` guloso (cores escassas primeiro). Habilidades de mana, custos híbridos e X são M1.

## ADR-009 — Comandante volta à zona de comando automaticamente
Contexto: a escolha "graveyard ou zona de comando?" é uma decisão a mais no M0. Decisão: retorno automático ao morrer/ser exilado, com gatilhos de "dies" disparando. Supersedido quando existir `DecisionRequest.kind = 'commanderZone'`.

## ADR-010 — Sem sistema de camadas no M0
Decisão: P/T = base + contadores + modificadores + estáticos somados; estáticos casam seletores contra características base (evita recursão). Consequência conhecida: estáticos dependentes de outros estáticos ficam errados. Entra na lista negativa até uma ADR de CR 613.

## ADR-011 — O app lê decks por bundle exportado, não por consulta viva ao SQLite
Contexto: a ARCHITECTURE.md prevê o app consultando `data/cards.sqlite` via `tauri-plugin-sql`. Só que a mesa roda em dois lugares — `pnpm dev` no browser (loop de iteração rápido) e `pnpm tauri dev` — e SQLite não existe no browser. Consulta viva desde já obrigaria a manter dois caminhos de dados antes de existir qualquer tela que precise de busca. Decisão: `pnpm cards:deck` lê o banco e exporta um *bundle* por deck (`DeckBundle`: a `DeckList`, os `CardDefinition` com scripts anexados, e `art` como URL absoluta do CDN do Scryfall). Bundle é JSON puro: browser, Tauri e Cloudflare Pages renderizam a mesma mesa, com zero plugin e zero JPEG no `dist`. O browser já faz lazy-load (`<img loading="lazy">`); carta no grimório não baixa arte. O SQLite continua sendo a fonte da verdade — o bundle é derivado e regenerável — e `tauri-plugin-sql` entra quando existir o deck builder, que é a feature que de fato precisa de busca viva sobre FTS5. Consequências: os cinco decks de exemplo entram no git (`apps/desktop/src/decks/*.json`) para clone e publish não caírem em fixtures; arte de carta (copyright WotC) continua fora do repositório. `setup.ts` usa `import.meta.glob`; com menos de dois bundles a mesa ainda cai nos fixtures do engine em vez de quebrar o build. Trocar de deck hoje é rodar o exportador, não clicar na UI. Sem rede no runtime, a mesa joga e a carta vira caixa de texto.

## ADR-012 — Script de carta real só entra travado contra o texto de oracle
Contexto: scriptar carta real de memória erra, e um script errado é pior que script nenhum — o bot passa a jogar a carta acreditando numa mentira, e nada denuncia. Decisão: cada entrada de `CARD_SCRIPTS` carrega o `oracleText` contra o qual foi escrita; `pnpm cards:script` compara com o banco e **recusa** instalar se divergir. Cartas de texto vazio recebem `{ abilities: [] }` em massa, o que é correto por construção (sem texto, sem habilidades) — é o que permite um deck inteiro de cartas reais jogável pelo bot hoje. Consequências: mudança de oracle do Scryfall vira falha ruidosa na próxima importação, não um bug silencioso; carta com habilidade que a álgebra não expressa (ativadas, mana) fica sem script e vira papelão, em vez de ser scriptada "quase certa".

## ADR-013 — Mulligan (London) sequencial por assento, com decisão nova de "bottom"
Contexto: M0 desenhava 7 cartas fixas por assento em `createGame` e ia direto para o turno 1 — sem mulligan a mão de abertura é fixa, o que decide partidas por sorte de embaralhamento sozinha, e estava na lista negativa do M0/M1. A regra real (CR 103.4) é: cada jogador embaralha e compra 7, decide manter ou fazer mulligan (comprar 7 de novo), repetindo; ao manter, põe uma carta no fundo por mulligan feito. Decisão: sequencial por assento (assento 0 decide e termina antes do assento 1 começar) em vez de simultâneo — simplificação segura, já que informação oculta já impede um assento de depender da escolha de outro. Dois `DecisionRequest.kind` novos: `mulligan` (manter ou comprar de novo; `canMulligan: false` quando `mulligans >= handSize`, porque um mulligan a mais pediria devolver mais cartas do que a mão tem) e `bottom` (quais N cartas descer, N = mulligans feitos), ambos com opções enumeradas — nunca um callback (ADR-003). Quando `mulligans` cobre a mão inteira, o único conjunto legal é a própria mão — a engine desce tudo na ordem atual sem abrir `kind: 'bottom'` (CR permite qualquer ordem; a UI de bottom multi-carta nunca pediu ordem de propósito). `GameState.mulligan` guarda de quem é a vez durante essa fase pré-jogo; `createGame` chama `beginMulligans` em vez de comprar direto, e `beginTurn` só roda quando todo mundo manteve. Consequências: **todo teste que chama `createGame`/`start()` diretamente precisa resolver o mulligan antes de chegar à main1** — `test/helpers.ts`'s `start()` mantém as duas mãos automaticamente por trás; código que fala com a engine por fora dos testes (bots, o Worker do app) responde pelo mesmo mecanismo de `pending`, sem caminho especial. `RandomController`/`LinearBot` ganharam heurísticas (aleatória com viés de manter; mão sem terreno nenhum ou só terreno faz o LinearBot arriscar até 2 mulligans). Concessão durante o mulligan de outro assento pula esse assento (`advanceMulligan` ignora quem já perdeu); concessão que deixa ≤1 assento vivo encerra o jogo pelo SBA de sempre, sem tratamento especial. **A ordem sequencial em si foi superada pela ADR-051**: com humano em todo assento, esperar a vez de mulligar não faz sentido — o mecanismo (`kind: 'mulligan'`/`'bottom'`, canMulligan, bottom da mão inteira) continua o mesmo, só a orquestração deixou de ser "um de cada vez".

## ADR-014 — Habilidades ativadas pela pilha; fontes de mana simples fora dela (supersede parte da ADR-008)
Contexto: `Ability` já tinha `kind: 'activated'` no schema desde o M0, mas `validateScriptForM0` rejeitava qualquer carta que a usasse — era a maior lacuna do pool scriptável (nenhum elfo de mana, nenhuma rocha, nenhum "{T}: faça X"). Decisão, em duas metades:
1. **Ativada genérica** (`cost: {tap?, sacrificeSelf?, mana?}`, alvo opcional, `effect`) espelha o fluxo de `cast.ts` em `activate.ts` novo: escolhe alvo (se houver) pela mesma `pending: 'targets'` de sempre, paga o custo, empilha (`StackItem.kind: 'activated'`), resolve como um gatilho — inclusive podendo anular se o único alvo se tornar ilegal antes de resolver (CR 608.2b), o que gatilhos do M0 nunca precisaram porque não têm alvo. Sacrifício acontece DEPOIS de ir para a pilha (CR 602.2h): a habilidade resolve mesmo com a fonte já no cemitério. Timing sempre "a qualquer momento com prioridade" — "ativar só a instant/sorcery speed" (raro) fica de fora.
2. **Habilidade de mana** (`kind: 'mana'`, CR 605.3a) é uma categoria à parte, sem pilha, sem prioridade: nunca aparece em `pending`. M0 restringe a exatamente `cost: {tap: true}` e `produces` com 1 elemento — o formato de Llanowar Elves/Elvish Mystic, não de Sol Ring (2 manas por T é M1+). `manaSources` (renomeado de `manaLands` — ADR-008 falava só em terreno básico) passa a enxergar essas fontes junto dos terrenos básicos; `autoPay` continua o mesmo algoritmo guloso, sem pool de mana algum — tapar um elfo é tratado exatamente como tapar uma Montanha. Enjoo de invocação (CR 302.6) vale para as duas categorias sempre que o custo tem `{T}` e a fonte é uma criatura sem haste; artefato nunca tem enjoo, porque nunca é criatura.
Consequências: `RandomController` tinha um bug latente — uma opção `kind: 'activate'` caía no `else` e virava um `cast` ilegal; nunca disparou porque nenhum fixture tinha ativada até agora. Corrigido, e `bots.test.ts` ganhou um teste de regressão específico. `LinearBot` ganhou uma heurística mínima (ativada sem alvo é sempre valor de graça; com alvo, mesma régua do removal/pump). Quatro fixtures novas (`TEST_DORK`, `TEST_PINGER`, `TEST_RECLAIMER`, `TEST_TINKERER`) cobrem os quatro cantos do espaço de custo. Rocha de mais de um mana por ativação (Sol Ring) seria uma extensão de `autoPay` para fontes que valem mais de 1 mana — não implementado. Quando as primeiras cartas reais entraram no pool (23 delas, `packages/cards/src/scripts.ts`), apareceu uma consequência só de IA: `hasGoodTarget` exigia que o dano matasse uma criatura inimiga, então pinger de 1 de dano ficava inerte a partida inteira. O `LinearBot` ganhou uma regra estreita — na main2, ativada cujo custo inteiro é `{T}` e cujo efeito é hostil vale sempre, porque depois do combate tapar não custa nada e habilidade repetível não é carta que se guarda.

## ADR-015 — Pagamento de mana com planejador, pré-seleção e confirmação de criatura (supersede o guloso da ADR-008/ADR-014)
Contexto: `autoPay` guloso (ADR-008) desempatava fontes do mesmo número de cores pela ordem de `state.battlefield` — um mana dork que entrou antes do último terreno básico era tapado mesmo sobrando terreno destapado, o que tirava o dork de serviço como bloqueador sem o jogador ter pedido isso. `Choice.cast.payWith` existia mas não validava cor (comentário "M1" em `cast.ts`), `activate` não tinha equivalente, e a mesa nunca oferecia escolher a fonte. Decisão, em quatro partes:
1. **Planejador em vez de guloso.** `planPayment(state, seat, cost, {prefer?, exclude?})` (`options.ts`) ordena as fontes — primeiro `prefer` na ordem recebida, depois terreno, depois não-criatura, depois criatura (menor P+T primeiro; desempate final pela ordem no campo) — e apara a lista do fim para o começo enquanto a cobertura persistir, até sobrar exatamente `manaValue(cost)` fontes. `autoPay` vira um wrapper sem preferência; testes e `castOptionFor`/`activateOptionFor` continuam chamando-o sem mudança de contrato. `paysCost(cost, sources)` (novo, exportado) confere pagamento exato — tamanho igual ao custo e cores casadas por emparelhamento bipartido (Kuhn) — para validar uma resposta explícita do controlador.
2. **`pay` substitui `payWith`.** `Choice.cast`/`Choice.activate` ganham `pay?: PaymentPreference` (`{prefer?: ObjectId[]; confirmCreatures?: boolean}`); `prefer` é só uma dica de ordem para o planejador, nunca um comando — fonte reservada que não serve é ignorada, não vira erro. `payWith` (não usado por nenhum teste, bot ou UI) foi removido, não deprecado.
3. **Decisão nova `payment`, condicional ao controlador.** Quando `confirmCreatures: true` e o plano do planejador tapa uma criatura fora de `prefer`, `finishCast`/`finishActivate` (via um `settlePayment` compartilhado em `payment.ts` novo) param num `pending: 'payment'` com a lista de fontes e a sugestão do planejador, em vez de tapar direto; a resposta (`Choice.payment.sources` ou `cancel`) é validada com `paysCost`. Nada é pago e o custo do gatilho de ativação ainda não foi taxado antes desse ponto — `finishActivate` passou a resolver a mana ANTES de tapar a própria fonte (`{T}` + sacrifício + mana continuam pagos juntos, CR 602.2h, só que depois de resolvida a decisão). Bots nunca setam `confirmCreatures`, então nunca veem essa decisão; a mesa sempre seta (mais abaixo). `reissuePending` trata `'payment'` como `'targets'` — cancela de volta para prioridade se algo mudar por baixo.
4. **`exclude` fecha a pendência de `{N},{T}:` numa fonte que também é mana.** `manaSources`/`planPayment` ganham `exclude?: ObjectId` — a própria fonte, quando o custo tem `{T}`, some da lista de pagamento porque não pode se tapar duas vezes. `activateOptionFor` e `finishActivate` passam a excluir a própria fonte simetricamente, então a opção nunca mais é oferecida e depois falha.

Mesa: `usePrompt.tsx`'s `priorityPrompt` deixa terrenos e dorks destapados clicáveis (`Interaction.reservable`, novo — clicável sem o contorno de "esta é a decisão" e sem esmaecer) para reservar antes de conjurar/ativar; Conjurar/Ativar sempre mandam `pay: {prefer: reserved, confirmCreatures: true}`, então a mesa SEMPRE pergunta antes de tapar uma criatura não reservada. Um `paymentPrompt` novo resolve essa pergunta, com "Confirmar" habilitado só quando `paysCost` (importado da engine, não reescrito na UI) aprova a seleção atual. `PlayerPublic.manaSources: ManaSource[]` (view.ts) é informação pública — o contador da barra soma dork e terreno pela mesma lista que alimenta a reserva, e não representa mais só terreno básico (comentário antigo da ADR-008 atualizado).

Consequências: `RandomController` ganhou `pay` aleatório (às vezes reserva fontes ao acaso, às vezes pede `confirmCreatures`) e responde à decisão `payment` com a sugestão ou `cancel`, exercitando o planejador e a decisão nova no fuzzer. `LinearBot` ganhou um case `'payment'` só por exaustividade de `switch` — nunca dispara, porque o bot nunca seta `confirmCreatures`. `manaPaid.cost` (evento) passa a refletir o custo efetivo (com taxa de comandante somada) via `formatManaCost` novo em `cards.ts`, em vez do `face.manaCost` cru.

## ADR-016 — Gatilhos com alvo: fila drenada em `requestPriority`, um de cada vez (supera parte da ADR-014)

Contexto: `Ability.kind: 'triggered'` já tinha `targets?: TargetSpec[]` no schema desde o M0, mas `validateScriptForM0` rejeitava qualquer script que usasse — `pushTrigger` empilhava direto, sem passar por `pending`, porque ADR-014 só precisou disso para ativadas (o controlador já está escolhendo ativar; escolher alvo cabe no mesmo gesto). Um gatilho é diferente: ele dispara sozinho, às vezes vários ao mesmo tempo (duas criaturas morrendo juntas), e só pode existir um `pending` por vez (ADR-003) — empilhar direto não dá mais pra fazer quando tem alvo pra escolher.

Decisão: `GameState.triggerQueue: QueuedTrigger[]` novo. `fireTriggers` (`ctx.ts`) continua achando e ordenando os gatilhos por APNAP exatamente como antes; a diferença é só no que faz com cada um — sem alvo, empilha na hora (`pushTrigger`, inalterado no comportamento); com alvo, enfileira (`ctx.set`, sem evento — mesma categoria de "bookkeeping" que `pending` já é). O dreno mora num único lugar: `requestPriority` (`turn.ts`), que é o ponto de convergência de todo fluxo antes de perguntar prioridade a alguém (confirmado percorrendo os ~10 pontos de chamada de `fireTriggers`/`priorityTo`/`afterPlayerAction`/`cancelCast` — todos os caminhos passam por `requestPriority` antes de voltar pro jogador). Logo depois do `checkStateBasedActions(ctx)` que já existia lá: se a fila não está vazia, tira o primeiro, calcula `legalTargets` por spec; se algum spec zerar alvo legal, o gatilho nunca vai pro stack (CR 603.3c) e o dreno segue pro próximo; senão abre `pending: 'targets'` com um `TargetChoiceContext` novo (`kind: 'trigger'`) e para aí. `finishTrigger` (`turn.ts`, mesmo padrão de `finishCast`/`finishActivate`) empilha via `pushTrigger` — que passou a receber `effect`/`targetSpecs`/`targets` direto em vez de reconstruir um `Ability`, porque a `Trigger` (a condição que disparou) não faz falta nenhuma pra empilhar — e chama `requestPriority` de novo, que drena o próximo da fila ou finalmente pergunta prioridade.

Isso aproxima CR 117.5 (SBA → gatilhos → prioridade) o suficiente sem reescrever `checkStateBasedActions` pra interlear de verdade: todo gatilho que disparou durante uma passada de SBA se acumula na fila e só é perguntado depois que a passada inteira termina — uma simplificação deliberada, não uma tentativa de modelar o loop completo. Consequência observável: se duas criaturas morrem juntas e cada uma tem um "destroy target creature" que só teria a outra como alvo legal, nenhuma das duas tem alvo quando a fila é finalmente drenada (ambas já saíram do campo) — comportamento correto pela regra, mas só porque a checagem de legalidade é preguiçosa (no dreno, não no disparo).

`Choice.cancel` é recusado para `context.kind === 'trigger'` (`engine.ts`, com erro claro) — diferente de conjurar/ativar, um gatilho com alvo legal É OBRIGADO a ir pro stack (CR 603.2/603.3b), não existe "desistir"; a UI (`usePrompt.tsx`) esconde o botão "Cancelar" nesse caso. `reissuePending` ganhou um caso novo, `reissueTriggerTargets`, pro raro caso de uma ação manual chegar enquanto o alvo de um gatilho ainda está pendente (`dispatch` não bloqueia `manual.*` por causa de outro `pending`) — recalcula `legalTargets` fresco em vez de cancelar de volta pra prioridade (que seria errado: derrubaria um gatilho obrigatório sem ele nunca ter ido pro stack); se o único alvo sumiu, aplica a mesma regra CR 603.3c.

## ADR-017 — Combate multi-fase: trample, first/double strike, menace, múltiplos bloqueadores

Contexto: `dealCombatDamage` (`turn.ts`) fazia um único passe de dano; `blockerCandidates` aceitava qualquer bloqueador elegível sem checar menace (`return true; // menace ... M1`); o excedente de dano contra bloqueadores sempre ia para o último bloqueador da lista, nunca para o jogador defensor (comentário "trample: M1"). `SUPPORTED_KEYWORDS` (`effects.ts`) não incluía as quatro keywords — agora inclui, e como cartas vanilla reais carregam a keyword bruta do Scryfall independente dessa lista, isso já ativa trample/first strike/double strike/menace em qualquer carta real do banco sem nenhum script novo (só habilidades que *concedem* a keyword via `pump` dependeriam de script).

Decisão, em quatro partes:

1. **Menace** é validado em `declareBlockers` (`turn.ts`), não em `blockerCandidates`: menace não restringe QUEM pode declarar bloqueio, só a CONTAGEM total. `declared` é agrupado por `attacker`; um atacante com `menace` bloqueado por menos de 2 criaturas lança erro (atômico, como qualquer ação inválida — ADR do contrato `apply`). Um atacante com menace não bloqueado nem entra nessa checagem. Como cada atacante só tem um defensor e só aquele defensor declara bloqueadores pra ele numa única chamada, não precisou de agregação entre assentos nem de `DecisionRequest.kind` novo.

2. **First strike / double strike** vira uma SUB-FASE dentro do step `combatDamage` já existente, não um valor novo em `STEP_ORDER`/`Step` — evita tocar `STEP_LABEL: Record<Step, string>` (`apps/desktop/src/ui/format.ts`) e toda a UI de passos por uma mecânica que só factualmente precisa de "dano em dois momentos". `TurnState.combatDamageSubstep: 'first' | 'regular' | null` novo marca isso; fica `null` sempre que nenhum participante do combate tem `first strike`/`double strike` (comportamento idêntico ao de antes desta ADR). `enterStep`'s `case 'combatDamage'` decide uma vez, ao entrar no step, se há algum `first strike`/`double strike` entre atacantes e bloqueadores (`combatParticipants`, novo); se sim, `dealCombatDamage(ctx, 'first')` e marca a sub-fase. `onPass` ganha um ramo novo, espelhando a forma do de `resolveTop` (faz uma coisa, reabre prioridade, sem avançar de step): quando a pilha esvazia e `combatDamageSubstep === 'first'`, aplica `dealCombatDamage(ctx, 'regular')` e marca `'regular'`, só então o próximo round de passe-passe cai no `nextStep` normal. SBA entre as duas fases sai de graça — já roda a cada `requestPriority`, então uma criatura morta na fase `'first'` já não existe mais quando a fase `'regular'` roda. Simplificação assumida (documentada aqui, não em comentário solto): a decisão "há first/double strike neste combate?" é tomada uma única vez, ao entrar no step — ganhar a keyword via instant a meio da rodada de prioridade da fase `'first'` (CR 702.7c) não abre uma terceira fase; não há carta no pool hoje que force isso.

3. **`dealCombatDamage(ctx, phase)`** ganha um parâmetro de fase; cada fonte de dano de combate (o atacante e cada bloqueador, independentemente um do outro) só entra no `plan` se `dealsDamageInPhase(keywords, phase)` — fonte com `first strike` ou `double strike` participa da fase `'first'`; fonte sem `first strike`, ou com `double strike`, participa da `'regular'`; uma fonte só-com-`first strike` não dá dano de novo na fase regular. Descoberta durante a implementação, não prevista no pedido original: com duas fases, um atacante *bloqueado* cujos bloqueadores morreram todos na fase `'first'` caía no mesmo `blockers.length === 0` que "nunca foi bloqueado" — bateria erroneamente no jogador mesmo sem trample (CR 510.1c diz que esse dano simplesmente se perde). Corrigido com `GameObject.blocked: boolean` novo, setado em `declareBlockers` (pro atacante que recebeu ≥1 bloqueador) e resetado em `endCombat` junto com `attacking`/`blocking` — os três pontos que constroem um `GameObject` literal (`ctx.ts`'s `moveCard` e `createToken`, `engine.ts`'s `createGame`) precisaram do campo novo.

4. **Trample**: dentro do `else` que já existia (atacante bloqueado com ≥1 bloqueador vivo), o excedente depois de atribuir letal a cada bloqueador — ordem de atribuição = ordem de iteração de `blockers` (ordem do array `battlefield`, o mesmo "ordem de declaração" que o código já assumia antes do trample existir) — vai para `{ kind: 'player', seat: a.attacking }` quando o atacante tem `trample`, em vez de se perder no último bloqueador. Decisão consciente, documentada aqui: a atribuição de dano entre múltiplos bloqueadores continua sem ser uma escolha do jogador atacante (CR 509.2 dá essa escolha; este M1 não) — não abrimos um `DecisionRequest.kind` novo só pra isso.

Consequências: cinco fixtures novas em `fixtures.ts` (`TEST_ARCHER` 2/3 reach, `TEST_RHINO` 4/4 trample, `TEST_DUELIST` 2/1 first strike, `TEST_CHAMPION` 2/2 double strike, `TEST_MARAUDER` 3/2 menace); `packages/engine/test/combat.test.ts` novo (15 casos: menace × 3, reach positivo, trample × 4 incluindo trample+deathtouch, first strike × 3 incluindo múltiplos bloqueadores, double strike × 3 incluindo double strike+trample, e um caso de sanidade confirmando que combate sem first/double strike continua de passe único). Os helpers `board`/`toAttackers`, until então locais a `combat-manual-view.test.ts`, foram promovidos para `test/helpers.ts`. Planeswalkers como alvo de dano continuam fora de escopo — `ctx.dealDamage` segue rejeitando tudo que não é criatura; dar suporte de verdade exige modelar lealdade do zero (contador próprio, SBA, reconhecimento de tipo), o que é uma ADR futura, não uma extensão desta. Nem `RandomController` nem `LinearBot` precisaram mudar — nenhum `DecisionRequest.kind` novo nesta ADR.

## ADR-018 — Ordenação de gatilhos simultâneos por controlador (`kind: 'order'`, supersede parte da ADR-016)

Contexto: `fireTriggers` (`ctx.ts`) já ordenava por APNAP entre assentos, mas dentro de um mesmo assento a ordem ficava implícita — a ordem de iteração de `state.battlefield` (timestamp de entrada), sem nenhuma escolha do controlador, ao contrário de CR 603.3b (quando o mesmo jogador controla dois ou mais gatilhos que disparam juntos, ele escolhe a ordem em que vão para a pilha). O próprio `CLAUDE.md` já citava "ordenar gatilhos" como o exemplo canônico de quando um `DecisionRequest.kind` novo é necessário.

Decisão: `GameState.triggerQueue: QueuedTrigger[]` vira `GameState.triggerBatches: TriggerBatch[]` (`state.ts`) — um `TriggerBatch { controller, items: QueuedTrigger[], ordered: boolean }` por corrida contígua de mesmo controlador dentro de UMA chamada de `fireTriggers`; a ordenação por APNAP que já existia deixa essas corridas contíguas de graça. `fireTriggers` (`ctx.ts`) para de decidir na hora se cada gatilho empilha direto ou vai para a fila de alvo — em vez disso, agrupa `found` em lotes e empilha CADA LOTE em `triggerBatches`, com ou sem alvo dentro dele. Um lote de 1 item nasce `ordered: true` (comportamento idêntico a antes desta ADR, já que não há nada pra ordenar). `drainTriggers` (`turn.ts`, renomeado de `drainTriggerQueue`, chamado do mesmo lugar em `requestPriority`) olha o lote do topo: se `!ordered`, abre `pending: 'order'` (`items: {id, label}[]`, `id` é só o índice dentro do lote, não um contador global) e para aí; só depois de `finishOrder` congelar a ordem escolhida (`Choice.order: number[]`, uma permutação validada — tamanho certo, sem repetição, sem índice fora do intervalo) é que o dreno continua, tirando um item de cada vez do lote já ordenado — sem alvo empilha na hora (`pushTrigger`) e o loop continua no MESMO lote; com alvo abre `pending: 'targets'` de novo, exatamente como a ADR-016 já fazia. `Choice.cancel` é recusado para `kind: 'order'` (`engine.ts`, mesma lógica da ADR-016 pro alvo de gatilho — CR 603.3b não dá opção de não ordenar).

Consequência colateral aceita: gatilhos sem alvo deixam de empilhar sincronamente dentro de `fireTriggers` — agora esperam `drainTriggers` como os com alvo já esperavam desde a ADR-016. O estado final não muda, só a posição exata do evento `triggerPushed` na sequência de `steps[]`; a suíte inteira (`packages/ai/test/bots.test.ts`'s fuzzer incluído) passou sem alteração depois desse sub-passo isolado, antes de empilhar o agrupamento por cima.

Escopo documentado, não uma lacuna: o agrupamento só enxerga gatilhos simultâneos DENTRO de uma chamada de `fireTriggers`. Duas criaturas do mesmo controlador morrendo "ao mesmo tempo" via um sweep (`TEST_SWEEPER`) disparam `fireTriggers({on:'dies',...})` uma vez por criatura — cada `moveCard` chama por conta própria —, não são agrupadas entre si; é uma limitação pré-existente de como o motor modela "simultaneidade" de SBA, ortogonal a esta ADR.

Fixture nova: `TEST_ORACLE` (`fixtures.ts`), duas habilidades no mesmo `beginningOfUpkeep` — uma sem alvo (`gainLife`), uma com (`dealDamage`, "any target") —, bastando um único permanente para exercitar um lote de tamanho 2. `packages/engine/test/triggers.test.ts` ganhou 5 casos novos cobrindo as duas ordens possíveis, a rejeição de `cancel` e de permutação inválida. `view.ts`'s `isFullDecision` ganhou `'items' in p`; `test/helpers.ts`'s `passUntil` responde com a ordem identidade; `RandomController` ganhou uma permutação aleatória (Fisher–Yates) e `LinearBot` a ordem identidade, mesmo padrão do `case 'payment'` da ADR-015 (exaustividade de `switch`, sem heurística de verdade). A mesa (`apps/desktop/src/ui/usePrompt.tsx`) ganhou um `orderPrompt`: clicar nos itens na ordem desejada, sem botão de cancelar.

## ADR-019 — Descarte no cleanup: `kind: 'discard'`, só o assento ativo (CR 514.1)

Contexto: `cleanup` (`turn.ts`) zerava dano/modificadores/reveals e ia direto pro próximo turno, sem checar limite de mão (comentário "hand-size discard: M1", também na lista negativa do `CLAUDE.md`). CR 514.1 é específico: só o jogador ATIVO é avaliado no cleanup do PRÓPRIO turno — um oponente com mão grande nunca é perguntado no cleanup de outro assento; ao longo de duas rodadas todo mundo passa pelo próprio cleanup, então o efeito prático diverge só no timing, não no resultado.

Decisão: `DecisionRequest.kind: 'discard'` novo (`{count, candidates}`, molde idêntico ao `'bottom'` da ADR-013 — descartar as `count` cartas certas dentre a mão inteira). `TurnState.discardPending: Seat[]` novo, mesma forma de `blockersPending`, mas populado com no máximo o assento ativo — desenhado como fila (não um único `Seat | null`) porque é infraestrutura barata de deixar pronta para uma futura carta "cada jogador descarta a mão", sem mudar a forma depois. `Ruleset` ganha `maxHandSize(playersCount)` (7 para Commander e freeform) — deliberadamente separado de `GameConfig.handSize`/`GameState.handSize` (tamanho da mão inicial do mulligan, ADR-013): mesmo valor hoje, conceito diferente; acoplar os dois faria uma variante de mulligan com mão de 6 mudar silenciosamente o limite de descarte.

O step `cleanup` (`turn.ts`) foi reordenado: descarte primeiro (CR 514.1, `beginCleanupDiscard` → `askNextDiscard` → `declareDiscard`), a lógica que já existia (zera dano/deathtouch, expira reveals e modifiers "until end of turn") virou `finishCleanup`, chamada só depois que `discardPending` esvazia — CR 514.2 realmente vem depois do 514.1. Sem pilha, sem prioridade nesse ponto — o motor já não modelava isso mesmo antes desta ADR, e nada aqui muda isso. `declareDiscard` valida contagem exata, sem repetição e presença na mão (mesmo trio de checagens do `chooseBottom`), move cada carta via `moveCard(ctx, id, 'graveyard', 'discard')` — `MoveReason: 'discard'` já existia em `events.ts`, sem uso até agora — e emite um evento `discarded` resumindo o lote, no mesmo padrão de `cardsBottomed`.

Consequências: `losePlayer` ganhou mais um filtro (`discardPending`), simétrico ao de `blockersPending`. `reissueDiscard` recalcula `count` a partir da mão atual sempre que uma ação manual muda algo com a decisão ainda pendente — se um `manual.moveCard` já fechou a diferença, a pendência cai e o cleanup segue sem perguntar nada. `RandomController` ganhou descarte aleatório; `LinearBot`, a mesma heurística de `bottom` (descarta pelo `manaValue` decrescente, guardando terrenos). A mesa ganhou um `discardPrompt`, mesmo molde do `bottomPrompt`. `apps/desktop/test/drive.test.ts`'s "humano preguiçoso" precisou de um `case 'discard'` a mais — é o primeiro teste a *observar* o descarte acontecendo em jogo real, não só construído a dedo: um humano que só passa desde sempre acumula mão e eventualmente é obrigado a descartar antes de perder por decked/dano. `packages/engine/test/discard.test.ts` novo, 9 casos, incluindo um que pina explicitamente "assento não-ativo não é perguntado no cleanup de outro assento" contra regressão futura.

Consequências: `resolveTop` não mudou — o fizzle-check de CR 608.2b (alvo escolhido que virou ilegal até a resolução) já era genérico por `targetSpecs`/`targets`, só o comentário que dizia "gatilho nunca tem alvo" ficou desatualizado. `RandomController`/`LinearBot` não mudaram — ambos já liam `context.effect`/`req.legal` de forma genérica pra `'targets'`, sem olhar `context.kind`, então um gatilho com alvo já entra no fuzzer sem código de IA novo (`packages/ai/test/bots.test.ts` ganhou uma passada de fuzzer dedicada, `TRIGGERED_DECK`). Duas fixtures novas: `TEST_AVENGER` ("dies: deal 2 damage to any target" — "any target" sempre tem jogador como alvo legal, então nunca esbarra em CR 603.3c) e `TEST_TRAPPER` ("dies: destroy target creature" — alvo por seletor, que pode legalmente zerar, usado pra testar CR 603.3c e o `reissueTriggerTargets`).

## ADR-020 — Declaração visual de bloqueadores; campo sem reposicionamento livre

Contexto: o prompt de bloqueadores listava pares em botões na barra inferior, separado das cartas às
quais se referia. Isso deixava pouco claro quem estava atacando e qual criatura bloqueava qual,
principalmente com vários atacantes ou múltiplos bloqueadores. Um protótipo posterior tentou também
reordenar permanentes com uma snap grid, mas passou a competir pelo mesmo gesto de arraste, alterou a
disposição responsiva das zonas e permitiu estados visuais confusos sem qualquer significado na
engine.

Decisão: durante `pending: 'blockers'`, a mesa mantém os atacantes destacados, permite arrastar uma
criatura candidata até um atacante presente em `canBlock` e desenha setas SVG para as atribuições
provisórias. Clicar primeiro no bloqueador e depois no atacante é uma alternativa ao arraste. As
atribuições podem ser removidas ou limpas e só atravessam a fronteira do Worker quando o jogador
confirma o `Choice.blockers` completo. Isso é projeção de UI das opções enumeradas da ADR-003, não
uma nova regra e nem um novo `DecisionRequest.kind`.

Terrenos e não-terrenos permanecem em suas linhas horizontais derivadas de `PlayerView`, sem posição
ou ordem manual persistida. Assim, o único arraste sobre cartas do campo tem significado de regra
durante a decisão de bloqueadores; fora dela, as cartas são imóveis. Se organização manual voltar,
precisa de um gesto que não concorra com escolhas de jogo e de um protótipo específico para o layout
de quatro assentos.

## ADR-021 — O produto é uma mesa de Commander a 4 online; IA vira ferramenta de teste (supersede a ordem dos pilares)

Contexto: o projeto nasceu como "runner local com IA em escopo controlado" — três pilares em que o
terceiro era bot para deck linear e Horde, e o caso de uso declarado era playtest solo e contra bots.
Isso moldou decisões que hoje custam: o pool scriptado (M2) existe majoritariamente para o bot ter o
que jogar, porque um humano já jogaria a mesma carta como papelão (ADR-004); a álgebra de efeitos é
dimensionada "pelas cartas dos decks de bot/Horda" (ADR-005); a mesa foi construída para dois
assentos com um bot no assento 1. Só que o uso real pretendido é outro: quatro amigos jogando
Commander, cada um na sua casa, na sua máquina. Contra esse uso, bot não é a feature — é andaime.

Decisão, em três partes:

1. **Os pilares passam a ser, nesta ordem: (1) mesa de 4 assentos com regras confiáveis, (2) UI/UX
   polida, (3) banco de cartas local.** IA sai da lista de pilares. `packages/ai` continua existindo
   e continua obrigatório, mas como *ferramenta de teste*: `RandomController` é o fuzzer que prova
   que a engine nunca aceita ação ilegal, e `LinearBot` passa a servir para preencher assento vazio
   quando não há quatro pessoas. `HordeController` e perfis de bot por deck vão para V2.

2. **Multiplayer é online de verdade, com host autoritativo** — não hotseat. Um dos amigos hospeda a
   engine; cada cliente manda `Action` e recebe de volta os `ViewStep[]` da SUA projeção mais o
   `pending` que lhe cabe. Isso não é uma arquitetura nova: é a fronteira do Worker (ADR-001) com um
   transporte diferente. Três coisas que já existiam por outro motivo passam a carregar o
   multiplayer, e por isso viram compromissos, não conveniências:
   - `project(state, viewer)` (ADR-007) deixa de ser higiene de arquitetura e vira **fronteira de
     segurança**: o que não atravessa a projeção é o que o cliente não pode trapacear. `pending`
     completo só para o assento decisor deixa de ser detalhe e vira requisito — as opções de `cast`
     de um assento revelam a mão dele.
   - `PlayerController` (contrato 3) já devolve `Promise<Choice>`, então um controlador remoto cabe
     no contrato **sem nenhuma mudança de assinatura**: a latência da rede ocupa o mesmo lugar que a
     latência de um humano decidindo.
   - log de ações + seed (ADR-002) deixa de servir só a undo/replay e vira o mecanismo de
     **reconexão e ressincronização**: quem cair reconstrói o estado do zero em vez de receber um
     dump.

3. **O pool scriptado é rebaixado; mana sobe no lugar.** Com humano em todo assento, papelão
   (ADR-004) deixa de ser concessão e vira o mecanismo principal: carta sem script continua sendo
   conjurável, resolvida à mão por ações `manual.*` que passam pela engine e geram evento. Script
   vira automação — conforto —, não pré-requisito para a carta existir na mesa. **A exceção é mana,
   e ela é dura:** `Action` (`actions.ts`) não tem `manual.addMana` e a engine não tem pool de mana,
   então `manaSources`/`planPayment` são o único caminho para pagar um custo. Uma fonte de mana que
   a engine não enxerga — Sol Ring (mais de um mana por ativação, barrado por `validateScriptForM0`),
   Command Tower ("uma cor qualquer"), Arcane Signet, qualquer terreno sem tipo básico — é um
   permanente morto, sem contorno manual. Deck real de amigo tem dez a quinze dessas. Ampliar o
   modelo de mana é, portanto, pré-requisito de "os amigos trazem os decks deles", enquanto ampliar
   o pool de efeitos scriptados não é.

Consequências: `docs/ROADMAP.md` foi reescrito em torno de V1 (mesa de 4 → rede → mana de EDH real →
decks dos amigos → regras que quatro pessoas notam), com o M4 de IA marcado como V2. Os marcos
M0–M3/M5 permanecem com a numeração antiga porque comentários no código e em `rules/format.ts`
citam "M1"/"M4" — reciclar número faria comentário existente mentir. A engine já é mais multiplayer
do que a mesa (`attackerCandidates` devolve `defenders: Seat[]`, `blockersPending` é fila de
assentos, `commanderDamage` é `Record<CardId, number>`, `skipFirstDraw: (n) => n === 2` distingue
multiplayer desde sempre); o que é 1v1 é a UI — `HUMAN_SEAT`/`BOT_SEAT` em `setup.ts`, o
`defenders[0]` de `attackersPrompt`, os dois bundles de `BUNDLES[0]`/`[1]`. Consequência social, e
não técnica, que precisa ficar escrita: enforcement híbrido com quatro humanos só funciona porque
são amigos — papelão resolvido à mão é confiável entre pessoas que se conhecem, e seria indefensável
entre estranhos. O antídoto disponível é o log: toda ação `manual.*` gera evento e aparece no
histórico de todo mundo, então o que foi feito à mão é auditável por quem está na mesa. Um modo
competitivo contra desconhecidos seria outro produto, e exigiria fechar o papelão — não é o que se
está construindo.

## ADR-022 — Mana de EDH real: quantidade separada de tipo, `{C}` como tipo e fim de "uma fonte, um mana" (supersede o modelo de mana da ADR-008/ADR-014/ADR-015)

Contexto: a ADR-021 promoveu mana a pré-requisito de "os amigos trazem os decks deles", porque é a
única regra que o humano NÃO contorna à mão — `Action` não tem `manual.addMana`, não existe pool, e
`manaSources`/`planPayment` são o único caminho para pagar custo. O modelo que existia cobria
exatamente um formato de fonte: terreno com tipo básico, ou `{T}: Add <uma cor>`. Quatro coisas
ficavam de fora, e um deck real de Commander tem dez a quinze delas:

1. **Mais de um mana por ativação.** `validateScriptForM0` rejeitava `produces.length !== 1`, então
   uma partida com Sol Ring no deck nem começava — o erro estourava em `createGame`.
2. **`{C}` incolor.** `Color` é W/U/B/R/G e `parseManaCost` jogava `C` em `unsupported`, então
   colorless não cabia nem na produção (Boreal Druid, Manakin) nem no custo (`{1}{C}`).
3. **"Uma cor qualquer".** `produces: Color[]` significava "cores que a fonte pode fazer" para
   `manaSources` e "quantidade por ativação" para o validador. As duas leituras brigam: Birds of
   Paradise com cinco cores era lido como uma fonte de cinco manas.
4. **Terreno sem tipo básico.** `manaSources` tratava terreno e não-terreno em ramos separados e só
   olhava `BASIC_TYPE_COLOR[subtype]` no ramo de terreno, então um `kind: 'mana'` num terreno era
   invisível — Command Tower, Wastes, e toda dual.

Decisão, em cinco partes:

1. **`ManaType = Color | 'C'` (`cards.ts`), e `ManaCost.pips` passa a ser `Record<ManaType, number>`.**
   Colorless não é uma cor: um pip `{C}` só é pago por mana incolor, enquanto genérico aceita
   qualquer mana, incolor incluído. `parseManaCost` reconhece `{C}`, `manaValue` soma os seis tipos e
   `formatManaCost` emite genérico → `{C}` → coloridos (a ordem em que a carta real imprime, e a
   ordem antiga para todo custo sem `{C}`). X, híbrido, phyrexiano e snow continuam em `unsupported`,
   como a ADR-015 deixou — não entram nesta ADR.

2. **`produces: Color[]` vira `produces: ManaYield[]`, com `ManaYield { amount, types }`
   (`effects.ts`).** É a mudança de schema que o conflito pedia: `amount` é quantidade, `types` são
   as opções de tipo daquele mana. Sol Ring é `[{ amount: 2, types: ['C'] }]`, Command Tower é
   `[{ amount: 1, types: ['W','U','B','R','G'] }]`, Llanowar Elves continua sendo um mana de uma cor.
   `manaUnits(produces)` expande isso em "um item por mana", que é a forma que o pagamento consome.
   O que `ManaYield` deliberadamente NÃO diz, e por isso deixa cartas de fora (listado no cabeçalho
   de `scripts.ts`): amarrar vários manas à MESMA escolha (Gilded Lotus, "three mana of any one
   color"), tipos que dependem do estado (Fellwar Stone, Command Tower/Arcane Signet com identidade
   do comandante) e habilidade de mana com efeito colateral (Ancient Tomb).

3. **`ManaSource.colors: Color[]` vira `ManaSource.mana: ManaType[][]` (`options.ts`) — a invariante
   "uma fonte, um mana" morre aqui.** Cada entrada é UM mana e lista os tipos que aquele mana pode
   ser; o tamanho da lista é quanto a fonte rende. `manaSources` deixa de ter ramos separados para
   terreno e não-terreno: agora todo permanente destapado passa pelo mesmo `tapYield`, que junta a
   habilidade intrínseca do tipo básico (CR 305.6) com as habilidades `kind: 'mana'` do script.
   Efeito colateral corrigido de graça: enjoo de invocação (CR 302.6) agora é checado ANTES de
   derivar a produção, então um terreno que também é criatura (tipo Dryad Arbor) deixa de tapar no
   turno em que entrou — o ramo de terreno antigo pulava essa checagem.
   Duas habilidades de mana na mesma face colapsam numa só quando cada uma rende exatamente um mana
   (a união dos tipos, que é a leitura correta: uma tapada, um mana de qualquer das opções). Quando
   uma delas rende mais de um, a maior ganha, e `unsupportedScriptFeatures` recusa esse script — é
   uma limitação ESCOLHIDA, não silenciosa: "qual habilidade de mana?" seria uma decisão, e
   habilidade de mana não pode abrir decisão (CR 605.3a, ADR-014). Continua sem pool e continua fora
   da pilha.

4. **`paysCost` troca tamanho por minimalidade.** Era `sources.length !== manaValue(cost)` — o que só
   funcionava porque cada fonte valia um mana. Agora "nada faltando e nada sobrando" é: o conjunto
   cobre o custo E nenhuma fonte pode ser removida sem deixar de cobrir. Com fontes de um mana isso é
   literalmente a regra antiga; com Sol Ring, pagar `{1}` com ele sozinho é legal e o segundo mana se
   perde (sem pool, não há onde guardar). O emparelhamento bipartido (Kuhn) da ADR-015 continua, só
   que sobre MANAS e não sobre fontes, com `ManaType` no lugar de `Color` — é ele que põe o mana de
   "qualquer cor" no pip que precisa dele em vez de chutar o primeiro tipo.

5. **`planPayment` planeja duas ordens e escolhe entre elas.** Com fonte de mais de um mana, "gastar
   o mana mais barato" e "tapar menos permanentes" param de concordar: para `{1}`, o Forest é a
   fonte certa e Sol Ring desperdiçaria um mana; para `{2}` com dois Forests na mesa, Sol Ring é a
   fonte certa e os dois Forests ficam livres para um instant. Uma ordem de preferência estática não
   resolve as duas, então `trimToMinimal` roda sobre duas ordens — `cautiously` (terreno, depois
   artefato, depois criatura; rendimento menor primeiro; menos opções de cor primeiro; menor corpo
   primeiro) e `efficiently` (criatura por último, rendimento MAIOR primeiro) — e `comparePlans`
   escolhe: menos criatura tapada, depois menos permanente tapado, e empate fica com a cautelosa,
   que é a que respeita a ordem do `prefer`. A semântica da ADR-015 sobrevive inteira: `prefer` é
   dica de ordem nas duas passadas, `confirmCreatures` continua abrindo `pending: 'payment'` antes de
   tapar criatura não reservada, e bot continua nunca vendo essa decisão.

`validateScriptForM0` virou `unsupportedScriptFeatures` (`effects.ts`): o nome citava uma lista
negativa que não é mais a fronteira — o que a função reporta são os limites da engine. Pontos de uso
atualizados em `createGame` (`engine.ts`) e no instalador (`scripts/script-cards.ts`); além das
checagens antigas, agora recusa `produces` vazio, `amount` não-inteiro ou menor que 1, `types` vazio,
tipo desconhecido, e duas habilidades de mana onde alguma rende mais de um mana.

Consequências: nenhum `DecisionRequest.kind` novo, então nem `RandomController` nem `LinearBot`
mudaram — escolher a cor de um mana de "qualquer cor" NÃO é uma decisão do controlador, é o
emparelhamento que resolve dentro do pagamento (perguntar exigiria um `pending`, e habilidade de mana
não pode ter um). O fuzzer ganhou um deck (`MANA_DECK` em `bots.test.ts`) com as quatro formas novas.
Seis fixtures novas em `fixtures.ts`: `TEST_OBELISK` (`{T}: Add {C}{C}`), `TEST_NEXUS` (terreno sem
tipo básico, "qualquer cor"), `TEST_PLUMAGE` (a mesma produção num corpo de criatura, para
`confirmCreatures` e enjoo), `TEST_GROVE` (tipo básico MAIS habilidade de mana, o caso do colapso) e
`TEST_SENTINEL` (`{1}{C}` no custo). `packages/engine/test/mana.test.ts` novo, 25 casos.
`PlayerPublic.manaSources` continua público e continua alimentando o contador da barra e a reserva de
fontes, mas o contador passa a contar MANA e não permanente — `manaSourceSymbols`/`pipClass`
(`apps/desktop/src/ui/format.ts`) desenham um pip por mana, com `*` para "qualquer cor".

Pool scriptado: 15 entradas novas em `packages/cards/src/scripts.ts`, todas com `oracleText` lido de
`data/cards.sqlite` (ADR-012 — nenhuma escrita de memória) — Sol Ring, Ur-Golem's Eye, Thran Dynamo,
Palladium Myr, Boreal Druid, Manakin, Wastes, Birds of Paradise, o ciclo Gold/Silver/Leaden/Copper
Myr, e Mind Stone/Hedron Archive/Dreamstone Hedron (habilidade de mana mais `{N},{T}, sacrifique:
compre`). `installBasicLands` (`scripts/script-cards.ts`) passou a exigir texto vazio ou só o
lembrete entre parênteses — `({T}: Add {G}.)` — porque Wastes é um Basic Land cujo texto é uma
habilidade DE VERDADE e a passada de básicos o sobrescreveria com `{ abilities: [] }`, fazendo-o
tapar para nada.

## ADR-023 — Mesa de quatro assentos: lista de assentos com controlador, oponentes em linha e defensor como parte da declaração de atacantes

Contexto: a engine já era multiplayer e a mesa não. `attackerCandidates` (`turn.ts`) devolve
`defenders: Seat[]`, `TurnState.blockersPending` é fila de assentos ordenada a partir do ativo,
`commanderDamage` é `Record<CardId, number>` por comandante e `Ruleset.skipFirstDraw` já distinguia
`n === 2` de multiplayer. O 1v1 estava todo do lado de fora: `setup.ts` exportava `HUMAN_SEAT = 0` e
`BOT_SEAT = 1`, `useTable.ts` mandava `bots: [{ seat: 1, profile: 'linear' }]` fixo, `Table.tsx`
desenhava exatamente duas `<section>` e `attackersPrompt` (`usePrompt.tsx`) usava `defenders[0]`
porque com dois assentos só existe um defensor. Contra a ADR-021, o layout dos quatro tabuleiros é a
maior incógnita de UX do projeto, então ele vem ANTES da rede: é melhor descobrir que quatro campos
não caem na tela com bots preenchendo assento do que com quatro amigos esperando.

Decisão, em quatro partes:

1. **Assento com controlador, não papéis nomeados.** `setup.ts` passa a exportar `SEATS` (quatro),
   `YOU` (o assento que ESTE cliente joga) e `BOT_SEATS` (`SEATS` menos `YOU`). `useTable.ts` manda
   `bots: BOT_SEATS.map(…)` — todo assento sem gente ganha um `LinearBot`, e com quatro pessoas a
   lista fica vazia sem tocar em código. `HUMAN_SEAT`/`BOT_SEAT` foram REMOVIDOS, não deprecados:
   um nome que afirma "este assento é do bot" é exatamente a suposição que a V1.2 precisa não ter.
   `drive.ts` não mudou uma linha — ele já dirigia qualquer assento com controlador e parava em
   qualquer assento sem, que é o que torna a troca barata.

2. **Um deck por assento, ciclando os que existem.** Há menos decks do que assentos em todos os
   estados que existem hoje (dois bundles exportados, três listas de fixtures, quatro assentos), e
   `tableSetup` cicla (`BUNDLES[seat % BUNDLES.length]`) em vez de se recusar a começar. O fallback
   para `fixtures` se houver menos de dois bundles (ADR-011) continua: a mesa TEM de rodar sem
   decks de exemplo. Os cinco bundles de exemplo agora entram no git (arte continua URL, não
   JPEG). Quatro decks escolhidos por quatro pessoas é V1.4.

3. **Oponentes em linha no topo, você embaixo.** `Table.tsx` ganhou `SeatPanel` e desenha
   `.seats--{n}` com uma coluna por oponente, onde `n` vem da VIEW e não de `SEATS` — uma partida de
   dois assentos continua desenhando um campo largo. Três tabuleiros na largura de um exigem carta
   menor (`--w: 74px`) e rótulo de zona mais curto; o seu mantém o tamanho cheio, e a linha de cima
   recebe a fração menor da altura (`0.8fr` contra `1fr`). Com quatro assentos, posição deixa de
   dizer de quem é a zona: os grupos de cemitério/comando da sidebar passaram a ser um por assento,
   rotulados com o nome do jogador, e a `.reference-zones` rola. O `.seat.is-active` marca de quem é
   o turno no próprio campo. Foi REJEITADO o layout em cruz (um oponente em cada borda, estilo mesa
   física): com a sidebar ocupando a direita e a barra de prompt a base, sobrariam faixas verticais
   de menos de 200px para dois dos oponentes — ilegível é o único resultado inaceitável aqui.

4. **O defensor entra na declaração de atacantes, como par.** `attackersPrompt` guarda
   `Map<ObjectId, Seat>`: a escolha é o par (atacante, defensor), que é o que CR 508.1a manda e o
   que `Choice.attackers` já aceitava. O gesto na mesa é o **mesmo idioma da ADR-020**: arrastar uma
   criatura candidata até a barra do oponente (`data-seat`) ou até um planeswalker no campo, com
   setas SVG provisórias (`AttackArrows`); clicar para armar e depois clicar no alvo é a alternativa.
   As atribuições só atravessam o Worker no confirm do `Choice.attackers` completo. Cada par aparece
   como chip `Criatura → Jogador|PW` (Limpar / Confirmar no prompt). Foi REJEITADO o fluxo anterior
   "focar o defensor na barra, depois toggle nas criaturas" como gesto principal — contra-intuitivo
   ao lado do drag de bloqueadores. `Interaction.attack` carrega assignments, walkers, `canAttack` e
   o armado; `players: { choosable, focused, onPlayer }` permanece para outros prompts que precisem
   de clique em assento, mas deixa de ser o caminho do declare-attackers. Continua sendo projeção
   das opções enumeradas (ADR-003), sem `DecisionRequest.kind` novo. Foi REJEITADO focar defensor
   por chip por atacante (um seletor dentro de cada par): com sete atacantes a barra de prompt
   viraria uma planilha.

Bloqueio não precisou de nada: `pending: 'blockers'` é perguntado a um assento de cada vez e a mesa
já só renderiza prompt do `pending` que é seu, então "bloqueio do assento defensor da vez" caiu de
graça. `CombatArrows.tsx` mede por `[data-object-id]` (e, no ataque, `[data-seat]`) dentro do
`.table__body`, que contém os quatro campos, então as setas ligam cartas e barras certas.

Consequências: `packages/engine/test/multiplayer.test.ts` novo (8 casos) — defensores oferecidos,
ataque dividido entre dois jogadores, recusa de defensor não oferecido, assento que já perdeu sai da
lista, fila de bloqueio na ordem a partir do ativo e só para quem foi atacado, defensor sem criatura
nunca perguntado, e dois comandantes contando separado no mesmo alvo. `helpers.ts` ganhou
`multiplayerConfig`. A lógica do par e do gesto virou `apps/desktop/src/ui/attackAssign.ts`, puro e
testado (`attackAssign.test.ts`, inclusive `resolveAttackGesture`), no mesmo espírito do
`blockAssign.ts` da ADR-020 — o prompt é React e não é testado, o gesto é. `drive.test.ts` mudou de
duas formas que valem registro: os bots
agora são `BOT_SEATS`, e a mão de abertura na main1 passou de 7 para 8 cartas, porque `skipFirstDraw`
só vale para dois jogadores — a mesa de quatro compra na primeira vez. A barra de jogador passou a
mostrar o dano de comandante recebido por comandante (`playerbar__cmd`, chip vermelho em 21), que é a
informação que uma mesa de Commander não pode esconder e que com dois assentos ninguém sentia falta.
Pendências que a mesa de quatro deixa explícitas: só um assento é humano (o transporte ainda é
`postMessage`, ADR-021 item 2), os decks dos assentos 2 e 3 repetem os dos assentos 0 e 1 enquanto
houver dois bundles, e a mão dos oponentes continua desenhada como cartas viradas para baixo, o que
gasta uma linha de altura por oponente para dizer o que a barra já diz em número.

## ADR-024 — Fontes de mana computadas: identidade de cor do comandante e terrenos alheios

Contexto: a ADR-022 separou quantidade de tipo em `ManaYield { amount, types }`, mas `types`
continuava sendo uma lista fixa escrita no script — o cabeçalho de `scripts.ts` documentava
explicitamente por que Command Tower, Arcane Signet, Fellwar Stone, Exotic Orchard e Reflecting Pool
ficavam de fora: identidade de cor do comandante não é uma lista fixa, e `manaSources` lia um
permanente de cada vez, nunca os terrenos dos outros jogadores. Das lacunas que sobraram da V1.3 (X no
custo e mana híbrido; fonte com custo de ativação diferente de `{T}`; e estas duas), esta é a que não
pede pool nem decisão nova — só pede que `types` vire resolvível contra `GameState` em vez de só
estático.

Decisão, em cinco partes:

1. **`ManaYield.types` generaliza para `ManaType[] | ComputedManaTypes` (`effects.ts`)**, com
   `ComputedManaTypes = { kind: 'commanderIdentity' } | { kind: 'lands'; controller: 'self' |
   'opponents' }`. `commanderIdentity` cobre Command Tower e Arcane Signet; `lands` com
   `controller: 'opponents'` cobre Fellwar Stone e Exotic Orchard; `controller: 'self'` cobre
   Reflecting Pool — mesmo mecanismo, terrenos do próprio controlador em vez dos adversários.
   `manaUnits` deixa de resolver tipo, vira só expansão de quantidade (`(ManaType[] |
   ComputedManaTypes)[]`); `unsupportedScriptFeatures` passa a checar só o FORMATO — ramo array faz
   as checagens de sempre, ramo computado checa que `kind` é conhecido — e continua sem receber
   `GameState`, então nunca resolve de verdade.

2. **A resolução mora em `options.ts`**, que tem `state` e assento e `effects.ts` não:
   `commanderIdentity(state, seat)` une `colorIdentity` de todo `state.players[seat].commanders`
   (partner de graça, sem checagem especial de quantidade); `landColorsControlledBy(state, seats,
   excludeObjectId)` varre `state.battlefield` filtrado pelos assentos pedidos e soma
   `staticLandColors` de cada terreno; `staticLandColors` lê SÓ produção estática (tipo básico mais
   habilidade `kind: 'mana'` com `types` em lista) e nunca a habilidade computada de outro terreno —
   é isso que impede dois Reflecting Pool (ou duas Fellwar Stone) de se referenciarem em loop, por
   construção, não por caso especial. `resolveManaUnits` faz a ponte: resolve cada unidade do modo e
   descarta as que resolvem para zero opções de cor.

3. **Achado durante a implementação**: sem o descarte do item 2, `coverable` (`options.ts`) tem um bug
   real — ele conta `pool.length` para cobrir mana genérico sem checar se cada unidade tem ao menos
   uma opção de cor, então uma unidade `[]` ainda ocupa uma vaga no pool. Sem o cuidado certo, um
   Command Tower sob comandante incolor pagaria `{1}` genérico de graça. A correção fica na origem, em
   `tapYield`: se um modo inteiro resolve vazio ele não entra em `modes`, e sem modo a fonte não
   aparece em `manaSources()` — o mesmo caminho que "nenhum modo encontrado" já seguia.
   `coverable`/`paysCost` não mudaram uma linha. O teste de regressão em `mana.test.ts` prova isso:
   `planPayment(state, seat, parseManaCost('{1}'))` é `null` com só um Command Tower e um comandante
   incolor no campo.

4. **Sem cache.** `commanderIdentity`/`landColorsControlledBy` recalculam a cada chamada, mesma
   postura de `computeCharacteristics` — a escala (quatro jogadores, dezenas de permanentes) não
   justifica um campo derivado a sincronizar com Immer.

5. **Cinco scripts novos em `scripts.ts`** (`commanderIdentitySource`/`landColorSource`, ao lado de
   `manaDork`/`colorlessRock`/`anyColorSource`): Command Tower, Arcane Signet, Fellwar Stone, Exotic
   Orchard, Reflecting Pool. `pnpm cards:script` confirmou os cinco textos de oracle contra
   `data/cards.sqlite` (ADR-012) sem precisar de correção nenhuma.

Consequências: nenhum `DecisionRequest.kind` novo — mesmo argumento da ADR-022, quem resolve "qual
cor" é o casador dentro do pagamento, não o controlador. `apps/desktop` intocado: a view já recebe
`ManaType[][]` resolvido antes de cruzar a fronteira do Worker, e `manaSourceSymbols`
(`apps/desktop/src/ui/format.ts`) já era genérico sobre `unit.length`. Quatro fixtures novas em
`fixtures.ts` — `TEST_COMMAND_TOWER`, `TEST_FELLWAR_STONE`, `TEST_REFLECTING_POOL` e
`TEST_COMMANDER_COLORLESS` (o caso do comandante sem cor, tipo Kozilek) — e 15 casos novos em
`mana.test.ts` (40 no arquivo, contra 25 da ADR-022). Ficam de fora, cada uma esperando a própria ADR:
X no custo e mana híbrido, e fonte com custo de ativação diferente de `{T}` (Signets, Lotus Petal,
filter lands) — esta última a mais arriscada das três que sobraram da V1.3, por exigir algum
encadeamento de fontes sem virar pool manual exposto.

## ADR-025 — X no custo de mana: enumerado antes do alvo, dobrado em `generic` antes do pagamento

Contexto: `parseManaCost` jogava `X` no mesmo balde `unsupported` que híbrido, phyrexiano e snow
(ADR-015), e `paysCost`/`planPayment` recusam qualquer custo com `unsupported` não vazio —
consequência: `castOptionFor` nunca oferecia a carta. Diferente de um efeito sem script (papelão,
ADR-004), mana é a única exceção dura do enforcement híbrido (CLAUDE.md): não existe `manual.addMana`
nem pool, então uma carta com `{X}` era permanente morto, ponto. Das lacunas que sobraram da V1.3, é a
que exige uma decisão nova — as outras duas (fonte com custo ≠ `{T}`, mana filtrado) continuam de fora,
cada uma esperando a própria ADR.

Decisão, em seis partes:

1. **`ManaCost` ganha campo `x: number`** (`cards.ts`), contando quantos símbolos `{X}` o custo
   impresso tem — `{X}{X}{R}` é `x: 2`, uma escolha paga duas vezes. `unsupported` fica só com o que
   continua impagável (híbrido/phyrexiano/snow). `manaValue` continua ignorando `x` (CR 202.3b: X vale
   0 fora da pilha) — não mudou uma linha.

2. **Invariante de segurança, porque a anterior criava uma armadilha**: um custo `{X}` cru tem
   `manaValue() === 0`, e `planPayment` trata custo zero como "pago sozinho" (`return []`) — sem
   guarda, X pagaria de graça. `paysCost` (`options.ts`) e `planPayment` passam a testar
   `cost.unsupported.length || cost.x > 0`; nenhuma delas jamais vê um custo com X não dobrado.

3. **`withX(cost, x)` (`cards.ts`)** dobra o valor escolhido em `generic` e devolve `x: 0` — a única
   forma que `paysCost`/`planPayment` aceitam. Roda nos MESMOS dois pontos onde a taxa de comandante já
   muta `cost.generic` (`finishCast`/`castOptionFor`, e os equivalentes de ativada) — precedente restrito
   de propósito: X aqui é o conjurador escolhendo o próprio custo, nunca um objeto alheio alterando o
   custo de outro (CR 601.2e, modificador de custo, continua na lista negativa do CLAUDE.md). Não existe
   `CostModifier`, nem registro de hooks, nem lista de modificadores no estado — se aparecer qualquer
   uma dessas coisas num diff futuro citando esta ADR como precedente, o escopo vazou.

4. **`DecisionRequest.kind: 'chooseX'` novo** (ADR-003: enumerado, nunca callback, nunca número livre).
   `options: number[]` vem de `affordableX(state, seat, base)` (`options.ts`): dobra `x` candidato a
   candidato, ascendente a partir de 0, e pergunta ao MESMO `planPayment` que o pagamento de verdade vai
   usar — não existe caminho de pagamento paralelo, então "oferecido" e "pagável" nunca divergem. A
   enumeração termina sozinha (dobrar X só aumenta `generic`, e o corte de `coverable` — `pool.length <
   manaValue(cost)` — aperta a cada passo) e X=0 é sempre a primeira opção.

   Ordem no cast/ativação (CR 601.2b/602.2b antes de 601.2c/602.2c, antes de determinar e pagar o
   custo): `beginCast`/`beginActivate` (`cast.ts`/`activate.ts`) se partem em duas — a metade que abre
   `chooseX` quando `option.x > 0`, e `chooseCastTargets`/`chooseActivateTargets` (o corpo antigo,
   agora recebendo o X escolhido) para quando não há X ou ele já foi respondido. `Choice.cancel` é
   aceito em `chooseX`, como em `targets`/`payment` — nada foi tapado ainda.

   Para ativada com `cost.tap`, `affordableX` exclui a própria fonte (mesmo `exclude` da ADR-015: não
   dá pra tapar por `{T}` e pela parte de mana ao mesmo tempo) — sem isso, uma criatura como Cinder
   Elemental ofereceria um X que ela mesma não paga.

5. **O X escolhido viaja pelo mesmo caminho que `targets` já percorre**: `TargetChoiceContext` e
   `PaymentChoiceContext` (`decisions.ts`) ganham `x: number` nas variantes `cast`/`activate` (não em
   `trigger` — gatilho não tem custo); `StackItem.x` (`state.ts`) e `Env.x` (`interpreter.ts`) são
   obrigatórios, então o compilador aponta os três sítios de construção de `StackItem`
   (`cast.ts`/`activate.ts`/`ctx.ts`, este último com `x: 0`) e os dois `runEffect` em `turn.ts`.
   `Amount` (`effects.ts`) ganha a variante `'x'` — literal de string, não objeto, pra continuar JSON
   puro e não colidir com `{ count: Selector }` — e `resolveAmount` lê `env.x`. Cobre `dealDamage`,
   `draw`, `loseLife`, `createToken` e `Condition.compare` de graça, todos por já usarem `Amount`.
   `pump.power`/`toughness` são `number` puro e ficam de fora — nenhuma carta desta ADR pede "+X/+X".

6. **Achado durante o design, não durante a implementação**: `unsupportedScriptFeatures`
   (`effects.ts`) nunca recusou X em ativada — ela só inspeciona habilidades `kind: 'mana'`, nunca lê
   `activated.cost.mana`. O texto antigo do CLAUDE.md e do ROADMAP dizendo o contrário estava errado, e
   esta ADR corrige os dois. O que de fato faltava era o oposto: nada barrava uma ativada com custo
   híbrido de instalar e ficar inerte no campo (nunca oferecida, porque `planPayment` recusa). Ganhou
   uma checagem nova: para toda `kind: 'activated'` com `cost.mana`, os símbolos que sobrarem em
   `parseManaCost(...).unsupported` viram erro de instalação — híbrido continua barrado, agora falhando
   alto (`pnpm cards:script`) em vez de flutuar até o jogo.

Quatro cartas reais em `scripts.ts`, texto de oracle conferido contra `data/cards.sqlite` (ADR-012):
`Blaze` (`{X}{R}`, dano), `Secure the Wastes` (`{X}{W}`, tokens), `Damnable Pact` (`{X}{B}{B}`, compra
+ perda de vida do mesmo X) e `Cinder Elemental` (`{X}{R}, {T}, Sacrifice`, a mais afiada: `exclude` +
X + `sacrificeSelf` interagindo). Descartadas de propósito por pedirem álgebra que não existe:
`Fireball`/`Consume Spirit`/`Crypt Rats` (alvo dividido, ou "spend only R mana on X" — restrição de cor
no pagamento) e `Chimeric Staff` (vira criatura X/X). Seis fixtures novas em `fixtures.ts`
(`TEST_BLAZE`, `TEST_PACT`, `TEST_WASTES_CALL`, `TEST_CINDER`, `TEST_DOUBLE_X` para `{X}{X}{R}`,
`TEST_COMMANDER_X` para taxa de comandante empilhando com X) e `packages/engine/test/x-cost.test.ts`
(25 casos: parse/fold, a invariante de segurança, enumeração batendo com pagamento real, ordem
CR/cancelamento/X ilegal, os quatro efeitos lendo X, taxa de comandante + X, e a ativada com
`exclude`). Dois decks novos para as cartas pretas/brancas que ficavam órfãs por serem mono-cor
incompatíveis com os dois decks existentes — `decks/branco-legiao.txt` (Isamaru + Glorious Anthem +
Secure the Wastes) e `decks/preto-zumbis.txt` (Yargle + Murder + Damnable Pact) — e
`decks/feature-kitchen.txt` finalmente virou bundle. `apps/desktop/src/game/setup.ts` trocou o ciclo
`BUNDLES[seat % length]` por um embaralhamento pela seed (`shuffleInPlace`, nunca `Math.random`) para
os cinco bundles não repetirem em mesa de quatro enquanto houver decks suficientes.

Consequências: `usePrompt.tsx` ganha `chooseXPrompt` (um botão por valor enumerado, nunca
`<input type="number">` — validado ou não, seria a UI afirmando uma legalidade que não calculou);
`ManualPanel.tsx` trata `chooseX` como `targets`/`payment` (bloqueia o painel manual enquanto uma
conjuração está em voo); `RandomController` responde ao kind novo (cancela 1 em 4, escolhe entre as
opções o resto do tempo — exercita pagamento de verdade na maioria); `LinearBot` sempre pede o maior X
oferecido (sem pool, mana sobrando é mana perdida). Fica de fora, cada uma esperando a própria ADR:
mana híbrido/phyrexiano/snow em custo de conjurar (continuam em `unsupported`), fonte de mana com custo
de ativação diferente de `{T}` (Signets, Lotus Petal, filter lands) e mana filtrado.

## ADR-026 — Rede: host autoritativo por WebSocket, seat estático, reconexão por projeção (V1.2, passos 1-4)

> Nota (ADR-056): as partes 2 e 3 abaixo (`hostServer.ts` como processo Node à parte, `pnpm host`,
> seat decidido pela URL "LAN apenas") descrevem a LAN, removida depois que a rede online (ADR-043 +
> ADR-050) foi validada em playtest — o resto desta ADR (`Host` transporte-agnóstico, identidade por
> assento, reconexão por projeção) continua valendo tal como escrito, só o listener LAN saiu.

Contexto: a fronteira Worker/`postMessage` (ADR-001/ADR-021) já tinha a forma da fronteira de rede —
mensagens serializáveis, uma projeção por assento — então o trabalho era trocar o transporte, não a
arquitetura (`docs/ARCHITECTURE.md`, "Fronteira de rede"). Os quatro primeiros passos do V1.2 já
foram implementados e mesclados (PRs #4-#10) sem que nenhuma ADR os registrasse; esta entrada
documenta retroativamente as decisões dos passos 1-3 e formaliza a do passo 4 (reconexão), inclusive
onde ela substitui uma frase da própria `ARCHITECTURE.md` que nunca bateu com o que foi construído.

Decisão, em cinco partes:

1. **`Host` (`apps/desktop/src/game/host.ts`) é a peça transporte-agnóstica**, extraída de
   `engine.worker.ts`: projeta uma view por `sink` conectado (`Map<Seat | 'god', Sink>`, `Sink =
   (message: FromWorker) => void`) em vez de uma só. `engine.worker.ts` passou a registrar exatamente
   um `Sink` local; um host de rede de verdade é só outra implementação de `Sink` por cima do mesmo
   `Host`, sem tocar `drive.ts` nem `protocol.ts`.
2. **O listener real é um processo Node separado, não Rust/Tauri**: um WebView só é cliente de
   WebSocket, nunca servidor, então `apps/desktop/src/server/hostServer.ts` (`ws`) roda fora do app
   via `scripts/host.ts` (`pnpm host [seed] [port] [botSeats]`), embrulhando `Host` numa
   `WebSocketServer` de verdade. Sem `tauri-plugin-websocket`, sem crate de rede em Rust — pode
   migrar para dentro do app depois sem mudar `Host`/`protocol.ts`.
3. **Seat é decidido pela URL de conexão (`?seat=<n>`), LAN apenas, sem NAT traversal/sinalização**:
   deliberadamente burro (`hostServer.ts`'s `taken: Set<Seat>` rejeita assento inválido ou já
   ocupado com close code 4000), e cada mensagem recebida é validada contra o assento que a conexão
   reivindicou no connect (`action.seat !== seat` → erro "not your seat") — a identidade do remetente
   É verificada, mesmo sem token de sessão. `apps/desktop/src/game/networkRelay.ts` +
   `network.worker.ts` são o espelho do lado do browser, falando o mesmo `protocol.ts` que
   `engine.worker.ts` (um `ToWorker: {type:'connect', url}` novo, que `create`/`setViewer`/`bots`/
   `options` ignoram — o host decide essas coisas, não o cliente).
4. **Assento sem gente vira bot, decidido estaticamente na subida do host** (`pnpm host`'s argumento
   `botSeats`), nunca por promoção dinâmica em tempo real — não existe protocolo de "lobby espera e
   promove quem não entrou". `Host.disconnect(seat)` só remove o `Sink`; um assento sem `Sink` já era
   tratado como "sem decisão manual disponível" desde o passo 1, então bot-fill (passo 3c-iii) não
   precisou mudar nada em `Host`/`hostServer.ts`. Consequência direta, usada no passo 5: um assento
   HUMANO que cai também não vira bot automaticamente — ele só fica parado até reconectar.
   Os que ficaram na mesa podem destravar com `{type:'awayAct', op:'pass'|'bot'|'concede'}`
   (o Host injeta a ação; o cliente não forja `action.seat`). `pass` só na `priority` deles;
   `bot` instala um LinearBot no assento (token gira); `concede` é o `concede` da engine.
5. **Reconexão reusa a projeção ao vivo; não é replay do log de ações (passo 4, corrige
   `ARCHITECTURE.md`)**: `Host.connect(viewer, sink)` já mandava um `{type:'view', view, pending}` de
   `project(state, viewer)` toda vez que qualquer `Sink` se registra — inclusive uma segunda vez para
   o mesmo assento, depois que `hostServer.ts`'s `socket.on('close', ...)` libera o `seat` do
   `taken`. Isso já era suficiente para reconexão porque o processo do host mantém `GameState` inteiro
   em memória entre uma ação e outra; a `ARCHITECTURE.md` antiga dizia "reconexão é replay, não dump"
   — frase escrita antes de qualquer código do V1.2 existir, e que o próprio passo 1 já contradizia.
   Esta ADR corrige a doc para descrever o que existe: dump da projeção atual, não replay do
   histórico. O que o passo 4 acrescentou de fato:
   - `FromWorker` ganha `{type:'disconnected', reason}`, sintético e só do lado do cliente
     (`networkRelay.ts` o produz a partir de `onclose`/`onerror`; `Host`/`hostServer.ts` nunca o
     emitem pela rede) — distinto de `'error'` (mensagem chegou, mas malformada).
   - `NetworkRelay` rastreia `intentionalClose` (setado só por `close()`/por um `connect()` que
     supera o anterior) em vez de usar `CloseEvent.wasClean` do socket: um close iniciado PELO HOST
     (ele caindo, ou fechando o assento de propósito) completa um handshake "limpo" no nível do
     protocolo mesmo assim — `wasClean` sozinho esconderia exatamente o caso que a UI precisa
     mostrar. `hostServer.ts`'s `close()` também passou a fechar (`code 1001`) toda conexão aberta em
     vez de só parar de aceitar novas — `wss.close()` do pacote `ws` nunca fecha clientes já
     conectados sozinho.
   - `NetworkJoin`/`Lobby`/`App.tsx` lembram o último `{address, seat}` usado (`TableSource`'s
     variante `network` ganha `address: string` ao lado de `url`) para pré-preencher o formulário
     depois de uma queda — reconexão é sempre MANUAL (o jogador reabre `NetworkJoin`), nunca retry
     automático com backoff; ver `docs/ROADMAP.md`.
   - Log de ações persistido + replay contra `createGame(seed)` fica de fora — resolve um problema
     diferente (o PRÓPRIO processo do host caindo/reiniciando, não um cliente caindo) e mais raro;
     espera a própria ADR se/quando entrar.

Consequência sobre papelão: a checagem de identidade do passo 3 (`action.seat !== seat`) é sobre
personificar um assento pela rede — está resolvida. Ela é ortogonal à falta de checagem de posse
entre `manual.*` de assentos diferentes (ADR-004, decisão consciente de não fechar — ver memória
"papelão é honra, não segurança"): uma é sobre a rede, a outra sobre confiança entre amigos na mesma
mesa.

## ADR-027 — Papelão jogável: counter na pilha, `resolveUnscripted`, gestos na carta

Contexto: prioridade e Instant/Flash já existiam na engine (`canCastNow`), mas (1) `manual.moveCard`
recusava a zona `stack` e permanentes resolviam para o campo *antes* do ramo unscripted, então um
Counterspell de papelão não conseguia impedir ETB; (2) `unscriptedResolved` não abria `pending`, então
o jogo seguia enquanto o humano tentava usar um painel de debug; (3) o cliente auto-passava combate e
end com Instant na mão; (4) não havia attach, mill, `fromZone` além de mão/comando, nem `doesntUntap`.
Quatro decks reais (Cloud, Teval, Prosper, Grist) dependem desses gestos, sem scriptar os comandantes.

Decisão:

1. **`manual.counter { stackId, to? }`** é o único caminho para tirar um item da pilha. Emite
   `spellCountered`, move a mágica para GY/exílio (comandante → zona de comando, ADR-009), nunca
   chama o resolve de permanente. `moveCard` da pilha continua ilegal.
2. **`pending: 'resolveUnscripted'`** depois que instant/sorcery unscripted vai ao GY, e depois que
   permanente unscripted entra. `Choice.done` retoma prioridade; `cancel` é recusado. `manual.*`
   durante essa pendência reemite o mesmo kind (não cancela).
3. **`doesntUntap`** é `ModifierFlag`; o step `untap` pula permanentes marcados.
4. **`manual.attach` / `attachedTo`** é visual, sem SBA de aura órfã. **`fromZone`** passa a incluir
   `exile` e `graveyard`. **`manual.mill` / `manual.draw` / `manual.setController`**. Treasure da
   paleta tem `kind: 'mana'` `{T}` any-color; sacrifício continua papelão (sem `manual.addMana`).
5. Auto-pass do cliente é yield estilo Arena: janelas vazias voam (combate/end inclusive). Para
   na pilha, na sua main com jogada, numa **parada de fase** marcada na faixa, ou em **controle
   total**. **Passar o turno** cede até a próxima main 1 e ainda para na pilha. Instant na mão
   nunca é critério (vazaria pelo tempo). Menu contextual na carta + overlay de GY/exílio
   substituem o dropdown do `ManualPanel`.

Fora: camadas, substituição, lealdade de planeswalker, attach de regra, mana que não é `{T}`.


## ADR-028 — Terrenos de deck real: entra virado, mana com efeito colateral, dívida genérica

Contexto: os sete decks dos amigos têm 89 terrenos não-básicos distintos, e 92 cópias deles não
produziam mana — `tapYield` só enxerga tipo básico de terreno ou `kind: 'mana'` com custo exatamente
`{T}`. Mana é a exceção dura do enforcement híbrido (sem `manual.addMana`, sem pool): terreno que a
engine não vira é carta morta, sem contorno. Ao mesmo tempo, os shocks e battlelands que TÊM tipo
básico entravam desvirados de graça — a engine mentia a favor do jogador. Cinco formas cobrem quase
todos: checkland/slowland/battleland (entra virado a menos que…), shock/snarl (pague vida ou revele,
senão entra virado), painland/Spire (a mana colorida custa dano/vida), tainted (ative só se…) e filter
genérico (`{1}, {T}: Add {R}{G}`).

Decisão:

1. **`Ability` `kind: 'entersTapped' { unless?, orPayLife?, orReveal? }`**, aplicado dentro de
   `moveCard` quando o objeto vai para o campo — exceção estreita e nomeada à lista negativa de
   substituição (CR 614.1c), no mesmo espírito do `doesntUntap` da ADR-027. `unless` é avaliado contra
   o campo ANTES do permanente chegar ("two or more other lands" nunca conta a si mesmo). Não vira
   framework de substituição: nenhum outro efeito pode interceptar a entrada.
2. **`kind: 'enterUntapped'` novo** para shock e snarl: o terreno entra virado e vai para
   `GameState.entryChoices`, drenada em `requestPriority` ANTES dos gatilhos e da prioridade. Opções
   enumeradas: `payLife` (só se a vida cobre) e `reveal` (as cartas da mão que casam o seletor); sem
   opção disponível, nem pergunta. Escolher paga/revela e desvira; recusar deixa virado. Revelar é
   concessão a todos até o fim do turno (a mesa viu a carta). Entrar virado e desvirar, em vez de
   segurar a entrada, porque o padrão seguro é o virado se a fila se perder.
3. **`kind: 'mana'` ganha `requires?: Condition` e `sideEffect?: Effect`.** `requires` filtra a
   habilidade em `tapYield` ("Activate only if you control a Swamp"). O efeito colateral roda fora da
   pilha, sem alvo, logo depois de `manaPaid` (`runManaSideEffects`) — e só quando a mana dele foi de
   fato necessária: `manaSideEffects` tenta pagar o mesmo custo trocando a produção da fonte pelo que as
   OUTRAS habilidades de mana dela (sem efeito) produzem, e só cobra se não fecha. Painland pagando
   genérico sai por `{C}` sem dano. No máximo uma habilidade com efeito por face — com duas, "qual
   disparou" deixa de ter resposta única. `ManaSource.drawback` expõe isso para a mesa.
4. **Custo de mana genérico em habilidade de mana é dívida, não pagamento aninhado.** `ManaSource.debt`
   soma ao `generic` do mesmo custo em `coverable`, com uma única regra extra: com dívida, o conjunto
   precisa de ao menos uma fonte sem dívida (a primeira ativação precisa de mana de fora; as seguintes
   se encadeiam). Só genérico, só como única habilidade de mana da face, e produzindo mais do que custa.
   Custo colorido/híbrido (Fire-Lit Thicket, Signets de filtro híbrido) e sacrifício (Treasure, Lotus
   Petal) continuam fora.
5. **Pequenos acessórios que os terrenos pediram:** `Selector.supertypes` (Basic, Legendary),
   `Amount 'opponents'` (Luxury Suite), `static.subtypes` somando tipos (Urborg: não substitui, soma —
   sem camadas), `kind: 'noMaxHandSize'` (Reliquary Tower) lido no cleanup.
6. **Script parcial honesto: `FaceScript.manualText`.** Um terreno cujo resto do texto a álgebra não
   diz (hideaway, "exile target player's graveyard", dredge) ainda vale o script da mana e da entrada,
   porque mana ninguém faz à mão. O que fica de fora é dito em `manualText` e mostrado no inspector.
   Terreno que só geraria mana que a engine não sabe contar (Cavern of Souls, Nykthos, Phyrexian
   Tower) ganha só o `{C}`, com o aviso.
7. **`isFullDecision` passa a ser "tem campo além de id/seat/kind"**, em vez de adivinhar por chaves
   conhecidas — `enterUntapped` não tinha nenhuma delas, e a mesa e os clientes de rede nunca
   respondiam. Todo kind novo daqui em diante é reconhecido sem tocar nessa função.

Fora (listado em `packages/cards/src/lands.ts`): quantidade computada de mana (Cabal Coffers, devoção),
filtro de custo híbrido, mana restrita a um tipo de mágica, e buscar no grimório (Evolving Wilds,
fetches, courtyards) — este último é da ADR-030.

## ADR-029 — Kit manual estilo EDHPlay: biblioteca, marcadores, dado, cópia, face para baixo, emblemas

Contexto: com humano em todo assento, papelão é o caminho normal (ADR-021), e a mesa só é confortável
se tudo o que o EDHPlay deixa fazer à mão passar pela engine. Faltavam: embaralhar, procurar no
grimório e olhar o topo (a view só mandava a contagem da biblioteca, então nem havia como escolher uma
carta dela), revelar topo/mão, marcadores de jogador (veneno, energia, experiência), monarca e
iniciativa, dado/moeda, ficha cópia, exilar face para baixo, "pode jogar esta carta" para outro jogador,
desvirar tudo, combate extra e emblemas.

Decisão:

1. **Sessões de biblioteca são decisões enumeradas, não um painel livre.** `manual.searchLibrary` abre
   `kind: 'librarySearch'` (a biblioteca inteira em `cards`, `candidates`, `max`, `destinations`,
   `mustShuffle`) e `manual.lookTop` abre `kind: 'arrangeTop'` (as N do topo; cada carta vai para
   topo/fundo/cemitério/exílio/mão, na ordem dada). A decisão que estava pendente vai para
   `GameState.suspended` e é re-perguntada, com id novo, quando a sessão fecha — o mesmo caminho de
   `reissuePending`. Uma sessão por vez. Os mesmos kinds servem aos efeitos scriptados da ADR-030.
2. **A fronteira de informação continua sendo `project`.** As cartas da sessão aparecem em
   `libraryRevealed` só para o assento que decide (e para o god view); os outros recebem o
   `PendingSummary`. A sessão abre com um EVENTO (`libraryOpened`), não com `ctx.set`: a mesa renderiza
   o estado do último evento, e só uma projeção de um estado que já contém a decisão carrega as cartas
   liberadas — com `ctx.set` a busca abria com zero cartas.
3. **"Buscar" na busca manual é olhar**: `mustShuffle: false` e a UI oferece "embaralhar depois"
   marcado. Picks para `top` entram depois do embaralhamento. Mover para o campo aceita `tapped`
   (`moveCard` ganhou `opts.tapped`).
4. **Revelar a mão só pelo dono** (`manual.revealHand`). Olhar a mão alheia é o dono revelando, nunca o
   curioso pedindo: é informação oculta, e a checagem de assento da ADR-026 só vale se nenhuma ação
   deixar um assento conceder a si mesmo o que é de outro.
5. **Estado novo, todo JSON:** `PlayerState.counters` (veneno ≥ 10 perde, CR 704.5c, como SBA),
   `GameState.designations { monarch, initiative }` (quem sai passa para o ativo, CR 724.4/725.4 — a
   regra automática do monarca é da ADR-030), `GameState.emblems` (saem com o jogador),
   `GameObject.faceDown` (só no exílio; `ZoneView.exile` passa a aceitar `HiddenCard`) e
   `GameObject.mayPlay { seat, until: 'endOfTurn' | 'yourNextTurn' | null }`, que `priorityOptions`
   honra para cartas no exílio/cemitério de OUTRO jogador (as próprias já eram jogáveis, ADR-027) e que
   expira no cleanup. `TurnState.extraCombats` volta de `endCombat` para `beginCombat`.
6. **Dado pelo RNG da partida** (`manual.roll`, 2 lados = moeda): a mesma seed e o mesmo log reproduzem
   o resultado; nunca `Math.random`.
7. **Ficha cópia lê os valores impressos uma vez, na criação** (`manual.copyToken` com `overrides`
   para "exceto que é um Inseto 1/1 preto e verde") — sem sistema de camadas. `TokenSpec.copyOf` guarda a
   carta de origem no oracle id da ficha (`token:copy:<oracleId>:…`), de onde a UI tira a arte.

Fora: buscar na biblioteca de OUTRO jogador (nenhuma carta da mesa pede à mão hoje), regra automática
do monarca e da iniciativa (ADR-030), emblemas com habilidade scriptada (ADR-032).

## ADR-030 — Primitivas de efeito: resolução retomável, zonas, biblioteca, sacrifício, custos, Treasure, gatilhos novos, monarca

Contexto: os padrões que mais se repetem nos sete decks (reanimar, regrowth, tutor, rampa de terreno,
edito, descarte, "sacrifique uma criatura:", Treasure, "sempre que causar dano de combate", "você pode
pagar {G}", monarca) não cabiam na álgebra: `runEffect` era síncrono e não tinha como parar a
resolução para alguém escolher, e custos só conheciam mana, `{T}` e sacrificar a si mesmo.

Decisão:

1. **Resolução é uma fila, não uma pilha de chamadas.** `resolveTop` chama `startResolution`, que guarda
   `GameState.resolution { env, queue, finish, pendingEffect? }`. `sequence`/`conditional` expandem na
   frente da fila; um efeito que pergunta devolve a decisão, a fila para e `pending` é aberto; a resposta
   aplica sua parte e `continueResolution` segue de onde parou; com a fila vazia, `finish` move a mágica
   para o cemitério e emite `spellResolved`/`abilityResolved`, e só então o ativo recebe prioridade. É
   JSON puro: o log de ações + seed continua reproduzindo tudo. `runEffect` síncrono sobrevive só para
   efeito colateral de mana, onde `effectAsks` recusa perguntas na instalação.
2. **Efeitos que perguntam reusam kinds existentes quando possível:** `searchLibrary` abre
   `librarySearch` com `origin: 'effect'` (candidatos filtrados, `max`, destino único, `mustShuffle`,
   `tapped`), `scry`/`surveil` abrem `arrangeTop` (topo/fundo ou topo/cemitério); ambos nascem por
   evento (`libraryOpened`, ADR-029). Novos: `chooseObjects` (descarte e edito — sempre quem perde
   escolhe; "cada oponente" vira uma decisão por jogador, em ordem de turno a partir do controlador; sem
   escolha real, acontece direto) e `optional` ("você pode [pagar X]", só perguntado se dá para aceitar;
   aceitar paga pelo planejador, sem confirmação).
3. **Referências novas:** `ObjectRef 'subject'` (a criatura que entrou/atacou/causou dano, a mágica
   conjurada), `'chosen'` (o que a última decisão desta resolução pegou), `{ inZone, of, filter }`
   (cemitério de um jogador); `PlayerRef 'subjectPlayer'` ("aquele jogador") e `{ seat }` (expansão
   interna); `Amount { powerOf }`, `{ countersOn }`, `'chosenCount'`. `Condition subjectIs`,
   `enteredFrom` (`GameObject.enteredFrom`: de onde veio — para mágica resolvida, a zona de onde foi
   conjurada, nunca a pilha), `isMonarch`, `not`. `ObjectRef`/`PlayerRef` moraram para `conditions.ts`.
4. **Ops novos:** `move` (reanimar/regrowth/topo), `searchLibrary`, `shuffle`, `mill`, `scry`,
   `surveil`, `discard` (escolhido ou aleatório pelo RNG), `sacrifice` (edito), `optional`, `designate`
   (monarca/iniciativa); `pump.flags` (`cantBlock`, `unblockable` novo, honrado em
   `blockerCandidates`). `effectPolarity` passa a ler o sinal do pump e o destino do move.
5. **Gatilhos novos com sujeito:** `dealsCombatDamage` (por criatura que casa o seletor, depois de todo
   o dano de combate), `attacks` com seletor (um disparo por atacante) ou `{ oneOrMore }`, `castSpell`,
   `sacrificed` (por características de último conhecimento), `leavesGraveyard`. `fireTriggers` agora
   produz N disparos por evento. `triggered.condition` é o "if" interveniente (CR 603.4): checado ao
   disparar e de novo ao resolver (`StackItem.condition`).
6. **Custos que não são mana (`costs.ts`):** `Cost.sacrifice { what, count }`, `Cost.life`,
   `Cost.discard`, em habilidade ativada e como custo ADICIONAL de mágica (`spell.cost`). As opções só
   aparecem se dá para pagar; a escolha é feita ao pagar (CR 601.2h/602.2h) via `chooseObjects` com
   `forCost` (cancelável), automática quando há uma única forma; sacrifícios acontecem depois do item
   estar na pilha. `timing: 'sorcery'` em ativadas.
7. **Treasure de verdade:** habilidade de mana pode ter `sacrificeSelf` junto com `{T}`.
   `ManaSource.sacrifice` põe a fonte no último nível do planejador (e na comparação de planos), o
   `confirmCreatures` também pergunta antes de gastar um Treasure não reservado, e `payMana` — o único
   ponto que paga mana, em cast, ativação e `optional` — sacrifica as fontes usadas depois de pagar.
8. **Monarca como regra:** compra no começo da própria etapa final (direto, sem pilha — ninguém responde
   a isso na mesa) e dano de combate ao monarca passa a coroa ao controlador da criatura (CR 724.2).
   Iniciativa continua manual (masmorra não modelada).

Fora: pagar custo de mana escolhendo fontes dentro de `optional` (planejador automático), buscar na
biblioteca de outro jogador, custo com sacrifício de OUTRA permanente em habilidade de mana (altares),
LKI de poder para objeto que já saiu, "revelar" o que a busca achou.

## ADR-031 — Equipamento de regra

Contexto: o deck do Cloud tem cerca de 20 equipamentos, e o comandante conta "criaturas equipadas
atacando". `attachedTo` existia desde a ADR-027, mas só visual: nada dava bônus ao hospedeiro e equipar
era mover à mão.

Decisão:

1. **Equipar é uma habilidade ativada comum**: custo de mana, `timing: 'sorcery'` (ADR-030), alvo
   "criatura que você controla" e efeito `op: 'attach' { what: 'self', to: { target: 0 } }`. Nenhum
   `kind` novo; o mesmo `attach` serve ao "anexe até um Equipamento alvo a ele" do Cloud.
2. **"A criatura equipada recebe…" é um `static` com `applies: { hostOfSelf: true }`**: o seletor casa
   o objeto ao qual a fonte do estático está anexada. Sem camadas — soma como qualquer estático.
3. **`Selector.equipped`**: tem ao menos um Equipamento anexado. Com `attacking`, conta "criaturas
   equipadas atacando".
4. **SBA (CR 704.5n):** um Equipamento anexado a algo que não é mais uma criatura no campo fica solto.
   Quando o hospedeiro sai, `moveCard` já desanexava (ADR-027); o Equipamento fica no campo.

Fora: Aura como regra (SBA de aura órfã, "encantar"), modificadores de custo de equipar (Puresteel
Paladin, Cloud, Planet's Champion) e "equipar só em lendária".

## ADR-032 — Dupla face: transformar, voltar transformado, contagem de resoluções e emblema com gatilho

Contexto: dois comandantes da mesa são cartas que transformam — o Grist (criatura que vira
planeswalker quando algo volta do cemitério) e o Sephiroth (transforma na quarta resolução de um
gatilho no turno e ganha um emblema). `GameObject.faceIndex` existia, mas nada o mudava e a UI sempre
desenhava `faces[0]`.

Decisão:

1. **`op: 'transform'`** vira a face no MESMO objeto (CR 712.4 — transformar não é troca de zona) e
   emite `transformed`. **`move.transformed`** põe o permanente no campo com a face de trás para cima
   (`moveCard` ganhou `opts.faceIndex`); fora do campo e da pilha a face volta para a frente (CR 711.8).
   "Exile-o e devolva transformado" é `move self → exile` seguido de `move chosen → battlefield,
   transformed` — um objeto novo, com a lealdade da face de trás.
2. **`Amount 'resolvedThisTurn'`**: `GameObject.resolved { turn, counts[abilityIndex] }` é incrementado
   quando uma habilidade daquele permanente começa a resolver; `StackItem`/`QueuedTrigger`/`Env` carregam
   `abilityIndex` para contar por habilidade, não por carta.
3. **Emblemas com script** (`op: 'createEmblem'`, `Emblem.script`): os gatilhos disparam da zona de
   comando; o emblema não tem carta, então o `Holder` usa `cardId` negativo.
4. **UI**: `ObjectView.faceIndex`; `CardBox` lê a face virada para cima e remonta a arte com um flip 3D
   quando ela muda; o bundle ganha `artBack` (a imagem de trás que o banco já guardava); o inspector tem
   "ver a outra face".

Fora: dupla face modal (escolher a face ao conjurar), aventura, cartas de encontro (meld).

## ADR-033 — Planeswalker completo

Contexto: a lista negativa tinha "planeswalkers como alvo de dano". Os decks têm cinco (Grist, the
Plague Swarm; Grist, the Hunger Tide; Serra the Benevolent; Chandra, Torch of Defiance; Liliana,
Dreadhorde General), e o Daniel escolheu o pacote completo: lealdade, habilidades, dano, ataque.

Decisão:

1. **Lealdade é o contador `loyalty`.** Um planeswalker entra no campo com a lealdade impressa
   (`CardFace.loyalty`, lida do Scryfall daqui em diante; `FaceScript.loyalty` cobre as definições já
   importadas sem o campo) — CR 306.5b. **SBA (CR 704.5i):** lealdade 0 vai para o cemitério.
2. **Habilidade de lealdade = ativada com `Cost.loyalty`** (+1, −2, 0). Só como feitiço, uma vez por
   turno por permanente (`GameObject.loyaltyTurn`, CR 606.3), e nunca abaixo de zero. O custo é pago
   com os outros custos, antes de ir para a pilha. `PriorityOption.loyalty` deixa a mesa mostrar o custo.
3. **Dano em planeswalker remove lealdade** (CR 120.3c), inclusive com vínculo com a vida; "qualquer
   alvo" passa a incluir planeswalkers.
4. **Atacar planeswalker:** `attackers.planeswalkers` enumera os planeswalkers dos oponentes;
   `Choice.attackers[].planeswalker` ataca um deles (o `defender` é o controlador, que declara os
   bloqueadores); `GameObject.attackingPlaneswalker`. Dano de combate sem bloqueio (e o excedente de
   atropelar) vai para a lealdade; se o planeswalker saiu, o atacante não causa dano (CR 506.4). Dano de
   comandante continua só em jogador.
5. **"Enquanto não estiver no campo, é uma criatura 1/1 Inseto"** (Grist, the Hunger Tide):
   `kind: 'whileOffBattlefield'` soma tipos/subtipos/P/T nas características-base fora do campo.
6. **UI**: escudo de lealdade na carta, custo de lealdade colorido no botão da habilidade, planeswalkers
   como alvo clicável no prompt de ataque.

Fora: redirecionar dano de jogador para planeswalker (regra antiga), batalhas.

## ADR-034 — Atalhos da carta: `assists` e `manualOnly`

Contexto: a estratégia escolhida para os decks é "script fiel + atalhos". Uma carta que só daria para
scriptar mentindo (camadas, substituição, redução de custo, "escolha um tipo de criatura") continua
papelão, mas não pode deixar o jogador procurando no painel qual botão aperta.

Decisão:

1. **`FaceScript.assists: { label, steps }[]`** — JSON puro. Cada passo é um gesto do kit (criar ficha,
   drenar, comprar, moer, buscar, olhar o topo, embaralhar, marcadores na carta ou no jogador, virar,
   mover a carta, modificar P/T/palavras-chave, cópia, monarca/iniciativa, desvirar tudo, combate
   extra, dado, emblema). `expandAssist(view, seat, objectId, assist)` (engine, testável) transforma o
   atalho nas ações `manual.*` do assento que clicou: tudo passa pela engine e pelo log, e o atalho
   nunca decide legalidade.
2. **`FaceScript.manualOnly: true`** mantém a carta papelão para a engine — `scripted: false`, resolve
   pelo `resolveUnscripted`, bot nunca conjura — enquanto carrega `assists` e `manualText`. Um
   `manualOnly` com habilidades é recusado: ou automatiza, ou não.
3. **Onde aparecem:** no topo do menu da carta (`CardActions`) e dentro do prompt `resolveUnscripted`,
   ao lado do texto de oracle — o momento em que o jogador precisa deles.
4. Scripts parciais (terrenos da ADR-028, cartas com `manualText`) também podem ter atalhos.

Fora: atalhos com alvo escolhido na hora (o jogador usa o menu da carta alvo), atalhos para bots.

## ADR-035 — O que o deck do Grist pediu à álgebra

Contexto: scriptar as 64 cartas não-terreno do Grist mostrou um conjunto pequeno de lacunas genéricas,
nenhuma específica de uma carta. Cada uma entrou só onde uma carta real precisava.

Decisão (tudo JSON, sem camadas):

1. **Mana híbrido de duas cores** (`ManaCost.hybrid`, `{B/G}`): cada pip híbrido é um requisito com
   dois tipos aceitos no mesmo emparelhamento bipartido. Sem isso a Fiend Artisan era incastável com ou
   sem script. Twobrid (`{2/W}`), phyrexiano e snow continuam em `unsupported`.
2. **Quantidades:** `manaValueOf`, `devotion`, `cardTypesInGraveyard` (delírio), `playerCounter`
   (experiência, energia), `product`. **Seletores:** `maxManaValue`, `notTypes`, `colors`, `isSelf`.
   **Condições:** `chosenIs` ("se um terreno foi moído assim"), `opponentLifeAtMost`.
   **Jogador:** `{ controllerOf: target }`.
3. **Ops:** `addPlayerCounters`, `copyToken` (valores impressos, com exceções — o −6 do Grist),
   `choose` (o controlador escolhe entre N e M objetos de uma referência e os move: "um terreno dentre
   eles para a mão"; reusa `chooseObjects` com `purpose: 'move'`).
4. **Estáticos:** `condition` (delírio, "enquanto um oponente tiver 10 ou menos"), `plus` (+N/+N contado),
   `flags` (`cantBlock` via `hasFlag`, que agora é o único jeito de ler uma flag). Contagens e condições
   dentro de estáticos não recursam: uma leitura aninhada ignora outros estáticos condicionais.
5. **Entradas e terrenos:** `entersWithCounters` (da própria carta ou de um permanente com `applies`,
   calculado ao entrar como `entersTapped`), `extraLandDrop`, e o lado terreno de uma dupla face modal
   como opção `playLand { faceIndex: 1 }`.
6. **Gatilhos e ativadas fora do campo:** `triggered.zone: 'graveyard'` (Bloodghast),
   `activated.zone: 'graveyard'` (Reassembling Skeleton), `oncePerTurn`, `whose: 'opponents'`
   (Sheoldred). O gatilho de morte passa a ter sujeito (a carta no cemitério), `subjectPlayer`
   (quem controlava) e sabe o que estava anexado (`hostOfSelf`: Skullclamp). `Cost.exileSelf`.
7. **Marcadores de palavra-chave** (toque mortal, voar…) concedem a palavra-chave (CR 122.1b).
8. **Face de trás no instalador:** `ScriptEntry.back` instala o script da face 1, travado no texto
   de oracle daquela face.
9. **Teste de fumaça por deck** (`packages/cards/test/decks.test.ts`): mesas de quatro com os decks
   reais jogadas pelo fuzzer e pelo LinearBot; pegou já no primeiro deck que os bots não devolviam o
   `faceIndex` do terreno de dupla face. `pnpm cards:coverage` é o placar de papelão por deck.

Fora (fica em `manualText`/`manualOnly` nas cartas): repetir um processo em laço (+1 do Grist, the
Hunger Tide), gatilho de "moído da biblioteca", reduções de custo, custos alternativos, flashback,
dragar, retrace, veículos, Auras de regra, mana restrita ou concedida a fichas.

## ADR-036 — O que o deck do Cloud pediu à álgebra

Contexto: o deck do Cloud é de Equipamentos, e as palavras-chave que os Equipamentos concedem
(indestrutível, hexproof, shroud) eram só dados sem efeito de regra. Os gatilhos de combate do deck
leem o dano ("crie esse tanto de Tesouros") e disparam "uma ou mais criaturas causam dano de combate".

Decisão:

1. **Indestrutível, hexproof e shroud** entram em `SUPPORTED_KEYWORDS`. Indestrutível ignora `destroy` e
   a SBA de dano letal (e de toque mortal), não o sacrifício nem resistência 0 (CR 702.12b). Shroud tira o
   permanente de todo alvo; hexproof, dos alvos de oponentes (`legalTargets`, CR 702.11/702.18). Ações
   manuais continuam livres (ADR-021). Proteção contra cor continua fora: é alvo, bloqueio, dano e
   anexar ao mesmo tempo, e prevenção de dano é substituição.
2. **Dano de combate de uma vez:** o evento `dealsCombatDamage` passa a carregar todos os golpes do
   passo de dano (`hits`), então os gatilhos do mesmo passo formam um lote só (CR 510.2).
   `which: { oneOrMore }` dispara uma vez por passo. A quantidade do evento viaja de disparo a pilha a
   ambiente (`amount`) e é lida como `Amount 'eventAmount'`.
3. **Combate adicional** vira efeito (`op: 'extraCombat'`, a mesma fila do `manual.addCombat`), com
   `Condition 'firstCombat'` (`TurnState.combatsThisTurn`) e `'yourTurn'`.
4. **Exilar do topo e jogar:** `op: 'exileTop' { mayPlay }` reusa a permissão `mayPlay` da ADR-029.
5. **Informação conhecida por último (CR 608.2h):** quando `destroy`/`exile`/`bounce`/`move` tiram um alvo
   do lugar, o ambiente da resolução guarda o controlador e o poder dele (`env.lastKnown`), e
   `{ controllerOf }` e `powerOf` passam a ler isso. É o que faz Swords to Plowshares e Path to Exile
   funcionarem. `searchLibrary.player` põe a busca na mão de outro jogador.
6. **Resto:** seletores `commander` e `modified` (CR 700.9: marcadores, ou Equipamento/Aura do
   controlador anexado); `PlayerRef 'otherOpponents'` (Vincent); `Amount 'lifeGainedThisTurn'` (só
   ganho de vida de verdade, não o ajuste manual da mesa); `equip` com seletor ("equipar criatura
   lendária").
7. **Scute Swarm** (deck do Grist) automatiza só o Inseto. A cópia dobra o enxame a cada terreno e
   entupiu a pilha com centenas de gatilhos numa mesa de bots, então virou um atalho.

Fora (fica em `manualText`): reduções de custo de equipar e de mágicas (Cid, Danitha, Puresteel,
Fighter Class, Forge Anew), P/T base (Wrecking Ball Arm, Sephiroth), perder habilidade, landwalk,
níveis de Class, ninjutsu, trocar controle, fases, mágicas modais e com níveis, sobrecarga, prenunciar,
disparar uma vez a mais (Cloud, Midgar Mercenary).

## ADR-037 — O que o deck do Sephiroth pediu à álgebra

Contexto: o deck do Sephiroth é de aristocratas (sacrifício, dreno na morte, editos). Quase tudo já
cabia na álgebra; faltavam quatro peças pequenas e um gesto do kit manual.

Decisão:

1. **`sacrifice.upTo`**: "você pode sacrificar qualquer número de outras criaturas" abre `chooseObjects`
   com `min: 0`, e `chosenCount` diz quantas foram (o verso do Sephiroth). Um edito agora passa a
   fonte como `self` ao seletor, então `excludeSelf` funciona ("sacrifique outra criatura").
2. **`pump.scale`**: multiplica poder e resistência por uma quantidade. "−X/−X" é `power: -1,
   toughness: -1, scale: 'x'` (The Meathook Massacre). Não é modificador de P/T novo, só a mesma
   modificação até o fim do turno com o número calculado.
3. **X de quem entrou (CR 107.3m):** a permanente guarda o X com que foi conjurada (`GameObject.xPaid`),
   e as habilidades disparadas dela leem esse X.
4. **`manual.transform`**: vira uma permanente de dupla face no lugar, pelo botão "transformar" da
   carta. Faltava no kit para dupla face em papelão. Um planeswalker que transforma no lugar não ganha
   lealdade (CR 306.5b fala de entrar), e a SBA o põe no cemitério.

Fora (fica em `manualText`/`manualOnly`): mana extra de altares, rituais, Crypt Ghast e Cabal Coffers
(não há reserva de mana, ADR-022); reduções e custos alternativos (Bontu's Monument, Jet Medallion,
Deadly Rollick, Flare of Malice, Blasphemous Edict); mágicas modais (Sheoldred's Edict, Black Market
Connections com atalhos); "dispara uma vez a mais" (Drivnod, The Masamune); gatilhos atrasados
(Nine-Lives Familiar, decaído, Malakir Rebirth); crime, sombra, proliferar, "metade das criaturas".

## ADR-038 — O que o deck do Prosper pediu à álgebra

Contexto: o deck do Prosper vive de exilar o topo e jogar do exílio. A ADR-036 já tinha dado `exileTop`
com permissão de jogar; faltavam as variações em volta.

Decisão:

1. **`op: 'arrange'`**: olhar o topo e devolver em qualquer ordem (Sensei's Divining Top). Reusa
   `arrangeTop` só com o destino `top`.
2. **`op: 'grantPlay'`**: dá ao controlador a permissão `mayPlay` (ADR-029) sobre o que uma referência
   aponta, normalmente `chosen` depois de um `move` para o exílio (Hurl Through Hell, Hex Magic).
3. **Gatilho `leavesBattlefield`**: um permanente sai do campo para qualquer zona, casado contra as
   características conhecidas por último (Nadier's Nightblade). `dies` continua sendo só campo →
   cemitério.
4. **Gatilho `exiledFromLibrary`**: dispara uma vez por efeito que exila cards do seu grimório
   (`exileTop`), o "um ou mais" da Laelia. Exílio do cemitério e exílio feito à mão ficam com a mesa.
5. **`static.plusTo: 'power'`**: o `plus` contado vai só para o poder (Storm-Kiln Artist).
6. "Jogar um card do exílio" não precisou de gatilho novo. É `castSpell` (ou um terreno entrando) cujo
   `enteredFrom` é `exile`. Fichas "viradas" são `createToken` seguido de `tap` em `chosen`.

Fora (fica em `manualText` e atalhos): efeitos de substituição (Academy Manufactor, Xorn, Dauthi
Voidwalker), cascata, conjurar de graça, mágicas modais, aventura, portas de Room, níveis de Class,
"mana de Tesouro foi gasto", todo "adicione {R}" (não há reserva de mana, ADR-022) e o verso
não-terreno de uma dupla face modal (Harnfel).

## ADR-039 — O que o deck do Aragorn pediu à álgebra

Contexto: o deck do Aragorn é de Humanos e monarca. O monarca já era regra (ADR-030); faltavam as
peças para as Courts, os contra-feitiços e o "olhe os seis do topo".

Decisão:

1. **`op: 'counterSpell'`**: anula a mágica referenciada (um alvo com `selector.zone: 'stack'`), com o
   mesmo evento `spellCountered` do `manual.counter`. "Não pode ser anulada" continua com a mesa.
2. **`op: 'dig'`**: olha os N do topo, pega até `max` que casem com o filtro e manda o resto para o
   fundo (ou para o cemitério). Expande em `searchLibrary { fromTop }`, uma sessão só com os cartões do
   topo e sem embaralhar (`librarySearch.fromTop`), mais um `move` de `ObjectRef { ids }`: o que foi pego
   já é outro objeto e fica de fora. O resto vai para o fundo na ordem em que estava, não em ordem
   aleatória.
3. **`createToken.attacking: 'eachOpponent'`**: uma ficha por oponente, virada e atacando esse jogador
   (Adeline). Como nunca foi declarada, "sempre que atacar" não a vê (CR 508.4).
4. **`activated.requires`**: "ative só se…" (Weathered Wayfarer), a mesma ideia do `requires` da
   habilidade de mana. Uma redução de custo condicional pode virar duas ativações com `requires`
   opostos (Crown of Gondor).
5. **Condições:** `noMonarch`, `isMonarch { who: 'subjectPlayer' }` ("o passo final do monarca") e
   `yourMainPhase` (adendo). **Quantidade:** `mostAmongOpponents` ("um oponente controla mais
   terrenos"). **Seletores:** `minManaValue`, `notSupertypes` ("não lendária"), `enteredThisTurn`, e
   `anyOf` ("um card de Humano ou de artefato").

Fora (fica em `manualText` e atalhos): "escolha um tipo de criatura", Sagas (o capítulo I é
automático, os outros são botões), Auras de controle, guarda, fases, provocar, troca de controle,
mágicas modais, gatilhos atrasados (Faramir, Arcane Denial, Palace Jailer), exaurir (atalho com
desvirar tudo e combate extra) e prevenção de dano.

## ADR-040 — O que o deck da Giada pediu à álgebra

Contexto: o deck da Giada é de Anjos e ganho de vida. O `lifeGainedThisTurn` da ADR-036 cobria "se
você ganhou N de vida neste turno"; faltava reagir a cada ganho e ler a própria vida.

Decisão:

1. **Gatilho `lifeGained { whose: 'you' }`**: dispara uma vez por evento de ganho de vida (efeito ou
   vínculo com a vida), com o quanto em `eventAmount`. Ajuste manual de vida não é ganho de vida.
2. **`PlayerState.lifeLostThisTurn`** (dano incluído, ajuste manual não) e `Amount 'lifeLostThisTurn'`
   (Luminarch Ascension). **`PlayerState.startingLife`**, gravado no `createGame`, com
   `Amount 'startingLife'`, `Amount 'life'` e `Amount { sum }` ("pelo menos 7 a mais que a vida
   inicial").
3. **`Amount { toughnessOf }`** (Righteous Valkyrie) e o seletor **`notColors`** ("não-preta").

Fora (fica em `manualText` e atalhos): mana restrito (o {T} da Giada), substituição (Angel of Vitality,
emblema da Serra, Smothering Tithe, que depende da escolha do oponente), reduções de custo, proteção,
fundir, "não pode perder o jogo", miríade, restrições de ataque e bloqueio com custo (Archangel of
Tithes), gatilho "ao conjurar esta mágica" e mágicas modais. "Criaturas de oponentes entram viradas"
(Authority of the Consuls) vira um gatilho que as vira; a nota diz onde isso difere.

## ADR-041 — Station e o que o deck do Hearthhull pediu à álgebra

Contexto: o deck do Hearthhull é de terrenos e sacrifício de terreno, com um comandante Spacecraft. O
plano deixou este deck por último porque Station é mecânica nova.

Decisão:

1. **Station** = `Cost.tapOther { what, count }` + `static.addTypes` com condição de marcadores:
   - O custo vira outras permanentes desviradas suas, escolhidas como o sacrifício (`chooseObjects` com
     `purpose: 'tap'`).
   - Enjoo de invocação não importa: não é o símbolo {T}.
   - A habilidade enxerga o que foi virado como `chosen` (`StackItem.chosen`), então "marcadores iguais
     ao poder dela" é `{ powerOf: 'chosen' }`.
   - "É uma criatura artefato com 8+" é um estático que acrescenta o tipo `Creature` enquanto
     `countersOn charge >= 8`; os limiares de habilidade são `requires`/`condition`.
   - Um estático que casa pelo tipo base (`applies`) não vê o tipo acrescentado, e é o limite
     conhecido: sem camadas.
2. **Terrenos extras**: `extraLandDrop.condition` (Exploration Broodship com 3+) e
   `op: 'extraLandThisTurn'` (`PlayerState.extraLandsThisTurn`, zerado a cada turno).
3. **Marcadores de atordoamento (CR 122.1d)**: desvirar por regra ou efeito tira um marcador em vez de
   desvirar. O gesto manual da mesa ainda desvira.
4. **`playLandsFromTop`**: oferece o terreno do topo do grimório como `playLand` (Oracle of Mul Daya,
   Augur of Autumn). Jogar terrenos do próprio cemitério não precisou de regra: a mesa já oferece
   (ADR-027).
5. **Gatilho `putIntoGraveyard`** (de qualquer zona, uma vez por card: The Gitrog Monster compra por
   terreno, não por lote). O gatilho `dies` passa a carregar o poder conhecido por último em
   `eventAmount` (Juri). `searchLibrary.count` aceita `Amount` (Scapeshift: `chosenCount`).
   `exileTop.mayPlay: 'always'` (Valakut Exploration).

Fora (fica em `manualText` e atalhos): mana extra (Lotus Cobra, Evendo Brushrazer), "terrenos entram
desvirados", conjurar permanentes do cemitério com condição, devorar (Famished Worldsire é 0/0 e
morreria antes de um gatilho), guarda, descartar card de terreno como custo, portas de Room e "até X
alvos".

## ADR-042 — Mágicas modais: `chooseModes` antes do X, modos compostos em ordem impressa

Contexto: o bug que abriu esta ADR foi o Boros Charm. Ele era `manual([...])`, então resolvia pelo
prompt de papelão (`resolveUnscripted`), que mostrava o texto "Choose one — …" seguido de cinco botões
fixos — Moer 3, Treasure, Inseto, Zumbi, "Oponentes −1 / você +". Eram sobra dos decks placeholder
(commit `0d4c6fe`), já duplicados no `ManualPanel`, e pareciam os modos da carta. Pior: o
`manualText` da carta ("Escolha um: …") não aparecia em lugar nenhum — o prompt só mostrava o oracle,
e o inspetor só mostrava `manualText` de carta scriptada. Por baixo do bug de mesa havia a lacuna de
regra: a engine não tinha mágica modal, e as ADR-036 a ADR-040 listavam "mágicas modais" como fora.
Doze cartas "Choose one/two/one or more" dos decks eram papelão por isso.

Decisão, em seis partes:

1. **Schema: a variante `spell` de `Ability` vira união** (`effects.ts`) — `SimpleSpellAbility` (a de
   sempre) | `ModalSpellAbility { kind: 'spell'; modes: SpellModes; cost? }`, com
   `SpellModes { min; max; maxIf?; list: SpellMode[] }` e `SpellMode { label; targets?; effect }`. Sem
   campo `never`: toda leitura de `spell.effect`/`spell.targets` deixou de compilar e apontou os sítios
   (`cast.ts`, `options.ts`, `LinearBot.spellEffect`), estreitados com `'modes' in spell`. Os alvos de
   um modo são DELE: `{ target: 0 }` é o primeiro alvo daquele modo. `label` é texto de mesa, em
   português. `maxIf { condition, max }` é "se você controlar um comandante ao conjurar, pode escolher
   os dois" — dado, avaliado com `evalCondition` no momento do anúncio, nunca uma op nova.

2. **`TargetSpec` `playerOrPlaneswalker`**, o "jogador ou planeswalker alvo" do Boros Charm:
   `legalTargets` junta os casos `object {types: ['Planeswalker']}` e `player who: 'any'` já existentes,
   então hexproof/shroud (ADR-036) e dano que tira lealdade (ADR-033) vieram de graça.

3. **`DecisionRequest.kind: 'chooseModes'`** (ADR-003: enumerado) com `context` de cast, `min`, `max` e
   `modes: { label, legal }[]` em ordem impressa. A ordem é CR 601.2b: modos, depois X, depois alvos
   (601.2c) — `beginCast` abre `chooseModes` numa mágica modal e o novo `chooseCastX` (a metade X que
   estava em `beginCast`) segue dali. `legal: false` é modo com um alvo sem escolha legal agora, e não
   pode ser escolhido (CR 700.2a). `Choice { kind: 'chooseModes'; modes: number[] }` é validado por
   `validateModes`: índices inteiros de modos `legal`, estritamente crescentes (sem repetir, CR 700.2d,
   e já na ordem em que resolvem), entre `min` e `max` — qualquer outra coisa é erro atômico.
   `castOptionFor` só oferece a mágica com pelo menos `min` modos legais; `needsTargets` é "algum modo
   legal tem alvo". `cancel` volta à prioridade como em `chooseX`, e `reissuePending` cancela um
   `chooseModes` em voo depois de ação manual (nenhum dos dois switches do `engine.ts` acusa caso
   faltando no compilador — os testes cobrem).

4. **Os modos escolhidos viajam como o X** (ADR-025, parte 5): `modes?: number[]` opcional nos
   contextos cast de `XChoiceContext`, `TargetChoiceContext` e `PaymentChoiceContext` (e por herança no
   `chooseObjects.forCost`), repassado nos quatro pontos do `engine.ts` que já repassavam `c.x`.
   `finishCast` continua relendo a face — `spellAsCast(face, modes)` devolve alvos e efeito, simples ou
   compostos — em vez de carregar efeito composto nos contextos. Na pilha, `StackItem.modes` e
   `description` com os rótulos unidos por " + "; no log, `spellCast.modeLabels` (o log não tem defs).
   Todo campo novo só entra quando presente: JSON de mágica não modal fica idêntico.

5. **`composeModes`/`mapTargetRefs` em vez de um ambiente por modo**: uma resolução tem um
   `env.targets` só (`GameState.resolution`, ADR-030), então os modos escolhidos viram UMA mágica — os
   alvos de cada modo um depois do outro, e os efeitos em ordem impressa (CR 700.2) com os índices de
   alvo de cada modo deslocados pelos alvos dos modos anteriores. Um modo só continua o efeito cru (bots
   leem o `op` do topo). `mapTargetRefs` é um walker genérico do JSON: reescreve `target` e
   `controllerOf` numéricos — refs de objeto/jogador/"any", Amounts (`manaValueOf`, `powerOf`…) e
   `Condition.targetIs` têm a mesma chave — e pula `token` e `script`, que carregam refs próprias
   (ficha e emblema). Genérico de propósito: uma op futura com as refs de sempre é coberta sem tocar
   nele, onde um walker tipado compilaria e esqueceria um Amount aninhado. Com alvos achatados, o
   fizzle (CR 608.2b) continua certo sem mudar `resolveTop`: a mágica só é anulada se TODO alvo de
   TODO modo sumiu, e o mesmo objeto pode ser alvo de dois modos (CR 115.3).

6. **`unsupportedScriptFeatures` passa a olhar mágica modal**: pelo menos dois modos;
   `1 <= min <= max <= modos`; `maxIf.max` acima de `max` e até o número de modos; rótulos não vazios e
   distintos (são chave de React); nenhum `effect`/`targets` no topo junto de `modes` (bundle JSON não
   passa pelo compilador); e todo índice de alvo dentro do efeito de um modo é menor que os alvos
   daquele modo — pega o autor que escreve índice global. O walker de palavras-chave de
   `scripts.test.ts` desce nos modos (o ramo `'effect' in ab` pularia em silêncio).

Seis cartas reais saíram do papelão, texto de oracle conferido contra `data/cards.sqlite` (ADR-012):
**Boros Charm** (Aragorn), **Cleansing Nova**, **Farewell** e **Akroma's Will** (Giada), **Austere
Command** (Cloud e Giada) e **Sheoldred's Edict** (Sephiroth). Akroma's Will é script parcial: os dois
modos e o `maxIf` de comandante são regra, "proteção contra cada cor" fica em `manualText`. Continuam
manuais, cada uma por um modo que a álgebra não diz: **Rakdos Charm** (a fonte do dano é cada
criatura, não a mágica — vínculo com a vida e toque mortal mudariam o resultado), **You Find Some
Prisoners** (escolher sem mover, e mana "como se fosse de qualquer cor"), **Jeska's Will** (adiciona
mana; não há pool) e **Cloud's Limit Break** (Tiered: custo adicional por modo). Quatro fixtures
inventadas (`TEST_TRIAD_CHARM` com X e `playerOrPlaneswalker`, `TEST_TWIN_COMMAND` com toda ref
aninhada que um modo carrega, `TEST_OMEN_SWEEP` sem alvo, `TEST_COMMAND_WILL` com `maxIf`),
`packages/engine/test/modes.test.ts` (31 casos), fuzz de RandomController e LinearBot com um deck só
de modais em `bots.test.ts`, e um caso por carta nos testes de deck.

A mesa, junto: `chooseModesPrompt` em `usePrompt.tsx` — um botão por modo, desabilitado sem alvo legal;
"escolha um" decide no clique, o resto alterna e confirma dentro de `min..max`; Cancelar sempre.
`choosingTargets` trava o painel manual durante `chooseModes`. O prompt de papelão perdeu os cinco
botões fixos (fica Anular e Feito) e mostra o `manualText` da carta, que o `resolveUnscripted` passa a
carregar como `oracleText` já carregava; o inspetor mostra `manualText` também de carta `manualOnly`.

Consequências: `RandomController` cancela 1 em 4 e escolhe um subconjunto legal do tamanho permitido;
`LinearBot` escolhe os primeiros `min` modos legais e julga a mágica pelo primeiro modo (aproximação:
bate com o que ele escolhe sempre que esse modo é legal). As listas de "fora" das ADR-036 a ADR-040
ficam como registro do que era verdade quando foram escritas; os cabeçalhos dos arquivos de deck foram
atualizados. Fica de fora, cada um esperando a própria ADR: habilidade ativada modal (Cankerbloom já é
duas ativadas), gatilho modal (CR 700.2b, escolhido ao empilhar — Black Market Connections segue com
atalhos), custo por modo (Tiered), modo repetível e spree/escalate.

## ADR-043 — Rede na internet: Durable Object autoritativo + Access Free (US$0)

Contexto: a ADR-026 entregou host autoritativo por WebSocket **LAN**. Amigos em casas diferentes
precisam de um host alcançável sem instalar `cloudflared`/`pnpm host` em casa, com segurança à
frente do custo. O cliente web já está publicado; o círculo de amigos já usa Cloudflare Zero Trust
(Access com OTP por e-mail + whitelist).

Decisão:

1. **Autoridade na Cloudflare**: um Worker + Durable Object `Room` por partida. O `Host`
   transport-agnóstico (agora em `packages/host`) roda dentro do DO; clientes só recebem
   `project(state, seat)`. LAN (`pnpm host` + `hostServer.ts`) permanecia para dev — removida na
   ADR-056, depois que esta rede online foi validada em playtest.

2. **Custo US$0 no MVP**: Workers Free + DO SQLite Free + Access Free (≤50 users). Hibernation
   WebSocket entre ações de EDH. Workers Paid (~US$5) só se as quotas Free apertarem — mesmo código.

3. **Auth**: (a) Cloudflare Access no **Pages** (`mtg-runner.pages.dev` — PIN + allowlist);
   (b) HTTP do browser → proxy same-origin `/api/edge` (Pages Function) com
   `EDGE_PROXY_SECRET` no Worker — **sem** Access no hostname do Worker (cookie Access
   `pages.dev`↔`workers.dev` é third-party e quebra o SPA; o browser reporta como CORS);
   (c) `roomId` aleatório + **token por assento** no DO para WS/assento. Nunca Access
   “Worker destination” (403 no upgrade WebSocket).

4. **Persistência para hibernação**: `Host.snapshot()` / `restore()` grava `GameState` + policies no
   storage do DO após cada `submit`/`create`. TTL por alarm (~6 h sem atividade). Deploy do Worker
   ainda derruba WS (sobrevivência mid-deploy fica para iteração futura / log de ações).

5. **UX**: `POST /rooms` (via `/api/edge`) abre uma sala de espera (ainda sem `createGame`). Um
   convite (`?room=&lobby=`) basta; quem entra recebe o próximo assento livre (fixo — sem trocar)
   e escolhe o deck entre os bundles Commander já scriptados (mini-picker; import de lista é V1.4).
   Presença e snapshot da espera vão por **WebSocket hibernável** no Worker (`VITE_EDGE_URL`,
   mesmo caminho da partida); `claim`/`start`/deck continuam HTTP no proxy. Sem poll GET. Fechar
   o socket inicia grace (~25 s) para F5; depois o assento libera. Quem sobe a sala escolhe quantos
   bots preenchem vazios (0..vazios); a mesa empacota em 2–4 assentos densos.
   `POST /rooms/:id/start` cria a partida e empurra `phase: playing` nos sockets de lobby.
   Durante a partida, `Host.connect`/`disconnect` emite `{type:'presence', away}` (humanos que
   já sentaram e cairam). A mesa mostra chip/banner após ~2,5 s (F5 não pisca) e oferece
   `awayAct` para passar prioridade, pôr um bot ou eliminar. Nome na mesa é o do deck.

Fora: Tunnel/`cloudflared`, WebRTC para estado do jogo, Containers (plano B se o isolate bloquear),
identidade forte por conta além do Access, picker de deck por assento no create (MVP embaralha os
bundles Commander pela seed como o setup solo).

Consequências: `packages/host` é a fronteira compartilhada desktop/edge; testes LAN existentes
continuam; playtest online exige deploy `pnpm --filter @mtg-runner/edge run deploy` + app Access
self-hosted no hostname + emails dos amigos na policy. I3 endurece o Worker sem mudar o contrato:
rate limit em `POST /rooms` (DO `Limiter`, 5/15 min por e-mail Access ou IP), logs JSON sem mão/
`pending`/token, JWT Access opcional no processo (`ACCESS_TEAM_DOMAIN` + `ACCESS_AUD`; wrangler
local continua aberto). Iterações I1–I4 (critérios de entrega) vivem em `docs/ROADMAP.md` § V1.2.1
— não nesta ADR.

## ADR-044 — Feedback: GitHub Issues é o registro, o Discord é a notificação

Contexto: o "Enviar feedback" da mesa montava um embed do Discord — com dump dos últimos 40
eventos do log — e publicava num canal único (`VITE_DISCORD_WEBHOOK_URL`). Os quatro tipos de
relato caíam todos no mesmo lugar, diferenciados só pela cor. Esse canal é onde os quatro amigos
conversam: o espaço social virou depósito de log. Pior, mensagem de chat não tem estado — não
fecha, não prioriza, não tem dono e não volta pro autor. Não havia caminho de volta nenhum: o CI
não anunciava nada, não havia changelog, e `APP_VERSION` estava chumbado em `'0.0.1'`, então todo
relato reportava a mesma versão. A feature nunca teve ADR.

Decisão:

1. **GitHub Issues é a fonte da verdade.** O relato vira issue com labels `tipo:<kind>` e
   `via:mesa`; o texto livre abre o corpo e o diagnóstico (versão, modo, assento, seed, erro,
   últimos eventos) fica dobrado num `<details>`. É onde triagem, milestone e fechamento junto do
   commit já acontecem. O Discord nunca guarda estado; ele reflete o estado.

2. **Três superfícies no Discord, e o chat não é uma delas.** O canal de conversa dos jogadores
   não recebe nada automatizado, nunca. `#relatos` é um canal **Forum**: uma thread por relato,
   com tags espelhando o estado da issue (`aberto`/`em andamento`/`corrigido`/`não é bug`). Post
   de fórum não entra na timeline do chat, então o barulho some por construção, cada bug ganha
   thread pra discussão e a tag dá o display de status de graça. `#novidades` recebe uma mensagem
   por deploy. A thread é um ponteiro: leva o texto livre e o link da issue, nunca o log.

3. **Bot sem processo.** Tudo que o bot faz é REST (`POST /channels/:id/threads` e, nas fases
   seguintes, `PATCH` de tags e `GET` de reações). Sem gateway, sem host, sem uptime pra cuidar.

4. **O endpoint mora no edge Worker** (`POST /feedback`, `apps/edge/src/feedback.ts`). Um PAT do
   GitHub nunca pode viajar no bundle — `VITE_*` é público —, mesmo raciocínio do
   `EDGE_PROXY_SECRET` da ADR-043. `functions/api/edge/[[path]].ts` já é catch-all, então
   `POST /api/edge/feedback` chega no Worker sem Pages Function nova. Herda `gateAccess` e ganha
   bucket próprio no `Limiter` (`post-feedback`, 10/10 min), o que exigiu o DO aceitar
   `limit`/`windowMs` do chamador em vez das constantes fixas de `POST /rooms`.

5. **Falha parcial é sucesso.** Criada a issue, um Discord fora do ar ainda responde 200: o relato
   está salvo e a mesa está no meio de uma partida. O id da thread é escrito de volta no corpo da
   issue (`<!-- discord-thread: … -->`), que é como o job de deploy acha a thread pra marcar
   "corrigido".

6. **Morre o proxy aberto.** `functions/__discord_webhook/[[path]].ts` (duas cópias) encaminhava
   qualquer `<id>/<token>` pra qualquer webhook do Discord, sem allowlist, sem segredo e sem rate
   limit. Some junto o proxy do Vite, a capability `http:default` do Tauri para
   `discord.com/api/webhooks/*`, a env `VITE_DISCORD_WEBHOOK_URL` e o guard do arquivo no CI.

7. **A versão passa a se mover sozinha**: `vite.config.ts` injeta `__APP_VERSION__` de
   `package.json` + short SHA. Sem isso o campo "versão" do relato é ruído e a fase 2 não consegue
   dizer "corrigido na versão X".

Fora (fases seguintes, ver `docs/ROADMAP.md`): o job de deploy que posta em `#novidades`, comenta
"corrigido" na thread e menciona o autor; o modal de novidades in-app; e a votação por reação
virando prioridade. Fora também: OAuth do Discord — quem relata é um nome lembrado no
`localStorage` (`mesao.reporter`), prefilado com o nome do assento, o que basta num grupo de quatro
amigos e não inventa um cadastro.

Consequências: `pnpm dev` puro não registra relato — precisa do `wrangler dev` no `apps/edge`; sem
ele o modal cai no fallback de clipboard, que continua existindo pra qualquer falha (o texto do
jogador nunca se perde). Secrets novos no Worker: `GITHUB_TOKEN` (PAT fine-grained, só
`Issues: write`), `GITHUB_REPO`, e os opcionais `DISCORD_BOT_TOKEN`, `DISCORD_GUILD_ID`,
`DISCORD_FORUM_CHANNEL_ID`, `DISCORD_TAG_OPEN` — sem eles o relato vira issue e o Discord é pulado.
`tauri-plugin-http` continua registrado no Rust mas nenhum código JS o usa mais.


## ADR-045 — Jogo que voa + voltar a fita (yield agressivo e rewind, supersede item 5 da ADR-027)

Contexto: com quatro humanos na mesa, prioridade rigorosa (ADR-004) significa que toda mágica, toda
habilidade ativada, todo gatilho gera uma rodada de "passar" pelos quatro assentos antes de resolver.
O auto-pass da ADR-027 item 5 (`packages/host/src/autoPass.ts`) já resolvia as janelas vazias, mas
tinha um portão duro — `if (stackSize > 0) return false` — que mandava QUALQUER coisa na pilha
perguntar aos quatro assentos, em série. Duas alternativas foram descartadas antes desta: um auto-pass
que olhasse `pending.options`/a mão para decidir se para (vaza pelo relógio — exatamente o que a
ADR-027 já proibia: "Instant na mão nunca é critério") e uma janela de resposta uniforme de alguns
segundos por objeto na pilha (não vaza, mas troca "muitos prompts curtos" por "muitas pausas curtas" —
ainda atrasa o jogo). A decisão foi inverter o problema: o jogo nunca espera, e quem quis agir sobre
algo que já aconteceu volta a fita.

Decisão:

1. **`YieldPolicy` ganha `yieldOthers` (padrão `true`) e `holdOnce`** (`packages/host/src/autoPass.ts`).
   `yieldOthers` auto-passa toda janela no turno de OUTRO assento, pilha cheia inclusive — é o "sempre
   passar no turno alheio". No seu PRÓPRIO turno, um objeto de OUTRO assento no topo ainda para
   (responder ao oponente); o objeto que **você** acabou de pôr na pilha cede, no mesmo espírito do
   Arena — responder a si mesmo só com `fullControl` (segurar prioridade, tecla H) ou `holdOnce`.
   `passTurn` (F6) atravessa a própria pilha também — "terminei mesmo esta rodada". `holdOnce` é
   one-shot: força uma parada real na próxima janela do assento, armado só por `Host.rewind` e limpo
   assim que essa janela é servida (`Host.submit`). Nada aqui olha para a mão — controlador do topo
   da pilha é informação pública, e a proibição da ADR-027 continua valendo ao pé da letra.
2. **`Host` mantém um anel de histórico** (`{seq, state, label, seat?}[]`, `packages/host/src/host.ts`),
   um estado por evento de `drive()`, com o off-by-one deliberado de guardar o estado **anterior** ao
   evento — rewind para aí desfaz o evento e tudo depois; guardar o posterior faria você voltar e ser
   auto-passado de novo no mesmo instante. Só a PRIMEIRA entrada do lote de um `submit()` carrega o
   assento que agiu (as demais são auto-pass de outros assentos, não decisão de ninguém) — é o que
   permite Ctrl+Z mirar "minha última decisão" sem precisar atribuir autor a cada tipo de evento.
   Podado no início de cada turno mais um teto rígido (500); **não entra em `HostSnapshot`** (ADR-043
   já persiste `GameState`+policies a cada `submit`, mas serializar o anel multiplicaria o tamanho do
   snapshot pelo comprimento dele) — rewind não sobrevive a hibernação do DO nem a deploy, mesma
   fronteira que a I4 da ADR-043 já deixa em aberto para o log de ações.
3. **`Host.rewind(seat, to)`** é unilateral: qualquer assento volta quando quiser, sem espera nem
   votação — coerente com a ADR-021/027 (papelão já confia no humano e usa o log como antídoto, não
   trava o jogo pedindo aprovação). Restaura o estado, arma `holdOnce` no assento que pediu (sem isso
   o re-drive é determinístico — mesmo RNG, mesmos bots — e auto-passaria esse assento de volta ao
   mesmo lugar), transmite `{type:'rewound', by, to, undone}` para a mesa inteira e reprojeta `view`
   fresco por assento. Alcance limitado ao turno corrente pela mesma poda do item 2. Protocolo aditivo
   em `packages/host/src/protocol.ts`: `ToWorker.rewind`/`FromWorker.rewound`/`isRewind` (mesma regra
   de identidade do `awayAct` — o assento vem da conexão, nunca do payload); `ViewStep.seq` e
   `anchors: {seq, label, seat?}[]` (pontos de retorno do turno, mandados junto de toda projeção).
4. **`ViewStep.view` vira opcional**, e o host pula `project()` para `priorityPassed`/`stepBegan`
   (nunca pintam — `AnimationQueue` já os colapsa sem paint desde a ADR-027). Isso não é sobre o anel
   de histórico — guardar um estado retido é barato (Immer compartilha estrutura; é só um estado a
   mais vivo na árvore) — é sobre o fan-out de projeção em `Host.run()`, que roda `sinks × steps`
   vezes: sem este corte, deixar `yieldOthers` de fato atravessar uma pilha cheia multiplicaria
   exatamente essas chamadas de `project()`, a maioria delas descartadas pelo cliente de qualquer
   jeito. `AnimationQueue` mantém a view corrente quando `view` vem ausente em vez de apagar o tabuleiro.
5. **UI**: `Controls.tsx` ganha o toggle de `yieldOthers` ao lado do de controle total; `Ctrl+Z` mira
   a entrada mais recente do anel marcada com o seu assento; a mesa mostra um banner "fulano voltou a
   fita — desfez N eventos" com botão de dispensar; a política persiste em `localStorage` (antes,
   Worker novo sempre voltava para `DEFAULT_YIELD`). De caminho, corrigido um bug antigo:
   `engine.worker.ts` aplicava a política ao `viewer` em vez do assento — quebrava em god view, caindo
   no assento 0.

Fora: janela de veto ou consentimento para o rewind; rewind cruzando turno; log de ações persistido e
replay (continua reservado para ADR própria, ADR-026); sobrevivência a deploy/hibernação (I4 da
ADR-043); qualquer afrouxamento de prioridade na engine — `packages/engine` não muda nesta ADR, só
`packages/host` e o cliente.

Consequências: rewind não desfaz informação já revelada (quem viu, viu) nem sobrevive a uma queda do
processo host/DO — é uma rede de segurança de sessão, não um log de partida. F6 mudou de
comportamento (agora atravessa a própria pilha também): `apps/desktop/test/autoPass.test.ts` foi
reescrito para a semântica nova. `DEFAULT_YIELD.yieldOthers = true` é a mudança de comportamento
visível — mesa nova já sobe com o jogo voando; quem quer controle total continua tendo o botão de
sempre. Revisão posterior: o próprio objeto no topo também cede (não pergunta "Responder?" a você
mesmo), salvo `fullControl` / parada de fase / `holdOnce` — `shouldAutoPass` passou a receber o
controlador do topo em vez do tamanho da pilha.

Revisão posterior — **o F6 arma contra a janela que você está vendo, nunca contra uma que a animação
ainda não alcançou**. A mesa relatou o sintoma como bug de descarte: com 8 cartas na mão o prompt
"Mão acima do limite" abria antes de qualquer jogada e fechava o turno. O descarte era só o sintoma —
`shouldAutoPass` só responde janela de prioridade, então o descarte do cleanup é a primeira coisa
capaz de parar um assento cujo turno inteiro foi auto-passado. A causa é que `passTurn` é armado pelo
cliente e expirado pelo host (`Host.clearPassTurn`, só num turno POSTERIOR ao de armamento), e os dois
discordavam sobre "agora": a `AnimationQueue` só libera `pending` quando drena, enquanto o host já
está parado no seu próprio main 1 do turno seguinte. Um F6 apertado ali era carimbado no turno que
ainda não tinha começado na tela, e nunca expirava dentro dele. O host não consegue separar esse caso
de um F6 legítimo no próprio main 1 — mesmo turno, mesma `pending`, mesmo `decisionId` —, então a
trava é do cliente: `canArmPassTurn` exige uma janela de prioridade aberta do próprio assento (a mesma
guarda que o Shift+Espaço já tinha), e desarmar segue livre, porque com F6 vivo não sobra janela para
cancelar. Três reforços vieram junto: `loadPolicy` zera `passTurn`/`holdOnce` (armes de um tiro não
são preferência, e o `useRef` que datava o armamento não sobrevivia ao reload, deixando um F6 eterno
no `localStorage`); `Host.setPolicy` só carimba na transição false→true, já que todo setter do cliente
posta a política INTEIRA; e ajustar cessão à mão (`setHold`/`setYieldOthers`/`toggleStop`) ou voltar a
fita desarma o F6 — steering e "pular adiante" são intenções incompatíveis, e sem isso `passTurn`
vencia o `holdOnce` que o rewind arma e o Ctrl+Z passava batido pela janela pedida.

Segunda rodada, mesmo sintoma por outra causa — **a expiração do F6 lia um número de turno velho**.
A trava acima só cobria o F6 armado sem querer; um F6 legítimo, apertado no próprio main 1, continuava
engolindo o turno SEGUINTE. `Host.clearPassTurn` comparava o turno armado contra `this.state.turn.number`,
mas `Host.state` só é atribuído quando o lote inteiro do `drive()` retorna — e com bots nos outros
assentos (a mesa solo) o `drive` nunca quebra por eles, então um único lote corre do seu main 1, pela
rodada toda, até o seu main 1 seguinte. Ao chegar lá, `this.state` ainda era o turno em que o lote
começou, `now <= armed` continuava verdadeiro e o F6 nunca expirava — auto-passando aquele turno
inteiro até o descarte do cleanup. `DriveDeps.clearPassTurn` passou a receber
`(seat, turnNumber)` com o turno que o **drive** alcançou, que é o único que conhece o presente. O
teste que cobre isso monta a mesa solo de propósito (bot no assento vizinho), porque uma mesa só de
humanos quebra o lote a cada janela própria do oponente e esconde o bug.

## ADR-046 — Feedback fase 2: o caminho de volta (CI anuncia, changelog.json avisa)

Contexto: a fase 1 (ADR-044) fechou metade do laço — o relato vira issue e thread — mas nada volta
pro autor quando o bug é corrigido, e `APP_VERSION` andar sozinho (ADR-044 item 7) não servia pra
nada sem alguém lendo essa versão em algum lugar. `docs/ROADMAP.md` já previa "job de CI depois do
deploy verde... posta as notas em `#novidades`... comenta na thread, troca a tag pra `corrigido` e
menciona quem relatou... changelog.json no bundle... modal de novidades quando a versão muda".

Decisão:

1. **`POST /release` é a continuação de `POST /feedback`, no mesmo Worker.** `apps/edge/src/
   release.ts` reusa o raciocínio da ADR-044 (PAT e bot token nunca saem do Worker) em vez de dar
   ao GitHub Actions seus próprios segredos de GitHub/Discord — CI só precisa saber falar com o
   Worker, não com as duas APIs. O gate é o mesmo `gateAccess` de sempre: CI chama o Worker direto
   (não pelo proxy do Pages) com `X-Mesao-Proxy-Secret`, que também precisa existir como secret do
   **repositório** GitHub (valor igual ao secret do Worker) — são dois cofres diferentes com o
   mesmo segredo dentro.
2. **O endpoint faz duas coisas, as duas best-effort.** Posta as notas em `#novidades` (canal de
   texto comum, não o fórum `#relatos`); e, pra cada issue com label `via:mesa` fechada desde
   `since` (busca por `GET /search/issues`), acha a thread pelo `<!-- discord-thread: … -->` que a
   ADR-044 já escreve no corpo, comenta "corrigido em `<versão>`" nela, troca a tag pra
   `DISCORD_TAG_FIXED` e menciona quem relatou — lido do fato `- quem: …` que `bugReport.ts` já
   grava no corpo, resolvido contra `DISCORD_REPORTER_IDS` (JSON `nome → id do Discord`, secret
   novo do Worker; sem mapa, ou sem o nome nele, cai pro nome em texto puro, sem menção real).
3. **`since` mora no próprio changelog, não num processo ou Durable Object novo.** O script de CI
   (`scripts/announce-release.ts`) usa a `date` da entrada mais recente de `apps/desktop/public/
   changelog.json` como o corte de "issues fechadas desde o último anúncio" — o arquivo já é a
   fonte da verdade de "quando foi o último anúncio", então não precisa de outro lugar pra
   lembrar disso.
4. **`changelog.json` é um arquivo estático no bundle do Pages, não uma rota do Worker.** O
   roadmap pedia "no bundle", e servir por rota exigiria o mesmo Access/proxy-secret que o app já
   tenta evitar pra um dado que não é sensível. Em vez disso, o script de CI escreve o arquivo,
   comita com `git commit`/`git push` pra `develop` — usando o `GITHUB_TOKEN` que o próprio Actions
   já injeta pro job (`permissions: contents: write`), nenhum PAT novo — e é ESSE push (não o
   deploy) que faz o Cloudflare Pages reconstruir o bundle com a entrada nova dentro. A mensagem do
   commit carrega `[skip announce]`; o job `announce` do `ci.yml` recusa rodar de novo quando o
   commit que o disparou já tem essa marca, senão o próprio push viraria um novo push.
5. **O app só faz `fetch('/changelog.json')` e compara contra `localStorage`.** Sem "seen version"
   guardado (primeiro lançamento deste navegador), mostra só a entrada mais nova, nunca o
   histórico inteiro. `unseenEntries` (`apps/desktop/src/game/changelog.ts`) é puro o bastante pra
   testar sem tocar em `localStorage`/`fetch` de verdade.
6. **Notas do changelog vêm do `git log`, não das issues fechadas.** São coisas técnicas diferentes
   — "o que mudou nesse deploy" (commits) vs. "quais relatos esse deploy resolve" (issues) — e
   nada garante que todo commit fecha uma issue nem vice-versa. `git log --no-merges` entre o SHA
   anterior e o atual, sem merges, é o texto mais barato que já existe pra "o que mudou".

Fora (fase 3, ver `docs/ROADMAP.md`): votação por reação virando `votos:N` na issue e um ranking
fixado em `#relatos`.

Consequências: dois secrets novos precisam existir nos dois lugares — `EDGE_PROXY_SECRET` também
como secret do **repositório** GitHub (Settings → Secrets → Actions), além do já existente no
Worker; e "Workflow permissions" do repositório precisa permitir leitura/escrita pro
`GITHUB_TOKEN` do Actions, senão o `git push` do changelog falha. Sem `DISCORD_NOVIDADES_CHANNEL_ID`
o anúncio é pulado (mas o changelog.json ainda é escrito); sem `DISCORD_TAG_FIXED` a thread recebe
o comentário mas não muda de tag; sem `DISCORD_REPORTER_IDS` (ou sem o nome nele) a thread menciona
o nome em texto, não a pessoa de verdade. Sem commit novo desde o último anúncio (`git log` vazio),
o job não publica nada — não existe "changelog vazio" no ar.

## ADR-047 — Feedback fase 3: votação por reação vira prioridade

Contexto: as fases 1 e 2 (ADR-044, ADR-046) fecham o relato e o retorno, mas nada diz qual relato
importa mais pros quatro amigos — hoje a única ordem é "o que a issue lista", sem sinal de quantas
pessoas bateram no mesmo problema. `docs/ROADMAP.md` já previa a peça que falta: "o bot reage 👍 no
primeiro post de cada thread... um cron lê as reações, escreve `votos:N` como label na issue e
atualiza uma mensagem fixada em `#relatos` com o ranking."

Decisão:

1. **Votar é reagir.** `reactStarter` (`apps/edge/src/votes.ts`) roda dentro de `fileFeedback`
   (ADR-044) assim que a thread é criada: o bot reage 👍 na mensagem inicial dela. Num canal Forum a
   mensagem inicial de uma thread SEMPRE compartilha o id da própria thread, então um único id (o que
   `createThread` já devolve) basta pra reagir e, depois, pra contar. Nenhum comando novo, nenhuma
   conta nova — clicar no emoji que o próprio bot deixou pronto é o voto.
2. **Um cron no mesmo Worker, não um job de CI novo.** Mesmo raciocínio do item 3 da ADR-044 ("bot
   sem processo", que já previa "PATCH de tags e GET de reações" como o resto do trabalho): um Cron
   Trigger do Cloudflare Workers (`[triggers] crons` no `wrangler.toml`, `scheduled()` em
   `apps/edge/src/index.ts`) chama `tallyVotes`, que reusa os mesmos `GITHUB_TOKEN`/
   `DISCORD_BOT_TOKEN` do Worker — nenhum segredo novo, nenhum runner de CI precisando falar com
   GitHub ou Discord. Free tier cobre cron triggers; `*/30 * * * *` (a cada 30 min) é conservador o
   bastante pra uma mesa de quatro amigos sem estourar o rate limit de `/search/issues` do GitHub
   (30/min autenticado).
3. **A contagem lê a mensagem, não lista reagentes.** `GET /channels/{id}/messages/{id}` já devolve
   `reactions[].count` e `reactions[].me` por emoji — não precisa paginar `GET .../reactions/{emoji}`
   pra somar gente. `me: true` é a própria reação do bot (item 1), descontada da contagem final; sem
   isso todo relato nasceria com um voto fantasma.
4. **`votos:N` é escrito só quando há voto, e só quando muda.** Um relato sem reação não ganha
   `votos:0` (ruído permanente na issue); um relato cujo `N` já está correto não sofre PATCH
   nenhum — `syncVoteLabel` compara o conjunto de labels antes de chamar o GitHub. A label em si é
   criada sob demanda (`POST /repos/.../labels`, best-effort, uma tentativa por nome por corrida):
   como o placar sobe e desce, o repositório acumula uma `votos:N` por contagem já vista — é o preço
   literal de "a label é o contador", não um bug.
5. **"Mensagem fixada em #relatos" é um post de fórum fixado, não uma mensagem solta.** Um canal
   Forum não aceita mensagem fora de uma thread, então "fixar uma mensagem" só existe como fixar um
   POST (thread) — a flag `PINNED` (`1 << 1`) do canal-thread, a mesma usada pelo cliente oficial do
   Discord no botão "fixar post". `tallyVotes` acha esse post de novo a cada corrida por nome
   (`📊 ranking de votos`) entre as threads ativas da guild (`GET /guilds/{id}/threads/active`,
   filtrado por `parent_id`) — sem DO, sem KV, sem estado novo pra lembrar o id. Ele nasce na
   primeira corrida com voto nenhum (mensagem "ainda sem votos") e depois só tem o conteúdo
   reescrito; edita só quando o texto muda, pelo mesmo motivo do item 4 — sem isso, cada corrida do
   cron reeditaria a mensagem à toa.
6. **Sem tag no post do ranking.** As tags do fórum espelham estado de UM relato (`aberto`/
   `corrigido`, ADR-044); o ranking não é um relato, então não carrega `DISCORD_TAG_OPEN` nem tag
   nenhuma. Se o fórum um dia exigir tag obrigatória pra postar, a criação desse post passa a falhar
   silenciosamente (best-effort, como todo o resto desta ADR) até alguém desmarcar essa opção no
   Discord.

Fora: notificar quem seria "dono" do ranking; decair voto por tempo; exigir reação de assento
específico (um 👍 de qualquer conta no servidor conta — mesmo espírito de "não inventa cadastro" da
ADR-044); paginar mais de 10 relatos no ranking (`RANKING_TOP_N`); mover o placar pra uma Durable
Object própria — sem necessidade enquanto o Discord já guarda a contagem de graça.

Consequências: pinar o post do ranking exige a permissão "Gerenciar tópicos" pro bot no canal
`#relatos` — sem ela, a criação/edição do conteúdo ainda funciona, só o post não fica no topo depois
de inativo. `DISCORD_GUILD_ID` passa a ser obrigatório pro ranking (já era opcional só pra montar a
URL de convite da thread, ADR-044) — sem ele, `tallyVotes` ainda escreve `votos:N` nas issues,
só pula o post fixado. Nenhum secret novo: reusa os mesmos do Worker desde a ADR-044/046.

## ADR-048 — Feedback fase 4: notas de changelog em linguagem de jogador

Contexto: as mensagens que o job `announce` posta em `#novidades` (e o mesmo conteúdo no modal
"novidades" do app, ADR-046) vinham de `git log --pretty=format:%s` quase sem tratamento — o array de
subject lines virava, ao mesmo tempo, `changelog.json`'s `notes` e o corpo da mensagem do Discord. O
resultado real misturava `refactor: update Controls component UI and functionality`, inglês e
português, e um link de compare do GitHub com dois hashes de 40 caracteres — "muito técnico" pros
quatro amigos que só querem saber o que mudou na mesa. O item 6 da ADR-046 já dizia por quê: `git log`
cru era "o texto mais barato que já existe" — uma escolha de custo de engenharia, não de tom.

Decisão:

1. **Tipo de commit já diz se a linha interessa a quem joga.** `classifyNotes`
   (`scripts/announce-release.ts`) lê a subject line no formato conventional-commit
   (`tipo(escopo)?: texto`) e só deixa passar `feat:` (vira o tópico "Novidades") e `fix:` (vira
   "Correções"); qualquer outro tipo (`chore`, `refactor`, `docs`, `style`, `test`, `ci`, `build`) ou
   commit sem prefixo reconhecido é descartado antes de chegar em `ChangelogEntry`/`ReleaseRequest`.
   Isso empurra "escrever pro jogador" pro momento de escrever o commit — `feat:`/`fix:` vira texto
   final, sem reescrita nem tradução automática além de garantir sentence case na primeira letra
   (não há LLM nesse pipeline, e
   adicionar um seria complexidade desproporcional pro tamanho do projeto). A convenção correspondente
   entrou em `CLAUDE.md` (seção Convenções): subject de `feat:`/`fix:` é frase curta em português,
   sentence case, sem emoji, sem nome de componente/arquivo nem número de ADR. Os cabeçalhos dos
   tópicos (modal e `#novidades`) também vão em sentence case e sem emoji — "Novidades"/"Correções".
2. **`ChangelogEntry`/`ReleaseRequest` trocam `notes: string[]` por `highlights`/`fixes`.** Os dois
   arrays via o mesmo caminho de sempre (CI → `POST /release` → Discord, e CI → `changelog.json` →
   modal do app) — só que agora já classificados na origem; `apps/edge/src/release.ts` não faz
   nenhuma classificação, só formata o que recebe.
3. **Deploy sem `feat:`/`fix:` não anuncia nada.** Antes, qualquer commit (mesmo um `refactor:`
   isolado) disparava um post "novidades" com aquele texto cru. Agora, se `highlights` e `fixes`
   saem vazios da classificação, o script pula o release inteiro (mesmo caminho de "nada novo desde o
   último anúncio") — sem post no Discord, sem entrada nova no changelog.json. Menos ruído pros
   quatro amigos é melhor do que um "ajustes internos" a cada refactor.
4. **O link de compare do GitHub some da mensagem do Discord.** Dois hashes de 40 caracteres eram o
   artefato mais "cru" da mensagem e não ajudavam quem só quer saber o que mudou; `compareUrl`
   continua em `changelog.json` e no botão "ver diff" do modal do app (opt-in, útil pro próprio
   Daniel), só não vai mais pro `#novidades`.
5. **Cada anúncio avança automaticamente o patch e a versão exibida perde o sufixo do commit.** O
   job usa a entrada mais recente do próprio changelog como estado (`0.0.1` → `0.0.2`), sem depender
   do `package.json` ser atualizado à mão. `0.0.2+de43643` vira `v0.0.2` em toda superfície que
   o bot posta no Discord e no cabeçalho do modal (`displayVersion`, duplicada de propósito em
   `apps/edge/src/release.ts` e `apps/desktop/src/game/changelog.ts` — mesmo padrão de não
   compartilhar um pacote novo só pra isso que o resto do pipeline já segue). O `version` completo
   com sufixo continua sendo a chave de unicidade gravada em `changelog.json` e em
   `localStorage['mesao.seenVersion']` — só a exibição muda.
6. **As quatro entradas existentes de `changelog.json` foram reescritas à mão** pra forma nova
   (`highlights`/`fixes`), com as linhas `refactor:` removidas e o texto restante em português
   direto, sem nome de componente nem ADR — não valia a pena escrever uma migração pra quatro
   entradas.

Fora: reescrita automática/LLM do texto do commit; enforcement de conventional commits via
commitlint/hook (a regra em `CLAUDE.md` é disciplina, não ferramenta); categorias além de
"Novidades"/"Correções" (`perf`, por exemplo, continua caindo fora até haver necessidade real).

Consequências: um commit que devia aparecer pro jogador mas não usa `feat:`/`fix:` simplesmente não
aparece — o conserto é escrever o commit certo, não o pipeline adivinhar. `scripts/**/*.test.ts` entrou
no `test.include` do `vitest.config.ts` (nunca tinha cobertura de teste antes) pra `classifyNotes` ser
testável isolado; o `await main()` de topo de arquivo de `announce-release.ts` passou a rodar só
quando o script é executado direto (`tsx scripts/announce-release.ts`), não quando importado num
teste.

## ADR-049 — Pool flutuante de papelão: complementa o planejador, não o substitui

Contexto: a ADR-021/022 fizeram da mana a única exceção dura do enforcement híbrido — sem
`manual.addMana`, sem pool, fonte que `manaSources` não enxerga era permanente morto. Na mesa isso
travava o cast quando a geração era papelão (Lotus Petal, Signet, filtro híbrido): virar no menu
ainda piorava, porque a fonte saía da lista e não havia onde guardar o mana. O pedido da mesa foi
poder tapar, ver o total, e conjurar — sem trocar o gesto de hoje (clicar o feitiço auto-paga).

Decisão, em partes:

1. **O planejador continua o caminho normal.** Clique no feitiço, reserva (`pay.prefer`),
   `confirmCreatures` e o prompt `payment` não mudam. Com o pool vazio, `planPayment` devolve o
   mesmo conjunto de taps de antes (teste de regressão). Bots (`manualAllowed: false`) nunca
   enxergam o pool.

2. **`PlayerState.mana`** é `Partial<Record<ManaType, number>>` (W/U/B/R/G/C, zeros omitidos),
   público na view. Duas ações manuais, mesmo gate de `adjustLife`:
   - `manual.addMana { player, pip, delta: ±1 }` — crédito de papelão na barra. Evento `manaChanged`.
   - `manual.produceMana { objectId, pips }` — opcional, no menu da carta / expand; a fonte precisa
     estar em `manaSources` do controlador e sem `debt`. Tapa, coloca no pool, dispara
     `sideEffect`/sacrifício. Any-color: o jogador escolhe o pip. **Virar** continua sem gerar mana.

3. **Pagamento = fontes + pool como cobertura.** `coverable` conta o flutuante; `trimToMinimal`
   só corta permanentes. `castOptionFor` oferece a carta quando pool + fontes cobrem — um `{1}{G}`
   com uma Floresta acende depois de `+C`, e a Floresta ainda é tapada pelo plano. Sobra fica até
   o fim do step. Surplus de um TAP (Sol Ring pagando `{1}` pelo auto-pay) continua perdido.

4. **Esvazia no fim do step** (CR 500.4) em `nextStep`: `manaEmptied` se havia sobra. Não esvazia
   ao passar prioridade.

Consequências: a barra mostra o rótulo **mana** e os pips das fontes (o que já existia, agora
legível); o flutuante aparece à parte, só quando há crédito. Lotus Petal e Signet continuam sem
script automático — o humano vira, põe o pip, conjura. O log é o antídoto, como no resto do
papelão. Produce com dívida genérica fica de fora (encadear pagamento dentro do produce).

## ADR-050 — I4: a partida sobrevive a um deploy (reconexão, não log de ações)

Contexto: `docs/ROADMAP.md` § V1.2.1 deixava a I4 em aberto — "partida sobrevive a deploy mid-game
(hoje deploy derruba WS)". A ADR-043 item 4 tinha deixado essa sobrevivência para "iteração futura /
log de ações", e a ADR-026 já reservava log de ações persistido + replay para um problema diferente
(o PRÓPRIO processo host caindo/reiniciando, não um cliente caindo — "espera a própria ADR se/quando
entrar"). Investigar a I4 achou que metade do trabalho já estava pronta e ninguém tinha percebido: o
construtor do `Room` reidrata `GameState` de `ctx.storage` dentro de `blockConcurrencyWhile`
(`room.ts`), `persist()` grava `host.snapshot()` depois de toda ação, e `reattachSinks()`/
`ensureLive()` reconstroem o `Sink` de cada assento a partir de `ctx.getWebSockets()` depois de um
despejo. Um deploy do Worker derruba o isolate e os WebSockets hibernados junto — mas não apaga o
storage do DO. O que faltava não era persistência; era o CLIENTE voltar sozinho. Não é o problema que
a ADR-026 reservou (log de ações + replay contra `createGame(seed)`, para quando o processo host em
si morre/reinicia) — é reconexão sobre um estado que a ADR-043 já persiste.

Decisão:

1. **Reconexão automática no cliente** (`apps/desktop/src/game/networkRelay.ts`): um close não
   solicitado agenda um novo `connect()` com backoff exponencial + jitter
   (`apps/desktop/src/game/reconnect.ts`, 500 ms·2^n até 15 s, ±20%, teto de 8 tentativas) em vez de
   só avisar `disconnected` uma vez. `Host.connect()` já empurra um `view` completo assim que o
   socket volta — a "reconexão" É simplesmente conectar de novo. `FromWorker.disconnected`
   (`packages/host/src/protocol.ts`) ganha campos opcionais `retrying`/`attempt`/`nextAttemptInMs`;
   continua sintético (só o relay o constrói, nunca `room.ts`/`hostServer.ts`), então nenhum servidor
   muda. **Sem outbox**: uma ação composta enquanto o socket está fora é descartada, não enfileirada
   — `manual.*` não tem chave de idempotência como `decide` tem via `decisionId`
   (`packages/engine/src/engine.ts`), então reenviar depois arriscaria aplicar duas vezes; como
   ninguém mais consegue agir enquanto o DO está fora, o estado congelado ainda é válido quando a
   conexão volta. `Table.tsx` mostra um overlay "reconectando…" que bloqueia clique enquanto
   `retrying` é `true`, em vez do banner de "Reconectar" manual — que continua existindo para quando
   as tentativas se esgotam ou o close é terminal.
2. **Deslocamento de assento em vez de recusa** (`room.ts`, `hostServer.ts`): a reconexão automática
   do item 1 corre com a própria notificação de close ainda não entregue, então um 409 "seat already
   taken" trancaria o jogador do lado de fora da própria cadeira. O socket novo sempre é aceito; o(s)
   socket(s) velho(s) daquele assento fecham com `4409`/`'replaced'` — código que o cliente trata como
   TERMINAL (`isTerminalClose`, `reconnect.ts`), senão duas abas do mesmo assento se despejariam uma à
   outra para sempre. Corrigido de caminho: `webSocketClose`/`webSocketError` (e o ramo de lobby)
   checavam `ctx.getWebSockets()` sem excluir o próprio socket em fechamento — que a API ainda lista
   nesse momento — então um `hasGameWs(seat)` daquele ponto sempre se via a si mesmo; virou
   `otherHoldsSeat(all, seat, self)` (`apps/edge/src/sockets.ts`, novo, extraído para ser testável sem
   um Durable Object de verdade).
3. **Heartbeat sem acordar o isolate**: `ctx.setWebSocketAutoResponse(new
   WebSocketRequestResponsePair('ping', 'pong'))` no construtor do `Room` responde ping/pong pela
   plataforma, sem custo de invocação — mantém o US$0 da ADR-043 item 2. Deliberadamente não toca
   `lastActiveAt`, então sala conectada-mas-ociosa ainda expira pelo TTL de ~6 h. `hostServer.ts`
   (LAN) ganha o tratamento equivalente na mão, já que não tem auto-resposta de plataforma.
4. **Tamanho do `HostSnapshot` medido, não redesenhado**: `wrangler.toml` põe `Room` no backend SQLite
   do Durable Object (`new_sqlite_classes`), cujo limite por chave/valor é **2 MiB** — não os 128 KiB
   do backend KV legado que se poderia supor por padrão
   (developers.cloudflare.com/durable-objects/platform/limits/). `apps/desktop/test/
   snapshotSize.test.ts` dirige uma mesa Commander de 4 com decks reais por ~30 turnos e mede
   `JSON.stringify(host.snapshot())`: **~534 KiB**, uns 25% do limite real. `GameState.defs` (toda
   definição de carta dos quatro decks) domina o tamanho e é praticamente constante; o que cresce com
   o jogo (`objects`/`cards`, fichas, cópias) ainda tem folga de sobra numa partida de EDH normal.

Fora: log de ações persistido + replay (continua reservado para a ADR própria que a ADR-026 previu —
resolve o processo host caindo, não um cliente); anel de rewind dentro do `HostSnapshot` (a ADR-045
já decidiu isso e continua valendo — rewind não sobrevive a deploy/hibernação, é rede de segurança de
sessão, não log de partida); separar `GameState.defs` numa chave própria do storage (o número medido
no item 4 mostra que não é urgente; fica pronto para quando deixar de ser); enfileirar ações enquanto
desconectado (outbox — decisão explícita do item 1); Workers Paid (segue "só se as quotas Free
apertarem", ADR-043 item 2).

Consequências: a partida sobrevive a um deploy do Worker sem intervenção manual — dentro do que
`persist()` já tinha gravado antes da queda; o que foi digitado durante a lacuna se perde
silenciosamente por decisão (item 1), não por bug. `apps/edge` ganhou seu primeiro arquivo de teste
sobre lógica do `Room` (`sockets.test.ts`) sem precisar de miniflare — o mesmo truque de extrair
função pura que já sustentava `lobby.test.ts`.

> Nota (ADR-056): playtest humano de I1–I4 feito e validado (2+ browsers, `pnpm edge:deploy` no meio
> da partida). A cláusula "LAN (`pnpm host`) reiniciado na mesma porta" acima descrevia `hostServer.ts`,
> removido junto com a LAN — a reconexão pra ele deixou de existir com o transporte que a carregava.

## ADR-051 — Quem começa (d20 ou sorteio) e pré-jogo simultâneo (supersede a ordem da ADR-013)

Contexto: o assento 0 sempre começava — `GameConfig.startingPlayer` já existia mas nada passava
valor — e o mulligan (ADR-013) era sequencial: o assento 0 decidia inteiro antes do assento 1 começar
sequer a puxar carta. Com bot no lugar de gente isso nunca incomodou; com quatro pessoas de verdade na
mesa, três ficam olhando a quarta mulligar à toa, e nada decide quem começa além de "sempre o mesmo".
Pedido: o host escolhe, no início da partida, entre todo mundo rolar um d20 (maior começa, empate rola
de novo só entre os empatados, turnos seguem no sentido horário a partir dali) ou o app sortear —
visual e sem espera, o que força mexer também na ordem do mulligan.

Decisão:

1. **`GameConfig.startingPlayer` vira `Seat | 'd20' | 'random'`.** Um número (ou omitido, o padrão de
   sempre) não muda em nada: `createGame` chama `startPregame` (`pregame.ts`, novo) em vez de
   `beginMulligans` direto, mas para esse caso `startPregame` só repassa pro mulligan sem rolar dado
   nem emitir evento novo — todo teste e toda mesa que nunca configurar a regra continua bit a bit
   igual a antes. `'random'`: um `nextInt(state.rng, n)` decide na hora, emite `startingPlayerChosen`
   e segue pro mulligan. `'d20'`: abre `kind: 'startingRoll'` (`{round, sides: 20}`) pra todo assento
   vivo ao mesmo tempo; cada rolagem fecha o próprio pedido e emite `startingRollMade`; quando todos os
   contendores da rodada rolaram, o maior vence, ou empate emite `startingRollTied` e reabre só pros
   empatados (`round++`, `GameState.firstPlayer.contenders` vira só eles). `GameState.firstPlayer:
   { rule, round, contenders, rolls, chosen } | null` é público pras duas regras — a sala online cria
   a partida antes de qualquer cliente conectar, então os eventos do `createGame` nunca chegam a
   ninguém; o painel "quem começa?" (`FirstPlayerPanel.tsx`) lê o resultado de dentro do `PlayerView`,
   não de um evento que passou.
2. **Pré-jogo simultâneo, não só o mulligan** (ADR-013 supersedida na ordem, não no mecanismo):
   `GameState.open: DecisionRequest[]` guarda um pedido por assento ainda decidindo (rolagem, ou
   mulligan/bottom), ordenado a partir do primeiro jogador; `GameState.pending` — o único pedido que o
   contrato 1 promete — vira um ESPELHO de `open[0]`, escrito só por `setOpen` (`ctx.ts`). Isso é o que
   deixa `drive`, os bots, `helpers.start()` e todo `keepAllHands` de teste funcionando sem tocar uma
   linha: continuam vendo exatamente um `pending` por vez, só que nem sempre do mesmo assento.
   `dispatch` valida um `decide` do pré-jogo contra `open` diretamente — nunca contra o espelho —
   então responder fora da ordem de `open[0]` nunca é "decisão velha", e o id de outro assento é
   sempre "não é sua decisão". `beginMulligans` (`mulligan.ts`) deixou de sortear quem decide: distribui
   a mão pra todo assento vivo de uma vez (mesma ordem por assento de sempre — nenhuma mão muda de seed
   pra seed) e abre `mulligan` pra todos; `decideMulligan`/`chooseBottom` mexem só no pedido do PRÓPRIO
   assento, nunca renumeram o de outro. `manual.*` é recusado inteiro enquanto `turn.number === 0`
   (sem isso, uma sessão de biblioteca manual estacionaria o espelho, e um assento poderia mexer na mão
   de outro em pleno bottom). Concessão no meio do pré-jogo (`reconcileRoll`/`reconcileMulligan`) só
   tira o assento perdido de `open` e reavalia se a fase fecha sem ele; `gameEnded` limpa `open` junto
   com `pending`. `migrateState`/`completePregameMigration` (`state.ts`/`mulligan.ts`, expostos por
   `packages/host`'s `Host.restore`) tratam um snapshot salvo antes desta ADR: `open`/`firstPlayer`
   ausentes viram vazio/null, e um `mulligan: {seat, phase}` antigo vira `{kept}` mais os assentos que
   o modelo velho nunca tinha chegado a distribuir mão — resolvidos ali mesmo antes de qualquer
   `project`/`drive` olhar pro estado.
3. **`Host` ganha uma fila de promessas** (`packages/host/src/host.ts`): o pré-jogo é o primeiro lugar
   onde mais de um assento tem decisão legítima ao mesmo tempo, então dois `submit`s podem chegar sem
   um esperar o outro (`hostServer.ts` entrega vários quadros do mesmo tick) — sem serialização, o
   segundo leria `this.state` antes do primeiro terminar de escrever. Todo método público que mexe em
   `this.state` (`create`/`start`/`submit`/`resume`/`rewind`/`awayAct`) passa a rodar atrás de
   `enqueue()`; uma chamada interna de um método pro outro usa a versão `*Inner` pra não esperar a
   própria vez na fila. `packages/host/src/drive.ts` resolve o pedido de um BOT assim que ele existir,
   mesmo que o espelho aponte pra um humano ainda decidindo — sem isso um bot atrás de um humano lento
   na ordem de turno nunca rolaria sozinho.
4. **Nada do pré-jogo vira âncora de rewind**: `Host.run` só empilha no anel quando o estado ANTES do
   evento já tem `turn.number > 0` — voltar a fita pra dentro da rolagem ou do mulligan desfaria a
   decisão de outro assento (não é mais "sua própria decisão", a garantia que ADR-045 dá), e
   reproduzir clicando em outra ordem gastaria o RNG diferente (pescar um resultado de dado ou de mão
   redistribuindo). `seq` continua avançando por evento normalmente, só o que entra no anel é que fica
   de fora.
5. **Mesa**: `FirstPlayerPanel.tsx` — visível desde a primeira rolagem/sorteio até a revelação, some
   sozinho assim que a primeira mão é distribuída (`view.zones.every(z => z.hand.length === 0)`,
   nenhum outro sinal precisa existir) — reaproveita o popup `.dice-toast` já existente pra cada rolagem
   individual (`startingRollMade`) em vez de inventar um segundo. `AnimationQueue` ganhou duas coisas
   novas por causa da simultaneidade: `cardMoved` na pré-partida anima em 60 ms em vez de 180–320 (28
   compras de 4 assentos não podem levar 5 s antes de alguém poder agir), e um lote de passos que
   resolve de volta no MESMO id de pedido que já estava na tela continua mostrando esse pedido durante
   a animação em vez de apagá-lo — sem isso, seu próprio prompt de mulligan piscaria toda vez que outro
   assento mulliganasse ao mesmo tempo, o oposto do que a ADR pede. Seletor
   (`FirstPlayerPicker.tsx`, dado ou sorteio, lembrado em `localStorage`) no topo do `DeckPicker`
   solo e do lado do seletor de Bots na `WaitingRoom` online — mesmo dono da decisão que já vale pra
   Bots: quem aperta Começar. Assentos passam a desenhar em ordem de turno a partir de você
   (`clockwiseOpponents`, `apps/desktop/src/game/seatOrder.ts`), não em ordem crescente de número —
   sem efeito em solo (você é sempre o assento 0), corrige online/LAN quando você não é.

Fora: sincronizar a escolha de regra entre clientes antes de o host apertar Começar (mesma decisão que
Bots já tomou: não é votação, é de quem sobe a mesa); UI dedicada para o ausente rolar/mulligar durante
o pré-jogo (`awayAct` continua só passando prioridade — um humano que caiu no meio do pré-jogo trava a
fase até reconectar ou virar bot, igual antes desta ADR); desabilitar visualmente `ManualPanel`/
`CardMenu` durante o pré-jogo (o motor já recusa `manual.*` com erro claro; a mesa ainda não esconde os
botões — cosmético, não risco de estado inconsistente).

Consequências: `CLAUDE.md` contrato 1 ganha a ressalva do espelho; contrato 5 (`project`) ganha
`waiting`/`firstPlayer` como campos públicos novos do `PlayerView`. `apps/edge`'s `POST /rooms/:id/
start` aceita `firstPlayer?: 'd20' | 'random'` no corpo (guardado em `RoomMeta.firstPlayer`, repassado
em restart); `pnpm host` ganha um 5º argumento posicional opcional. Nenhum teste existente mudou de
comportamento fora da forma de `GameState.mulligan` e da mensagem "a mesma decisão de outro assento" —
o espelho reproduz a sequência de sempre pra qualquer teste que só resolva sempre `state.pending`, seat
a seat, em ordem.

## ADR-052 — Guardrails de loop: caps duros e `kind: 'loopBreak'`

Contexto: interações scriptadas (e o `LinearBot` que aceita todo `optional`) podem encher a pilha,
criar fichas sem fim ou girar prioridade para sempre. O driver já tinha uma válvula
(`drive` 2000 / `runGame` 5000 decisões) que **lançava erro** e deixava a mesa num banner — péssimo
para quatro humanos, e inútil contra um único `apply` que empilha 300 gatilhos de uma vez. Continuar
passado o teto (subir o cap em fatias) fura a premissa de segurança. Simular "as próximas N cópias"
exige detectar repetição de estado (CR 729), que continua fora. Na mesa de papel o atalho real é
declarar o resultado: empate, ou vitória de alguém. (Numeração: ADR-042 já é mágicas modais.)

Decisão:

1. **Caps nunca ultrapassáveis**, em [`packages/engine/src/runaway.ts`](packages/engine/src/runaway.ts):
   pilha 256, itens em `triggerBatches` 256, objetos 800, eventos por `apply` 400, passadas de SBA 64,
   passos de resolução 200. O `apply` que *iria* passar **para de enfileirar** (não lança — erro
   reverteria o prefixo legal) e estaciona `pending: 'loopBreak'`. `openLoopBreak` é idempotente.
2. **`DecisionRequest.kind: 'loopBreak'`** (ADR-003): `reason` + `alive: Seat[]`. `Choice.loopBreak`
   é empate ou vitória de um assento vivo; `cancel` é recusado. Encerra pelo `over` que já existia
   (`winner: Seat | null`, evento `gameEnded`) — não concede os outros em sequência, para não varrer
   o campo no meio do acordo.
3. **Quem decide:** o `pending.seat` atual se `manualAllowed`; senão o primeiro humano vivo; senão o
   assento que estava pendente (sim só-bot). Outros clientes veem `PendingSummary`. Bots **nunca**
   escolhem um vencedor — `LinearBot`/`RandomController` respondem só empate.
4. **Atalho voluntário** `{ type: 'declareLoop'; seat }` (espelha `concede`): só `manualAllowed`, só
   com `runawayLoad = stack + itens em lotes >= 16` ou já num cap. Recusado no resto, para um Bolt
   na pilha não virar "encerrar a mesa". Não executa N cópias do efeito.
5. **`tripRunaway(state, reason)`** é o caminho interno de `drive`/`runGame` no teto de decisões
   (passe-passe infinito não cresce a pilha). Deixa de ser banner de erro: abre o mesmo `loopBreak`.
   Cliente que mandar `declareLoop` cedo demais continua recusado.

Fora (de propósito): detecção CR 729, "resolver as próximas N cópias", botão Continuar, undo.

## ADR-053 — Arte para fichas: fetch dirigido de printings do Scryfall, curado à mão

Contexto: `createToken` nunca tinha arte — `TokenSpec` não carrega imagem e `tokenOracleId` gera um id
sintético (`token:treasure`, `token:human-1-1`) que nenhum bundle preenchia em `art`, então toda ficha
caía no fallback de texto do `CardBox` (a ficha cópia, ADR-029, já era exceção: pega emprestada a arte
da carta copiada). O Scryfall tem imagem de ficha, mas `oracle_cards` — o bulk que `pnpm cards:import`
usa — nunca as contém (a contagem foi de 33.454 antes e depois de liberar `layout: 'token'` no filtro:
zero mudança). Trocar para `default_cards` para pegar as fichas junto multiplicaria o bulk de ~24 MB/
32k cartas para todas as impressões de toda carta — inviável para o loop de `pnpm cards:import` em
~30s. Scryfall também reimprime cada ficha várias vezes, com arte diferente a cada set, sem texto de
oracle para travar automaticamente qual delas usar.

Decisão:

1. **Fetch dirigido, separado do bulk** — `pnpm cards:tokens` (`scripts/import-token-art.ts`) chama
   `POST /cards/collection` do Scryfall (até 75 ids por chamada) só pelos `print_id`s escolhidos à mão,
   e grava nas mesmas tabelas `cards`/`faces`/`printings` que o bulk usa — `art` não sabe nem precisa
   saber de onde a linha veio. `toTokenRow` (`packages/cards/src/import.ts`) é o mesmo `toRows` sem o
   filtro `isWantedPrinting` (que continua recusando `layout: 'token'` no bulk geral, defensivamente,
   já que nunca é chamado com um) e força `cards.layout = 'token'` na linha — `toLayout` não tem esse
   caso (uma ficha em jogo é sempre `layout: 'normal'`, `tokenToDefinition`) e dobraria em `'other'`, o
   que apagaria a distinção de que `checkTokenArt` precisa.
2. **Mapa curado, travado mas não byte-a-byte** — `TOKEN_ART` (`packages/cards/src/tokenArt.ts`) é
   `Record<tokenOracleId(spec), { printId, name }>`, um por `TokenSpec` distinto que os sete decks (e a
   paleta manual de `packages/engine/src/tokens.ts`) criam hoje, escolhido olhando as fichas já
   importadas. `pnpm cards:script` ganha um passo (`checkTokenArt`) que confere cada entrada contra o
   banco — print existe, `layout === 'token'`, nome bate — e recusa com o mesmo formato "RECUSADOS" dos
   scripts de carta se algum `print_id` sumir ou for reaproveitado.
3. **Coletor genérico, não um registro por deck** — `collectTokenSpecs` (`packages/engine/src/cards.ts`,
   ao lado de `tokenOracleId`) varre `faces[].script.abilities`/`.assists[].steps` de qualquer
   `CardDefinition` — mesmo estilo genérico de `mapTargetRefs` (ADR-042) — coletando todo `token: TokenSpec`
   que aparece, dedupidos por `tokenOracleId`, **exceto** os com `copyOf` (ADR-029, já resolvidos). É
   assim que `scripts/build-deck.ts` sabe, sem lista própria, toda ficha que os scripts/atalhos de um
   deck podem criar — e popula `art`/`artBack` do bundle com o mesmo id que a ficha carrega em jogo.
   Ficha sem entrada em `TOKEN_ART` não falha o build; aparece num aviso ("fichas sem arte curada") e
   cai no mesmo fallback de texto de sempre.
4. **Limitação aceita:** `tokenOracleId` só dobra a cor na "shape" do id de uma ficha cópia — uma ficha
   comum usa só nome+P/T (`token:${slug}${pt}`). Duas fichas de mesmo nome/P/T e cores diferentes (as
   variantes verde/preta/preta-verde de "Insect" entre os decks) colidem no mesmo id e mostram a mesma
   arte. Aceitável para uma ficha de inseto qualquer; corrigir exigiria a "shape" completa também no id
   comum — fora desta ADR.

Fora: escolha automática de impressão (nenhuma heurística troca a curadoria à mão), download/cache
local da imagem (mesmo caminho preguiçoso da arte de carta real, ADR-011), arte para fichas emblema.

## ADR-054 — Import de decklist por texto, resolvida contra D1 (V1.4 I1, online only)

Contexto: `docs/ROADMAP.md`'s V1.4 pedia "import de decklist por texto, resolvida contra o banco do
host (o cliente não precisa ter o SQLite; quem valida nomes é quem tem a fonte da verdade)". Decidido
com o Daniel, antes de desenhar: **LAN sai do produto** (`pnpm host`/`scripts/host.ts`/`hostServer.ts`
deixam de existir — decisão dele, fora do escopo desta ADR, que só não constrói nada novo em cima
desse caminho) e **solo não se aplica** — solo roda 100% no browser, sem processo host algum, e é
exatamente por isso que a ADR-011 existe (SQLite nunca chega no browser). Sobra o Durable Object
`Room` (`apps/edge`, ADR-043) como único "host" candidato. Mas Workers não rodam `node:sqlite` (o que
`packages/cards/src/db.ts` usa) nem enxergam `data/cards.sqlite` (~60 MB, inviável no bundle do
Worker, que tem limite de poucos MB).

Decisão: usar **D1** (SQLite gerenciado pela Cloudflare) como o banco do host, com um schema PRÓPRIO
e mínimo (`apps/edge/schema.sql`: `cards` por oracle id com `definition_json` já com script anexado
— o mesmo formato que `getDefinition()` produz — mais `card_names` para lookup por nome, incluindo
nome de face 0 pra cartas DFC/split, mesmo critério de `getCardByName`) — não uma réplica de
`packages/cards/schema.sql` (esse continua reservado pro deck builder com FTS5 de verdade, que
ADR-011 já reserva pro app Tauri com `tauri-plugin-sql`, não pro Worker). Alternativas descartadas:
um índice estático embutido no bundle do Worker (tamanho incerto, reconstrução manual a cada `pnpm
cards:import`, sem infra nova mas mais frágil) e manter só os 7 bundles fixos (não atende "colar uma
decklist nova").

Peças novas:

1. `parseDecklist`/`ParsedLine` (antes local a `scripts/build-deck.ts`) virou
   `packages/cards/src/decklist.ts`, puro (sem `node:fs`/`node:sqlite`) — o mesmo parser
   `// commander` / `N Nome` roda tanto no script Node quanto no Worker, exportado por
   `@mtg-runner/cards` (que `apps/edge` passou a depender, workspace).
2. `pnpm cards:sync-d1 [--remote]` (`scripts/sync-cards-d1.ts`) lê `data/cards.sqlite` — mesma fonte
   de verdade de `pnpm cards:deck` — e aplica o schema + os dados no D1 via `wrangler d1 execute`.
   Roda sempre que o banco local mudar; não é automático em CI (é infra de custo/posse, não build).
3. `apps/edge/src/decklist.ts`'s `resolveDecklist(db, text)` resolve nomes distintos num único
   `db.batch(...)` (um round-trip, não N), monta um `DeckBundle` (mesma forma que os 7 bundles
   commitados) ou devolve os nomes que não bateram — mesma lista pra pessoa corrigir e reenviar.
4. `apps/edge/src/room.ts`'s `/claim` ganha `decklistText` opcional no corpo, mutuamente exclusivo
   com `deckIndex` — resolve na hora, grava em `RoomMeta.customDecks[seat]` (irmã de `deckPicks`,
   nunca as duas ao mesmo tempo pro mesmo assento) e devolve 422 com a lista de faltantes em caso de
   erro, **sem** desfazer o assento já reivindicado (mesmo princípio de "ação inválida não muda
   estado" que a engine já segue). `apps/edge/src/bundles.ts`'s `roomConfig`/`labelsFromPicks`
   passam a aceitar os dois mapas (índice de catálogo OU deck resolvido) por assento, com o
   resolvido vencendo quando os dois existem pro mesmo assento.
5. `WaitingRoom.tsx` ganha uma segunda aba ao lado do `<select>` de catálogo — colar texto, resolver,
   corrigir nome que faltou e reenviar — mesmo componente que já escolhia bundle, mesmo endpoint.

De graça: como o item 2 da V1.4 ("quatro decks por mesa, um por assento") já estava entregue pro
online desde a ADR-043/I2 (cada assento escolhe um bundle na sala de espera), um deck colado entra
nesse MESMO mecanismo — não foi preciso desenhar escolha por assento de novo, só um segundo jeito de
preencher o mesmo slot.

Fora de escopo, explícito: LAN (removido do produto, decisão do Daniel, não desta ADR); deck
builder/FTS5/`tauri-plugin-sql` (segue reservado pro app Tauri, ADR-011); escolha de impressão (D1
guarda uma arte por oracle id, a mesma impressão "arbitrária" que `getCardByName` já usa); validação
de legalidade Commander (singleton, identidade de cor, banlist) — só resolve nomes, mesmo papelão de
honra que já rege o resto da mesa entre amigos; fichas sem arte curada num deck colado (ADR-053 é só
pros 7 bundles hoje). Custo: D1 free tier (5 GB armazenamento, 5M linhas lidas/dia, 100k escritas/dia)
folga enorme pro volume de uma mesa de quatro amigos — mesmo espírito "Free até apertar" da ADR-050.
Passo manual, fora do alcance de uma sessão de código: `wrangler d1 create mtg-runner-cards` uma vez,
colar o `database_id` real em `apps/edge/wrangler.toml` (chega como placeholder), depois `pnpm
cards:sync-d1 --remote` — sem isso, `pnpm edge:dev`/`pnpm edge:deploy` falham nesse binding.
(Feito: o `database_id` real está no `wrangler.toml` desde 17/09/2026.)

## ADR-055 — Escolha de impressão pela decklist, e a arte que atravessa a rede (V1.4)

Contexto: o bulk `oracle_cards` traz UMA impressão por oracle id, então a arte da mesa é a impressão
padrão do Scryfall — Lightning Bolt saindo com arte de um set inesperado é o exemplo que já estava
nas pendências conhecidas. Quem monta deck no Moxfield/Archidekt já escolheu a impressão, e o export
nomeia ela em cada linha (`1 Sol Ring (LTR) 123`), mas `parseDecklist` jogava isso fora; pior, a
linha com número de coletor nem casava com o regex, então um export colado na sala da ADR-054 falhava
inteiro como "cartas não encontradas". E havia um buraco maior embaixo: **a arte nunca atravessou a
rede**. O cliente monta seus mapas de arte só dos sete bundles que ele mesmo empacota
(`apps/desktop/src/game/setup.ts`), o protocolo do `packages/host` não carrega arte e o payload de
lobby corta arte de propósito — ou seja, deck colado jogava sem arte nenhuma. Escolher impressão no
online seria invisível sem resolver isso junto: é a mesma encanação.

Decisão, em três partes.

**1. A impressão vem da lista, resolvida ao vivo no Scryfall.** `ParsedLine.print` guarda `{set,
number?}` e o parser passa a tolerar o que os sites exportam (categoria `[Ramp]` do Archidekt,
marcador de foil `*F*`, set sem coletor). `packages/cards/src/printings.ts`'s `fetchPrintingArt` é
puro como `decklist.ts` — roda no Node e no Worker — e bate no `/cards/collection` do Scryfall, o
mesmo endpoint que `pnpm cards:tokens` já usa (ADR-053): ≤75 identificadores por request, teto duro
de 150 impressões por chamada, `User-Agent` próprio. Descartadas: importar o bulk `default_cards`
(~450 MB, só pra encher a tabela `printings` local) e replicar todas as impressões no D1 (~100k
linhas contra as 100k escritas/dia do free tier). Resolver só o que a lista pede é ordens de
grandeza menor: um deck de 100 cartas são 2 requests.

**2. A impressão nunca decide qual é a carta.** O D1 resolve o nome e continua sendo a autoridade;
acerto do Scryfall cujo `oracle_id` não bate com o que o nome resolveu é ignorado (coletor digitado
errado não pode trocar a carta na mesa). Qualquer falha — Scryfall fora do ar, timeout de 2,5s,
404 — cai na arte padrão de hoje e a colagem continua `ok`: a impressão é enfeite, a carta é o deck.
`missing` no `/claim` continua sendo só sobre nome que o D1 não conhece.

**3. A arte viaja por rota própria da sala, não pelo protocolo.** `GET /rooms/:id/art` devolve
`customArtPayload(customDecks)` — só a arte dos decks COLADOS, porque os sete do catálogo são o mesmo
JSON dos dois lados; sala sem colagem devolve vazio. Autorizada pelo token de lobby ou pelo token do
assento, somente leitura (não mexe em presença nem em `lastActiveAt`), e o cliente busca ao entrar na
mesa e ao voltar. Descartadas: o push de lobby (dispara a cada claim/presença, reserializando o mapa
inteiro toda vez) e o protocolo do `packages/host` (compartilhado com o host LAN, que não tem arte, e
entraria no `HostSnapshot` gravado a cada ação — ADR-050). No cliente, `game/artRegistry.ts` passa a
ser o dono dos mapas: `artOf(oracleId, faceIndex, printId?)` prefere a arte por impressão e cai na de
oracle id, e quem registra arte nova avisa a mesa pra repintar. Isso reusa o `printId` que já existia
de ponta a ponta no engine (`DeckEntry` → `CardState` → `PlayerView`) e nunca tinha sido lido pra
arte — é o que permite duas impressões da mesma carta na mesma mesa (as básicas de um export).

Consequências: comandante fica por oracle id (`DeckList.commanders` é `OracleId[]`, sem `printId`) —
como é singleton, sobrescrever a arte por oracle id resolve, mas dois assentos com o MESMO comandante
em impressões diferentes veriam a mesma. O `/claim` passa a incluir uma ida ao Scryfall quando a
lista traz anotação (timeout curto, no máximo 2 requests). `pnpm cards:deck` honra a anotação também,
então colar um export num `decks/*.txt` passa a dar a arte certa offline; as sete listas commitadas
são nomes puros, e nenhum bundle mudou. Fora: picker de impressão na UI (é deck builder, ADR-011),
cache local da imagem e legalidade de Commander.

## ADR-056 — Rede só online: LAN removida (supersede partes 2 e 3 da ADR-026)

Contexto: a V1.2.1 online (ADR-043 + ADR-050, I1–I4) foi playtestada e validada com os amigos —
criar sala, jogar, e um deploy do Worker no meio da partida, com o cliente reconectando sozinho. A
LAN da V1.2 (`pnpm host` + `apps/desktop/src/server/hostServer.ts`, um processo Node à parte porque
um WebView só é cliente, nunca servidor) provou o desenho de `Host` transporte-agnóstico antes de a
rede online existir, mas nunca chegou a ser jogada de verdade em 2+ máquinas — e desde que a online
existe, cobre o mesmo caso de uso ("os quatro em casas ou máquinas diferentes") a US$0 no Free, sem
achar IP nem abrir porta no firewall. Manter os dois significava dois listeners (`hostServer.ts` e
`room.ts`) parseando a mesma mensagem de assento (`options`/`awayAct`/`rewind`/`restart`/`Action`) de
dois jeitos ligeiramente diferentes, e só um deles (`hostServer.ts`) tinha teste de isolamento
multi-cliente sobre transporte de verdade — o outro (`room.ts`) não tinha nenhum.

Decisão:

1. **LAN sai inteira.** `scripts/host.ts`, `apps/desktop/src/server/hostServer.ts` e o script `host`
   da raiz foram apagados; a dependência `ws` saiu de `apps/desktop` (continua como transitiva de
   `wrangler` em `apps/edge`, sem relação). `NetworkJoin.tsx` perdeu a aba/`joinLan` — resta um único
   campo de convite, que aceita tanto `?room=&lobby=` (sala) quanto um `wss://…?seat=&token=` (reconexão
   direta de assento, `parseOnlineInvite`'s `kind: 'seat'`) — não é LAN, é o mesmo formato que a
   reconexão manual da online já usava.
2. **O parsing de mensagem de assento virou `routeSeatMessage`** (`packages/host/src/route.ts`),
   extraído de `room.ts` e do `hostServer.ts` já removido antes de apagar este último — uma função
   pura testada isoladamente (`packages/host/test/route.test.ts`) em vez de duas cópias quase iguais.
   `room.ts` passa hooks (`makeBot`, `onBotInstalled`, `restartConfig`, `reply`) para as partes que são
   específicas do Durable Object (rotação de token ao instalar bot, config de restart reconstruída do
   `RoomMeta`) — `packages/host` continua sem depender de `@mtg-runner/ai`.
3. **O teste de isolamento do passo 5 (ADR-026) passou a rodar sobre um transporte em memória**
   (`apps/desktop/test/support/memoryTransport.ts`, `MemoryServer`/`MemoryWebSocket`) em vez de um
   socket TCP real — ainda round-tripping cada mensagem por `JSON.stringify`/`JSON.parse` nos dois
   sentidos, então o formato de fio continua exercitado de verdade, só não o socket em si.
   `apps/desktop/test/seatIsolation.test.ts` substitui `networkIsolation.test.ts`: mesmas asserções
   (mão alheia sempre oculta, `pending` completo só pro decisor) numa partida real de 4 assentos com
   `LinearBot` do lado do cliente. `networkRelay.test.ts`/`networkRelay.reconnect.test.ts` trocaram
   `hostServer.ts` real pelo mesmo `MemoryServer`; `MemoryServer.swapHost()` simula um deploy/hibernação
   "no mesmo endereço" sem precisar rebindar uma porta TCP de verdade.

Consequências: `docs/ROADMAP.md` § V1.2 fecha por completo (o "falta o playtest com os amigos" saía do
código, não de uma feature perdida). `docs/ARCHITECTURE.md` e `CLAUDE.md` perdem toda menção a
`pnpm host`/`hostServer.ts`/`ws`. `TableSource`'s variante `network` perdeu o campo `address` (era só
o texto bruto digitado, redundante com `url` desde que só sobra o campo de convite). Nada na engine
muda — isto é só transporte. Se um dia a rede em rede local sem depender da Cloudflare voltar a
importar, a extração de `routeSeatMessage` faz o listener novo começar bem mais barato do que
`hostServer.ts` começou.

## ADR-057 — Primeiro mulligan grátis no Commander

Contexto: o mulligan London existente usava `PlayerState.mulligans` diretamente como a quantidade de cartas a pôr no fundo, o que aplicava a mesma penalidade ao Commander e ao freeform. Commander concede um redraw inicial sem essa penalidade.

Decisão: `Ruleset.freeMulligans` define quantos redraws iniciais não contam para o fundo: `1` no Commander e `0` no freeform. A quantidade exigida por `kind: 'bottom'` é `max(0, mulligans - freeMulligans)`; o limite de redraws acompanha essa conta, então um Commander pode fazer `handSize + 1` mulligans e ainda pôr no máximo `handSize` cartas no fundo. O contador e o evento continuam registrando todos os redraws, para o log continuar fiel ao que aconteceu.

Consequências: manter após o primeiro mulligan Commander fecha a decisão sem abrir `kind: 'bottom'`; o segundo mulligan pede uma carta, e assim por diante. Freeform permanece bit a bit igual.
