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
