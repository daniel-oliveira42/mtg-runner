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
Contexto: a ARCHITECTURE.md prevê o app consultando `data/cards.sqlite` via `tauri-plugin-sql`. Só que a mesa roda em dois lugares — `pnpm dev` no browser (loop de iteração rápido) e `pnpm tauri dev` — e SQLite não existe no browser. Consulta viva desde já obrigaria a manter dois caminhos de dados antes de existir qualquer tela que precise de busca. Decisão: `pnpm cards:deck` lê o banco e exporta um *bundle* por deck (`DeckBundle`: a `DeckList`, os `CardDefinition` com scripts anexados, e o mapa de artes), mais as imagens em `apps/desktop/public/cards/`. Bundle é JSON e imagem estática: browser e Tauri renderizam exatamente a mesma mesa, com zero plugin. O SQLite continua sendo a fonte da verdade — o bundle é derivado e regenerável — e `tauri-plugin-sql` entra quando existir o deck builder, que é a feature que de fato precisa de busca viva sobre FTS5. Consequências: bundles e imagens são gitignorados (derivados; e arte de carta é copyright da WotC, não entra no repositório), então um clone novo não os tem — `setup.ts` usa `import.meta.glob`, e sem bundle a mesa cai nos fixtures do engine em vez de quebrar o build. Trocar de deck hoje é rodar o exportador, não clicar na UI.

## ADR-012 — Script de carta real só entra travado contra o texto de oracle
Contexto: scriptar carta real de memória erra, e um script errado é pior que script nenhum — o bot passa a jogar a carta acreditando numa mentira, e nada denuncia. Decisão: cada entrada de `CARD_SCRIPTS` carrega o `oracleText` contra o qual foi escrita; `pnpm cards:script` compara com o banco e **recusa** instalar se divergir. Cartas de texto vazio recebem `{ abilities: [] }` em massa, o que é correto por construção (sem texto, sem habilidades) — é o que permite um deck inteiro de cartas reais jogável pelo bot hoje. Consequências: mudança de oracle do Scryfall vira falha ruidosa na próxima importação, não um bug silencioso; carta com habilidade que a álgebra não expressa (ativadas, mana) fica sem script e vira papelão, em vez de ser scriptada "quase certa".
