# Arquivo — decisões históricas

Este arquivo não é instrução de trabalho. Agentes não leem daqui por padrão. Abra só se um comentário no código citar um número de ADR e o motivo histórico importar — e então abra só o arquivo daquele ADR. Contratos vigentes: `docs/CONTRACTS.md`. O que falta: `docs/ROADMAP.md`.

# Decisões (ADRs)

Formato curto: contexto → decisão → consequências. Numeração é histórica; nada aqui se apaga, só se supersede. Cada ADR está inteiro, com o texto original, em `adr/ADR-NNN.md`; este arquivo é só o índice.

| ADR | Título | Em uma linha |
|---|---|---|
| [ADR-001](adr/ADR-001.md) | TypeScript de ponta a ponta, engine em Web Worker | Engine TS pura com Immer num Web Worker e UI React; Godot e Rust/WASM descartados. |
| [ADR-002](adr/ADR-002.md) | Reducer com um estado por evento | A engine devolve um `{event, state}` por evento e um `pending`; a UI segura o prompt até a fila drenar. |
| [ADR-003](adr/ADR-003.md) | `pending` com opções enumeradas | Toda escolha é "assento X escolhe entre estas opções"; decisão nova é `kind` novo, nunca callback. |
| [ADR-004](adr/ADR-004.md) | Enforcement híbrido por carta, sem "mover livremente" | Pilha, fases e prioridade rigorosas para todos; carta sem script é papelão resolvido com `manual.*`. |
| [ADR-005](adr/ADR-005.md) | Álgebra de efeitos própria em JSON, Forge só como adaptador | Efeitos numa álgebra JSON pequena e própria; Forge (GPL-3) só como transpilador futuro. |
| [ADR-006](adr/ADR-006.md) | Quatro identidades com contadores inteiros | `PrintId`, `OracleId`, `CardId` e `ObjectId` (novo a cada zona); contadores em `state.counters`. |
| [ADR-007](adr/ADR-007.md) | View como política com concessões dinâmicas | `project(state, seat)` decide o que cada assento vê; revelação é concessão com prazo. |
| [ADR-008](adr/ADR-008.md) | Mana M0 só de tipos básicos de terreno | No M0, mana só de terreno básico e `autoPay` guloso. |
| [ADR-009](adr/ADR-009.md) | Comandante volta à zona de comando automaticamente | Comandante volta sozinho ao morrer ou ser exilado, até existir a escolha `commanderZone`. |
| [ADR-010](adr/ADR-010.md) | Sem sistema de camadas no M0 | P/T é base + contadores + modificadores + estáticos somados, sem CR 613. |
| [ADR-011](adr/ADR-011.md) | O app lê decks por bundle exportado, não por consulta viva ao SQLite | `pnpm cards:deck` exporta um bundle JSON por deck, com arte por URL do Scryfall. |
| [ADR-012](adr/ADR-012.md) | Script de carta real só entra travado contra o texto de oracle | Cada script carrega o oracle para o qual foi escrito; `pnpm cards:script` recusa se divergir. |
| [ADR-013](adr/ADR-013.md) | Mulligan (London) sequencial por assento, com decisão nova de "bottom" | Mulligan London um assento por vez, com `kind: 'mulligan'` e `kind: 'bottom'`. |
| [ADR-014](adr/ADR-014.md) | Habilidades ativadas pela pilha; fontes de mana simples fora dela (supersede parte da ADR-008) | Ativada genérica vai pela pilha; habilidade de mana simples resolve fora dela. |
| [ADR-015](adr/ADR-015.md) | Pagamento de mana com planejador, pré-seleção e confirmação de criatura (supersede o guloso da ADR-008/ADR-014) | Planejador de pagamento com preferência, exclusão e confirmação antes de virar criatura. |
| [ADR-016](adr/ADR-016.md) | Gatilhos com alvo: fila drenada em `requestPriority`, um de cada vez (supera parte da ADR-014) | Gatilho com alvo entra numa fila drenada em `requestPriority`, um de cada vez. |
| [ADR-017](adr/ADR-017.md) | Combate multi-fase: trample, first/double strike, menace, múltiplos bloqueadores | Menace, first/double strike como sub-fase, trample e vários bloqueadores por atacante. |
| [ADR-018](adr/ADR-018.md) | Ordenação de gatilhos simultâneos por controlador (`kind: 'order'`, supersede parte da ADR-016) | Gatilhos simultâneos do mesmo controlador são ordenados por ele em lotes. |
| [ADR-019](adr/ADR-019.md) | Descarte no cleanup: `kind: 'discard'`, só o assento ativo (CR 514.1) | Descarte no cleanup é decisão `kind: 'discard'`, só do assento ativo. |
| [ADR-020](adr/ADR-020.md) | Declaração visual de bloqueadores; campo sem reposicionamento livre | Bloqueio por arraste e setas sobre as opções enumeradas; o campo não se reposiciona à mão. |
| [ADR-021](adr/ADR-021.md) | O produto é uma mesa de Commander a 4 online; IA vira ferramenta de teste (supersede a ordem dos pilares) | Pilares viram mesa a quatro online, UI e banco de cartas; bot é fuzzer e assento vazio. |
| [ADR-022](adr/ADR-022.md) | Mana de EDH real: quantidade separada de tipo, `{C}` como tipo e fim de "uma fonte, um mana" (supersede o modelo de mana da ADR-008/ADR-014/ADR-015) | `{C}` vira tipo de mana e uma fonte rende quantidade e tipos separados. |
| [ADR-023](adr/ADR-023.md) | Mesa de quatro assentos: lista de assentos com controlador, oponentes em linha e defensor como parte da declaração de atacantes | Quatro assentos com controlador; o defensor é escolhido junto com cada atacante. |
| [ADR-024](adr/ADR-024.md) | Fontes de mana computadas: identidade de cor do comandante e terrenos alheios | Tipos de mana calculados pela identidade do comandante ou pelos terrenos próprios ou alheios. |
| [ADR-025](adr/ADR-025.md) | X no custo de mana: enumerado antes do alvo, dobrado em `generic` antes do pagamento | X é escolhido antes do alvo e somado ao genérico antes de pagar; X cru nunca sai de graça. |
| [ADR-026](adr/ADR-026.md) | Rede: host autoritativo por WebSocket, seat estático, reconexão por projeção (V1.2, passos 1-4) | `Host` transporte-agnóstico com um sink por assento; a parte LAN caiu na ADR-056. |
| [ADR-027](adr/ADR-027.md) | Papelão jogável: counter na pilha, `resolveUnscripted`, gestos na carta | `manual.counter`, pausa `resolveUnscripted`, `doesntUntap` e gestos no menu da carta. |
| [ADR-028](adr/ADR-028.md) | Terrenos de deck real: entra virado, mana com efeito colateral, dívida genérica | Terreno que entra virado com condição, escolha ao entrar e mana com efeito colateral. |
| [ADR-029](adr/ADR-029.md) | Kit manual estilo EDHPlay: biblioteca, marcadores, dado, cópia, face para baixo, emblemas | Buscar e olhar o topo como decisões enumeradas, mais marcadores, dado, cópia, face para baixo e emblemas. |
| [ADR-030](adr/ADR-030.md) | Primitivas de efeito: resolução retomável, zonas, biblioteca, sacrifício, custos, Treasure, gatilhos novos, monarca | Resolução vira fila retomável; primitivas de zona, biblioteca, sacrifício, custo, Treasure e monarca. |
| [ADR-031](adr/ADR-031.md) | Equipamento de regra | Equipar é ativada comum com `attach`; o bônus é estático no hospedeiro; SBA solta o equipamento. |
| [ADR-032](adr/ADR-032.md) | Dupla face: transformar, voltar transformado, contagem de resoluções e emblema com gatilho | `op: 'transform'` vira a face no mesmo objeto; entrar transformado, contar resoluções, emblema com gatilho. |
| [ADR-033](adr/ADR-033.md) | Planeswalker completo | Lealdade como contador, habilidades de lealdade, dano e ataque a planeswalker. |
| [ADR-034](adr/ADR-034.md) | Atalhos da carta: `assists` e `manualOnly` | `assists` encadeia gestos do kit; `manualOnly` marca o que só daria para scriptar mentindo. |
| [ADR-035](adr/ADR-035.md) | O que o deck do Grist pediu à álgebra | Híbrido de duas cores, novas quantidades, seletores, condições, ops e estáticos condicionais. |
| [ADR-036](adr/ADR-036.md) | O que o deck do Cloud pediu à álgebra | Indestrutível, hexproof, shroud e gatilhos que leem dano de combate. |
| [ADR-037](adr/ADR-037.md) | O que o deck do Sephiroth pediu à álgebra | Sacrifício em quantidade escolhida, pump escalado e outras peças de aristocratas. |
| [ADR-038](adr/ADR-038.md) | O que o deck do Prosper pediu à álgebra | `arrange` no topo, `grantPlay` e variações de exilar e jogar do exílio. |
| [ADR-039](adr/ADR-039.md) | O que o deck do Aragorn pediu à álgebra | `counterSpell`, `dig` nos N do topo e peças para as Courts do monarca. |
| [ADR-040](adr/ADR-040.md) | O que o deck da Giada pediu à álgebra | Gatilho de ganho de vida e vida perdida no turno. |
| [ADR-041](adr/ADR-041.md) | Station e o que o deck do Hearthhull pediu à álgebra | Station como custo de virar outras permanentes mais tipo ganho por marcadores. |
| [ADR-042](adr/ADR-042.md) | Mágicas modais: `chooseModes` antes do X, modos compostos em ordem impressa | Modos escolhidos antes do X e executados na ordem impressa. |
| [ADR-043](adr/ADR-043.md) | Rede na internet: Durable Object autoritativo + Access Free (US$0) | Um Durable Object por sala roda o `Host`, com Access na frente e token por assento. |
| [ADR-044](adr/ADR-044.md) | Feedback: GitHub Issues é o registro, o Discord é a notificação | Relato vira issue e thread no fórum, fora do canal de conversa. |
| [ADR-045](adr/ADR-045.md) | Jogo que voa + voltar a fita (yield agressivo e rewind, supersede item 5 da ADR-027) | Auto-pass também com a pilha cheia e rewind dentro do turno. |
| [ADR-046](adr/ADR-046.md) | Feedback fase 2: o caminho de volta (CI anuncia, changelog.json avisa) | O CI anuncia o deploy, fecha o retorno do relato e o app mostra o `changelog.json`. |
| [ADR-047](adr/ADR-047.md) | Feedback fase 3: votação por reação vira prioridade | Reação na thread vira label `votos:N` e ranking fixado. |
| [ADR-048](adr/ADR-048.md) | Feedback fase 4: notas de changelog em linguagem de jogador | Só `feat:` e `fix:` viram nota, escritas para o jogador já no commit. |
| [ADR-049](adr/ADR-049.md) | Pool flutuante de papelão: complementa o planejador, não o substitui | Pool de mana manual por jogador, somado às fontes no pagamento. |
| [ADR-050](adr/ADR-050.md) | I4: a partida sobrevive a um deploy (reconexão, não log de ações) | Reconexão automática com backoff e snapshot do DO; sem outbox nem log de ações. |
| [ADR-051](adr/ADR-051.md) | Quem começa (d20 ou sorteio) e pré-jogo simultâneo (supersede a ordem da ADR-013) | `startingPlayer` aceita d20 ou sorteio, e o pré-jogo corre para todos ao mesmo tempo. |
| [ADR-052](adr/ADR-052.md) | Guardrails de loop: caps duros e `kind: 'loopBreak'` | Tetos duros de pilha, fichas e decisões abrem `loopBreak` em vez de lançar erro. |
| [ADR-053](adr/ADR-053.md) | Arte para fichas: fetch dirigido de printings do Scryfall, curado à mão | Arte de ficha buscada por printing no Scryfall, numa lista curada. |
| [ADR-054](adr/ADR-054.md) | Import de decklist por texto, resolvida contra D1 (V1.4 I1, online only) | Decklist colada na sala resolvida contra o D1; só online. |
| [ADR-055](adr/ADR-055.md) | Escolha de impressão pela decklist, e a arte que atravessa a rede (V1.4) | `(SET) número` escolhe a impressão; a arte dos decks colados atravessa a rede. |
| [ADR-056](adr/ADR-056.md) | Rede só online: LAN removida (supersede partes 2 e 3 da ADR-026) | `pnpm host` e a LAN saem; a rede é só o Durable Object. |
| [ADR-057](adr/ADR-057.md) | Primeiro mulligan grátis no Commander | `Ruleset.freeMulligans`: o primeiro redraw do Commander não põe carta no fundo. |
