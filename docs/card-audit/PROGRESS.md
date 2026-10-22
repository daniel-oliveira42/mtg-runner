# Auditoria das cartas dos decks padrão

> Estado atual e leitura rápida: [CHECKPOINT.md](CHECKPOINT.md). Este arquivo preserva o histórico; contagens e próximos passos de entradas antigas descrevem aquele momento.

## Escopo e estado

- Pedido ajustado em 2026-10-08: somente os sete decks padrão, união por Oracle ID, incluindo básicos e todas as faces. São 484 cartas distintas nos bundles. Conferir também `decks/*.txt` ao gerar inventário.
- As 32.599 cartas do SQLite são catálogo de referência, fora do escopo de implementação. Nenhuma conclusão sobre sua correção.
- Árvore de trabalho inicialmente limpa; branch existente `codex/triptych-passar-turno`. Nenhum commit, publicação ou alteração remota.
- Instruções lidas: `CLAUDE.md`, `docs/CONTRACTS.md`, `docs/ARCHITECTURE.md`, `docs/ROADMAP.md`. Não há AGENTS.md no projeto.
- Baseline: `pnpm test`: 114 arquivos, 2.652 testes aprovados. O primeiro comando falhou por EPERM do sandbox; repetição com permissão executou normalmente.

## Método

Fonte confirmada pelo usuário durante a auditoria: cada script nasce uma vez em TypeScript, chave pelo nome inglês da face frontal, Oracle travado, segunda face em `back`. Terrenos ficam em `lands.ts`; editar a entrada já existente de qualquer carta, sem duplicá-la em outro deck. Bundles são somente derivados por `pnpm exec tsx scripts/sync-deck-scripts.ts --write`. Não alterar DeckBundle, contratos, claim ou formato JSON. Decks futuros customizados guardarão lista de Oracle ID e impressão, consumindo definição/script central; nenhum bundle novo por importação.

`inventory.json` e `INVENTORY.md` são derivados dos bundles e decklists; `findings.json` guarda pareceres e evidências. `nao_auditada` nunca equivale a correta. `parcialmente_auditada` registra problemas confirmados sem validar a carta inteira. `verificada` requer revisão do texto completo e testes dos comportamentos pertinentes; não certifica interações arbitrárias com regras que o motor ainda não representa.

Cobertura estrutural (`script_nao_comprovado`, `parcial_declarado`, `manual_declarado`, `motor_tipo_basico`) é separada da classificação após auditoria. Básicos não são papelão por não terem implementação própria. `manualOnly` e `manualText` são evidências de lacunas declaradas, não substituem a leitura do motor.

## Lotes

1. Terrenos: corrigir escolha de devolução dos bouncelands; completar ETBs e ativações já expressáveis; testar escolhas na resolução, alvos, custos e duração.
2. Retorno de cemitério: Emeria Shepherd permite mão, campo (Planície) ou recusa; conferir restrição de permanente não terreno.
3. Mana por efeito: examinar Dark Ritual/Culling the Weak e bloqueio mínimo no interpretador, com testes de pilha, custos e pool.
4. Outros bugs confirmados nos scripts; evitar extensões amplas para camadas, cópias, substituições e restrições de custo sem auditoria suficiente.

## Referências

- Oracle local: texto dos bundles conferido com os scripts e, quando necessário, SQLite/Scryfall. A trava de texto não é prova de comportamento.
- Regras oficiais consultadas em 2026-10-08: https://magic.wizards.com/en/rules e https://media.wizards.com/2026/downloads/MagicCompRules%2020260925.txt (CR 115, 603, 608, 605 conforme lote).
- Gatherer legado por nome retornou erro de acesso; registrar as verificações externas efetivamente obtidas por carta, sem alegar rulings consultados quando indisponíveis.

## Estratégia futura para o catálogo

Expandir por listas realmente usadas e famílias mecânicas, com inventário por Oracle ID/face e hash do Oracle. Reutilizar primitivas testadas sem inferir semântica por palavra-chave isolada. Exigir testes de comportamento e sincronização fonte/bundle para cada lote. Só depois ampliar para o catálogo importado; contagem de scripts instalados não é cobertura comprovada.

### Lote 1 concluído

Oito terrenos corrigidos/completados, 14 regressões novas aprovadas. O teste antigo de Golgari Rot Farm exigia alvo e foi corrigido. Fontes/bundles sincronizados offline; typecheck aprovado e suíte completa: 115 arquivos, 2.666 testes aprovados. Sem mudança no motor.

### Lote 2 validado (com limitação declarada)

Scavenger Grounds e Emeria, the Sky Ruin completados. Escape Tunnel completo com seletor `maxPower`, revalidado ao resolver; 15 testes aprovados incluindo o teste da primitiva. Emeria Shepherd agora permite escolher mão/campo/recusar e exclui terrenos, mas permanece parcialmente auditada: `subjectIs` não preserva o tipo do terreno que sai antes da resolução. Registrar a limitação e não alegar conclusão. Bundles sincronizados do TypeScript, inclusive as três entradas atrasadas indicadas pelo usuário.

### Evidência inicial do lote 3

Rituais/Crime Novelist: quatro regressões reproduziram ausência de mana e custo de sacrifício não automatizado. `addMana` reutiliza pool/evento/pagamento existentes; não transforma mágicas ou gatilho de sacrifício em habilidades de mana. CR 605.1b/605.5 confirmado no PDF oficial (TXT falhou nesta retomada): https://media.wizards.com/2026/downloads/MagicCompRules%2020260925.pdf. Acrescentar casos de anulação, Tesouro, saída da fonte e bot.

### Lotes 3–5 validados localmente (2026-10-09)

Mana: 19 testes aprovados. Remoções: Beast Within corrigida; Generous Gift e Swords to Plowshares verificadas, 49 testes pertinentes aprovados com cemitério e sincronização. Reanimate: ordem corrigida após regressões, com memória de valor de mana testada. Revisão de 25 terrenos/fontes identificou dano indevido ao produzir C manualmente em cinco painlands e quatro talismãs; corrigido o caminho no motor. Último lote: 52 testes aprovados. Checagem de tipos já aprovada antes destes últimos dois ajustes; repetir no fechamento.

### Evidência inicial do lote 6

Exemplar of Light: três regressões reproduziram compra ausente com Giada, compra ligada ao evento errado e gatilho indevido quando a fonte sai. Primitiva de marcadores positivos por jogador, incluindo entrada no mesmo lote de ordenação dos ETBs (CR 122.6), implementada e validada abaixo. Referências: PDF oficial e https://magic.wizards.com/en/news/feature/foundations-release-notes.

### Lote 6 validado e integração (2026-10-09)

Exemplar of Light completada; 3 testes reais e 2 testes de primitiva aprovados (16 com gatilhos existentes). Bundles sincronizados. `pnpm typecheck` e `pnpm test` aprovados: 123 arquivos, 2.726 testes. Inventário alcança 44 verificadas e 1 parcialmente auditada. Próximo lote: escolhas de entrada de terrenos e interação com efeitos que obrigam entrada virada.

### Lote 7 validado localmente

Seis shocklands, seis terrenos que revelam tipos básicos e Farseek auditados. Regressão real confirmou Farseek desvirando Overgrown Tomb indevidamente ao pagar 2 de vida. Corrigida a memória interna da entrada virada; sem mudança de decisão pública. 41 testes pertinentes aprovados. Fonte oficial: https://magic.wizards.com/en/news/feature/ravnica-remastered-release-notes. Próximo lote: marcadores na entrada de fichas de Anjo com Giada.

### Lote 8 validado localmente

Giada não aplicava marcadores a fichas. Duas regressões reproduziram o erro com Entreat the Angels. Motor corrigido para aplicar marcadores antes das SBAs e contar o campo anterior ao grupo de fichas, inclusive cópias. 22 testes pertinentes aprovados. Giada e Entreat permanecem parcialmente auditadas (mana restrito/milagre manuais; retorno simultâneo de cartas ainda não validado). Próximo lote: Authority of the Consuls, que atualmente vira criaturas no gatilho em vez da entrada.

### Lote 9 validado localmente

Authority of the Consuls corrigida: criaturas oponentes entram viradas (cartas e fichas); só o ganho de vida usa a pilha. Primitiva estreita por tipo/controlador, sem sistema geral de substituições. Duas regressões reproduziram a entrada desvirada antiga. 26 testes dos lotes 7–9 aprovados, typecheck aprovado e bundle Giada sincronizado do TypeScript. Inventário: 484 cartas, 58 verificadas, 3 parciais, 423 não auditadas. Suíte completa final aprovada: 128 arquivos, 2.752 testes; 100 testes a mais que o baseline. `pnpm typecheck` aprovado e verificação de sincronização com zero divergências.

## Próximos passos e limites desta revisão

- Emeria Shepherd: resolvida no lote 12 (memória do subtipo do sujeito do gatilho).
- Giada: mana restrito a Anjos continua manual; retorno simultâneo de várias cartas ainda não auditado. Entreat the Angels: milagre continua manual.
- Triagem para novos lotes (hipóteses ainda sem reprodução/validação completa): terrenos Cabaretti Courtyard/Maestros Theater/Riveteers Overlook usam sequência para um gatilho reflexivo; Cultivate/Flare of Cultivation usam duas buscas; conferir seleção, revelação, embaralhamento e janelas corretas antes de editar.
- 423 cartas seguem sem auditoria de comportamento, mesmo quando já têm script. Nenhuma alegação de conclusão dos sete decks ou do SQLite.

Verificação final de dados: os sete bundles preservam Oracle, identidades, listas, arte e demais campos; diferenças restritas a scripts e estatísticas derivadas. Inventário regenerado, sem divergência fonte/bundle nem entradas duplicadas. `git diff --check` sem erros. Nenhum commit ou publicação.

### Lote 10 validado (2026-10-09)

Cabaretti Courtyard, Maestros Theater e Riveteers Overlook corrigidos e centralizados em lands.ts, removidas as entradas antigas de Hearthhull. Nove regressões reproduziram busca indevida sem sacrifício e falta de janela de resposta. Primitiva pequena sacrificeSelf/whenYouDo usa os gatilhos existentes e agrupa os eventos da mesma ação para ordenação APNAP. 16 testes novos aprovados; suíte completa: 130 arquivos, 2.768 testes. Typecheck e diff --check aprovados. Bundle sincronizado pelo gerador. Inventário: 61 verificadas, 3 parciais, 420 não auditadas. Próximo: Cultivate/Flare; decisões públicas não expressam limites por destino, avaliar fallback manual sem alterar o contrato.

### Lote 11 validado com bloqueio explícito

Cultivate e Flare of Cultivation deixaram de executar duas buscas incorretas. A decisão pública atual não expressa limites dependentes por destino; adicionar apenas validação interna invalidaria respostas legais oferecidas aos bots. Mantido o contrato: ambas agora têm resolução manual explícita, incluindo regra de um único básico e um único embaralhamento; custo alternativo de Flare permanece manual. Oito testes de fluxo manual aprovados; não certificam busca automatizada. Suíte completa: 131 arquivos, 2.776 testes; typecheck aprovado. Três bundles sincronizados pelo catálogo. Inventário: 61 verificadas, 5 parciais, 418 não auditadas. Próximo lote: memória do subtipo do objeto associado ao gatilho de Emeria Shepherd.

## Commits

A partir daqui, um commit por lote na branch `feat/auditoria-cartas` (criada de `develop` em 2026-10-09). Lotes 1–11 entraram juntos em `fc86c16`. Retomada por outro agente: `docs/card-audit/RETOMADA.md`.

### Lote 12 validado (2026-10-09)

Emeria Shepherd verificada. Três regressões reproduziram a perda do subtipo quando a Planície sai na escolha de alvos, na pilha e com a resolução pausada. Nova condição `subjectHasSubtype`: subtipo atual enquanto o sujeito está no campo, último subtipo após a saída (CR 608.2h). A memória `departedSubjectSubtypes` guarda só sujeitos ainda referenciados por gatilho (fila, pilha, resolução, decisão de alvos) e é podada após cada ação; não reutiliza a memória de alvos do Reanimate. Testes de primitiva com fixtures: permanece, sai, muda de face antes de sair, retorna como objeto novo, dois gatilhos ordenados, resolução pausada e estado salvo em JSON. Aviso manual removido e bundle Giada sincronizado. Suíte completa: 135 arquivos, 2.799 testes; typecheck e diff --check aprovados. Inventário: 62 verificadas, 4 parciais, 418 não auditadas.

Próximo lote (13), triagem pelas notas de aproximação nos scripts: alvos fora do lugar. Grist, the Hunger Tide −2 escolhe o alvo na ativação em vez de depois do sacrifício (reaproveitar `sacrificeSelf`/`whenYouDo` do lote 10, se servir para sacrifício de outra criatura); Life from the Loam escolhe na resolução em vez de mirar; Squirming Emergence mira qualquer permanente e confere o valor na resolução; Yawgmoth e Cloud, Ex-SOLDIER tratam "até um alvo" como um alvo. Reproduzir cada divergência antes de editar; se "até N alvos" não couber na decisão pública, manter e registrar.

### Lote 13 validado (2026-10-09)

Alvos fora do lugar. Regressões reproduziram três divergências antes da correção:
- Grist, the Hunger Tide: o −2 escolhia o alvo na ativação. Agora o sacrifício é opcional na resolução ("você pode", `upTo`) e só então um gatilho reflexivo escolhe o alvo, com janela de resposta (CR 603.12). Primitiva: `sacrifice.whenYouDo` com alvos, que entra no mesmo lote dos gatilhos causados pelo sacrifício para ordenação APNAP. A fonte pode já ter saído; a resolução de habilidade passou a guardar o `cardId` da fonte. Cinco testes da primitiva com fixtures. Grist segue parcial (+1 com repetição manual; +1, −5 e característica fora do campo não auditados).
- Squirming Emergence: verificada. Seletor `maxManaValueGraveyardCount` restringe o alvo ao escolher e ao resolver.
- Yawgmoth, Thran Physician: "até um alvo" virou duas habilidades, com e sem alvo, no padrão da Crown of Gondor. Segue parcial: proteção contra Humanos e proliferar manuais.

Sem mudança:
- Cloud, Ex-SOLDIER: alvo mais "você pode" tem o mesmo resultado que "até um alvo". Sem Equipamento, o gatilho sai sem efeito nos dois casos. Continua não auditada; o gatilho de ataque não foi testado.
- Life from the Loam: bloqueio de contrato. A decisão pública de alvos exige exatamente um alvo por espaço, então "até três alvos" não cabe. Registrada como parcial.

Suíte completa: 138 arquivos, 2.811 testes; typecheck e diff --check aprovados; simulação de bots sem erro. Dois bundles sincronizados (Grist, Sephiroth). Inventário: 63 verificadas, 7 parciais, 414 não auditadas.

Próximo lote (14), gatilhos de "um ou mais" tratados por objeto: The Gitrog Monster compra uma vez por terreno, e não uma vez por lote, ao moer ou descartar vários; Amzu, Swarm's Hunger lê o primeiro card que saiu em vez do maior do lote; Endrek Sahr confere sete Thrulls só depois das próprias fichas. Reproduzir antes de editar; avaliar se os eventos já agrupam o lote antes de criar primitiva.

### Lote 14 validado (2026-10-09)

Gatilhos de "um ou mais" e de estado. Regressões reproduziram as divergências antes da correção:
- The Gitrog Monster: verificada. Moer três terrenos comprava três cards. Agora compra uma vez por evento. A manutenção (sacrificar terreno ou a Gitrog) também foi testada.
- Amzu, Swarm's Hunger: segue parcial. Antes lia o valor de mana do primeiro card que saía e criava o Inseto sem perguntar; agora usa o maior valor do evento e é "você pode". Limitação: "só uma vez por turno" está no gatilho, então recusar também gasta o uso do turno.
- Endrek Sahr, Master Breeder: verificada. O sacrifício por sete Thrulls acontecia dentro do gatilho de conjurar, sem pilha. Agora é um gatilho de estado (CR 603.8): vai à pilha, vale para Thrulls de qualquer origem e não dispara de novo enquanto espera.

Engine:
- `oneOrMore` em `putIntoGraveyard`/`leavesGraveyard`. `Ctx.moveBatch` marca o evento em curso: cada passo de efeito da resolução, cada passada de SBA ou a ação inteira. A chave é o contador de objetos no início do evento, que só cresce e não colide com gatilhos ainda na fila. Cards seguintes do mesmo evento se juntam ao gatilho já enfileirado (`batchKey`), com `eventAmount` igual ao maior valor de mana.
- Gatilho `state`, verificado no fim das SBAs (`fireStateTriggers`). Fica bloqueado enquanto houver instância na fila, na pilha, escolhendo alvo ou resolvendo.
- Testes com fixtures: `batch-zone-triggers.test.ts` (três) e `state-triggers.test.ts` (dois).

Suíte completa: 141 arquivos, 2.824 testes; typecheck e diff --check aprovados; simulação de bots sem erro. Três bundles sincronizados. Inventário: 65 verificadas, 8 parciais, 411 não auditadas.

Próximo lote (15): as notas de aproximação restantes. Dreadhorde Invasion (com dois Exércitos, cada um recebe o marcador; amass escolhe um), Prosper, Tome-Bound (terreno posto do exílio por efeito conta como jogado), Laelia, the Blade Reforged (só conta exílio do grimório por efeito scriptado) e Boromir, Gondor's Hope (o resto vai ao fundo na ordem em que estava, e não em ordem aleatória). Reproduzir cada uma antes de editar.

### Lote 15 validado (2026-10-09)

Notas de aproximação restantes do lote 14. As quatro divergências foram reproduzidas antes da correção; as quatro cartas ficam parciais porque partes não foram auditadas neste lote:
- Dreadhorde Invasion: com dois Exércitos, os dois recebiam o marcador. O amass agora escolhe um; sem escolha real, não pergunta. "Também é um Zumbi" não é aplicado, porque a única fonte de Exército nos decks é a ficha Zombie Army. O gatilho de vínculo com a vida não foi auditado.
- Prosper, Tome-Bound: terreno posto do exílio por um efeito criava Tesouro. Agora só cria ao jogar o terreno do exílio. Arcano Místico e conjurar do exílio não foram auditados.
- Laelia, the Blade Reforged: o exílio do cemitério não contava e o gatilho não era de "um ou mais". Agora um evento que exila do grimório e/ou do cemitério dá um marcador; aviso manual removido. O gatilho de ataque não foi auditado.
- Boromir, Gondor's Hope: o resto ia ao fundo na mesma ordem. Agora vai em ordem aleatória, sorteada com a semente da partida. Filtro e ataque não foram auditados.

Engine:
- `choose` com `to: 'stay'`: só escolhe, e o efeito seguinte lê `chosen`. Usa a decisão pública já existente (`chooseObjects`, propósito `move`).
- `dig` com `rest: 'bottomRandom'`.
- Gatilho `exiled` com zonas de origem e `oneOrMore`, usando o agrupamento por evento do lote 14.
- Gatilho `landPlayed` com zona de origem, disparado em `playLand`.
- Cinco testes com fixtures em `choose-exile-play.test.ts`.

Suíte completa: 143 arquivos, 2.834 testes; typecheck e diff --check aprovados; simulação de bots sem erro. Três bundles sincronizados. Inventário: 65 verificadas, 12 parciais, 407 não auditadas.

Próximo lote (16), aproximações anotadas que ainda podem ser divergências: Éowyn, Fearless Knight ("com poder maior" conferido só na resolução); Éowyn, Shieldmaiden (Humano que entrou e saiu no turno não conta); Frontier Warmonger (só lê os próprios atacantes); Akiri, Fearless Voyager (atacar só planeswalkers ainda compra); Hurl Through Hell (mana de qualquer cor paga só as cores da carta). Antes de editar, conferir se cada nota descreve uma divergência real das regras.

### Lote 16 validado (2026-10-09)

As cinco notas descreviam divergências reais; rulings do Scryfall confirmaram Akiri (um card por jogador atacado, nada por planeswalker) e Frontier Warmonger (criaturas de oponentes atacando outro oponente contam). Sete regressões com cartas reais falharam nos scripts antigos antes da correção:
- Éowyn, Fearless Knight: segue parcial (proteção manual). Qualquer criatura de oponente era alvo e o poder só era comparado na resolução, contra 0 se Éowyn já tivesse saído. Agora o alvo exige poder maior que o dela, ao escolher e ao resolver, com o último poder conhecido dela (CR 608.2h).
- Éowyn, Shieldmaiden: verificada. Humano que entrou e saiu no turno não contava. Fichas, ímpeto/atropelar, ausência de gatilho sem Humano novo e compra com exatamente seis Humanos testados.
- Frontier Warmonger: segue parcial. Só os próprios atacantes recebiam ameaça. Limitação: um gatilho por criatura atacante, não por oponente atacado.
- Akiri, Fearless Voyager: segue parcial ({W} manual). Comprava atacando só planeswalker e uma vez só atacando dois jogadores.
- Hurl Through Hell: segue parcial. Só se conjurava a criatura com as cores dela. Limitação: terreno animado exilado ainda pode ser jogado como terreno.

Engine:
- Seletores `attackingPlayer`, `attackingOpponent` e `greaterPowerThanSelf`.
- Gatilho `attacks` com `oneOrMore` + `perDefender`: uma vez por jogador atacado, `subjectPlayer` = esse jogador.
- `departedSourcePower`: último poder de fontes que saíram enquanto o gatilho ainda as referencia (fila, pilha, resolução, escolha de alvos); podada com a memória de sujeitos do lote 12.
- `enteredThisTurn` no estado (permanentes que entraram no turno, como entraram, limpo no `turnBegan`) e Amount `{ enteredThisTurn: Selector }`.
- `grantPlay` com `anyColor` grava `PlayPermission.anyColor`; `castCost` ganhou `objectId` opcional no fim (assinatura pública preservada) e, só para o assento com a permissão, cobra símbolos coloridos e híbridos como genéricos; `{C}` continua incolor (CR 609.4b).
- Seis testes com fixtures em `attack-entry-primitives.test.ts` (mesa de três, planeswalker, estado salvo em JSON, poda da memória, reinício por turno, custo por assento).

Suíte completa: 145 arquivos, 2.848 testes; typecheck e diff --check aprovados; simulação de bots sem erro. Três bundles sincronizados. Inventário: 66 verificadas, 16 parciais, 402 não auditadas.

Próximo lote (17), notas restantes que podem esconder divergência: Aragorn, King of Gondor (metade do monarca como gatilho próprio, mesmo sem alvo); Adeline, Resplendent Cathar (fichas atacam sempre o jogador, nunca um planeswalker dele); Generous Gift (indestrutível sobrevive e o controlador ainda ganha o Elefante); Unbreakable Formation (adendo lê a fase na resolução); Mirkwood Bats ("criar" tratado como ficha entrando sob seu controle). Antes de editar, conferir se cada nota descreve divergência real das regras; nota que só explica comportamento correto vira evidência e sai do script.

### Lote 17 validado (2026-10-09)

Notas restantes conferidas contra as regras. Uma divergência corrigida, uma mantida com bloqueio, três notas que só explicavam o comportamento correto (viraram evidência e saíram do script):
- Adeline, Resplendent Cathar: verificada. As fichas atacavam sempre o jogador; agora, para cada ficha de um oponente com planeswalker, o controlador escolhe um deles ou nenhum ao entrar (CR 508.4). Duas regressões falharam na engine antiga; o dano chega ao planeswalker escolhido.
- Aragorn, King of Gondor: parcial, sem mudança. Divergência real (dois gatilhos no lugar de uma habilidade; com o alvo ilegal a metade do monarca ainda acontece, CR 608.2b), mas "até um alvo" esbarra no mesmo bloqueio de contrato do lote 13. Nota reescrita com a limitação exata.
- Generous Gift (já verificada no lote de remoções; evidência acrescentada), Unbreakable Formation e Mirkwood Bats: verificadas, sem mudança de comportamento.

Engine:
- `createToken` com `attacking: 'eachOpponent'`: se o oponente controla planeswalker, encadeia por ficha um `choose` (mín. 0, máx. 1, decisão pública `chooseObjects` já existente, que a UI aceita vazia) e a operação interna `attackChosen`; no fim as fichas voltam a ser `chosen`. Sem planeswalker, não pergunta.
- Dois testes com fixtures em `token-attack-planeswalker.test.ts` (mesa de três, dois planeswalkers, duas fichas por oponente, estado salvo em JSON, `chosen` restaurado).

Suíte completa: 147 arquivos, 2.855 testes; typecheck e diff --check aprovados; simulação de bots sem erro. Nenhum bundle mudou (notas não vão ao bundle; a correção é da engine). Inventário: 69 verificadas, 17 parciais, 398 não auditadas.

Próximo lote (18), as últimas notas de aproximação: Crown of Gondor (redução do equipar como duas habilidades), Oath of Eorl (capítulos II e III como botões), Old Rutstein (três "se" aninhados), Passionate Archaeologist (habilidade no Background enquanto há comandante seu no campo) e Sephiroth, Fabled SOLDIER (Super Nova junto com a transformação). Conferir se cada nota é divergência real; depois disso as notas acabam e a auditoria segue pelas cartas não auditadas, deck a deck.

### Lote 18 validado (2026-10-09)

Últimas notas de aproximação. Uma divergência corrigida, duas mantidas com limitação exata, duas notas sobre comportamento correto:
- Old Rutstein: verificada. Os três "se" eram exclusivos, então um terreno-criatura moído dava só o Tesouro. A regressão (terreno-criatura inventado no teste) falhou no script antigo; agora todas as condições são lidas antes de criar fichas. Manutenção também testada.
- Crown of Gondor: verificada, sem mudança. As duas habilidades de equipar equivalem à redução (custo fixado ao ativar, CR 601.2f). Nota removida.
- Sephiroth, Fabled SOLDIER: verificada, sem mudança. Sacrifício opcional ao entrar e atacar testado; o resto já tinha teste. Nota reescrita: virar à mão não cria o emblema.
- Oath of Eorl: parcial. Única Saga dos decks; segue manual. O texto manual agora inclui o marcador de indestrutível do capítulo III, que faltava.
- Passionate Archaeologist: parcial. Divergências registradas (perda de vida em vez de dano do comandante, um gatilho só, presença do comandante conferida na resolução, "controla" em vez de "possui"); conceder habilidade disparada a outro permanente não existe na engine.

Engine: sem mudança. Testes: `packages/cards/test/audit-last-notes.test.ts` (sete). Suíte completa: 148 arquivos, 2.862 testes; typecheck e diff --check aprovados; simulação de bots sem erro. Dois bundles sincronizados (Aragorn, Grist). Inventário: 72 verificadas, 19 parciais, 393 não auditadas.

As notas de aproximação acabaram. Daqui em diante, cartas não auditadas deck a deck, começando pelo Aragorn (57 pendentes, o menor).

Próximo lote (19), Humanos do Aragorn com gatilhos: Archivist of Gondor, Beregond of the Guard, Boromir, Warden of the Tower, Champions of Minas Tirith, Éomer, King of Rohan, Erkenbrand, Lord of Westfold, Faramir, Prince of Ithilien e Faramir, Steward of Gondor. Para cada uma: texto completo contra o script, rulings, regressão antes de corrigir o que divergir, e teste do comportamento inteiro para marcar verificada.

### Lote 19 validado (2026-10-09)

Humanos do Aragorn com gatilhos (primeiro lote deck a deck). Quatro regressões falharam antes da correção:
- Archivist of Gondor: verificada. "No passo final do monarca" era "se" interveniente: com o monarca mudando em resposta, ninguém comprava. E "seu comandante" lia o que você controla, não o que você possui (CR 903.3).
- Éomer, King of Rohan: verificada. Saindo antes da resolução, o dano era 0; agora é o último poder conhecido.
- Passionate Archaeologist (do lote 18): segue parcial. A presença do comandante passou a ser conferida ao conjurar, não na resolução, e conta o comandante que você possui. Limitações restantes registradas.
- Beregond of the Guard, Erkenbrand, Lord of Westfold e Faramir, Steward of Gondor: verificadas sem mudança.
- Boromir, Warden of the Tower, Champions of Minas Tirith e Faramir, Prince of Ithilien: parciais. Partes testáveis testadas; anulação por mágica sem mana, imposto de ataque e gatilho atrasado seguem manuais e declarados.

Engine:
- `onlyIf` em habilidade disparada: faz parte do evento, conferido só ao disparar; `condition` continua sendo o "se" interveniente (CR 603.4).
- Seletor `ownedBy: 'you'`.
- `powerOf: 'self'` lê `departedSourcePower` quando a fonte saiu com o gatilho pendente.
- Quatro testes com fixtures em `only-if-source-power.test.ts` (estado salvo em JSON, gatilho que não dispara, poda da memória, dono vs controlador).

Suíte completa: 150 arquivos, 2.877 testes; typecheck e diff --check aprovados; simulação de bots sem erro. Dois bundles sincronizados. Inventário: 77 verificadas, 22 parciais, 385 não auditadas.

Próximo lote (20), mais criaturas do Aragorn: Bastion Protector, Coppercoat Vanguard, Combat Celebrant, Frontline Medic, Gilraen, Dúnedain Protector, Lossarnach Captain, Prince Imrahil the Fair e Riders of Rohan.

### Lote 20 validado (2026-10-09)

Mais criaturas do Aragorn. Duas regressões falharam antes da correção:
- Frontline Medic: parcial. Batalhão era "se" interveniente; com um atacante saindo em resposta, o gatilho não fazia nada. Agora usa `onlyIf`. O sacrifício para anular mágica com {X} segue manual.
- Prince Imrahil the Fair: verificada. Era manual com atalho; agora dispara no segundo card comprado em cada turno.
- Bastion Protector e Lossarnach Captain: verificadas sem mudança.
- Coppercoat Vanguard (guarda), Combat Celebrant (exaurir), Gilraen, Dúnedain Protector (retorno atrasado) e Riders of Rohan (arremeter): parciais, com as partes automáticas testadas. O atalho de exaurir põe um "não desvira" sem duração, que a mesa precisa remover depois do próximo desvirar; dar duração mudaria o formato dos modificadores e a UI, então ficou registrado.

Engine:
- Gatilho `cardDrawn` (`whose`, `nth`) e `players[].cardsDrawnThisTurn`, zerado no `turnBegan`; disparado em `drawCards` a cada card.
- Dois testes com fixtures em `card-drawn-trigger.test.ts` (compra de três de uma vez dispara uma vez, reinício por turno, estado salvo em JSON, `opponents`).

Suíte completa: 152 arquivos, 2.887 testes; typecheck e diff --check aprovados; simulação de bots sem erro. Um bundle sincronizado. Inventário: 80 verificadas, 27 parciais, 377 não auditadas.

Achado para fora do deck: Firemane Commando (Giada) usa "se" interveniente para "sempre que você atacar com duas ou mais criaturas", o mesmo erro do Frontline Medic.

Próximo lote (21), varredura transversal: os 32 `condition:` de habilidades disparadas nos sete decks. Para cada um, decidir se o texto é "se" interveniente (CR 603.4, fica `condition`) ou parte do evento (vira `onlyIf`), começando por Firemane Commando. Regressão para cada troca. Depois (lote 22), as criaturas restantes do Aragorn: Archon of Coronation, Palace Jailer, Selfless Squire, Théoden, King of Rohan, Verge Rangers e Weathered Wayfarer.

## Auditoria pausada por decisão do usuário (2026-10-09)

O usuário pediu para pausar a auditoria/scripting e mudar o foco para a criação de um modo manual. Último lote validado: 20. Estado registrado: 484 cartas, 80 verificadas, 27 parcialmente auditadas e 377 não auditadas. Última validação registrada: 152 arquivos / 2.887 testes, typecheck e diff --check aprovados. Esses resultados são da sessão anterior; não foram repetidos para esta anotação.

Preservar scripts, testes, pareceres e inventário. A auditoria está incompleta; a pausa não altera classificações. O lote 21 (condições de gatilhos, começando por Firemane Commando) e o lote 22 permanecem pendentes para uma retomada explicitamente solicitada. Não executar novos lotes durante o trabalho do modo manual.

Estratégia proposta, ainda sem integração/publicação executada nesta sessão: entregar a branch de auditoria como melhoria parcial validada, mantendo docs/card-audit e limitações; depois desenvolver o modo manual em uma branch/PR própria a partir da base integrada. O tipo de modo manual (mesa manual ou híbrido) está sendo definido com o usuário.

## Consolidação da pausa (2026-10-09)

A pedido do usuário, esta sessão consolida somente a auditoria/scripting até o lote 20. O planejamento do modo 100% manual será feito em outra sessão. Não foi iniciado o lote 21 nem alterado qualquer script, comportamento do motor, teste ou classificação de carta nesta consolidação.

Validação executada novamente: pnpm typecheck aprovado; pnpm test aprovado (152 arquivos / 2.887 testes), incluindo bots e 42 simulações dos sete decks; verificação de sincronização com zero bundles divergentes. Inventário regenerado pelo gerador existente: 484 cartas, 80 verificadas, 27 parciais, 377 não auditadas, 107 pareceres. Conferência das faces: zero divergências fonte/bundle e zero entradas duplicadas do catálogo localizadas no inventário. diff --check aprovado no fechamento.

CHECKPOINT.md passou a concentrar estado curto, validação e fila pendente. RETOMADA.md mantém o protocolo para Codex/Claude, sem prompts e contagens duplicados. findings.json, inventory.json, INVENTORY.md e todo o histórico dos lotes permanecem disponíveis. Lotes 21 e 22 continuam pendentes; a auditoria só será retomada mediante pedido explícito.

## Inventário fora do Git (2026-10-22)

`inventory.json` e `INVENTORY.md` saíram do repositório e entraram no `.gitignore`: são derivados e pesavam no clone. `pnpm exec tsx scripts/audit-decks.ts` os regenera em `docs/card-audit/`. A antiga entrada de compatibilidade foi removida; a retomada começa por CHECKPOINT.md e RETOMADA.md. Nenhum parecer, script ou classificação mudou.
