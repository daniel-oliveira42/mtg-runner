# mtg-runner — instruções para o Claude Code

Runner local de Magic: The Gathering focado em Commander (EDH), para substituir o EDHPlay. Três pilares, nesta ordem de prioridade: (1) UI/UX polida estilo Hearthstone, (2) execução local com banco de cartas offline, (3) IA em escopo controlado (bots para decks lineares + Horde Magic).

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

Banco de cartas (nesta ordem; tudo em `data/` é derivado e gitignorado):

```bash
pnpm cards:import                    # bulk do Scryfall → data/cards.sqlite (~30s, 32k cartas)
pnpm cards:script                    # instala os scripts (vanilla em massa + os escritos à mão)
pnpm cards:deck decks/<nome>.txt     # bundle do deck + cache de arte para o app
```

Antes de dar uma tarefa por concluída: `pnpm typecheck && pnpm test` verdes. Toda regra nova entra com teste em `packages/engine/test/`.

## Layout

```
packages/engine   regras puras em TS (sem DOM, sem I/O). Roda em Web Worker.
packages/ai       controladores: RandomController (fuzzer), LinearBot, HordeController (stub M4)
packages/cards    Scryfall bulk → SQLite (db.ts, Node-only); scripts de cartas reais em scripts.ts
apps/desktop      Tauri 2 + Vite + React 19. src/game = Worker + fila; src/ui = a mesa
scripts/sim.ts    simulação bot × bot
docs/             arquitetura, ADRs, roadmap
```

## Os contratos (não mude sem atualizar docs/DECISIONS.md)

1. `apply(state, action) → { steps: {event, state}[], state, pending, error? }`
   - um estado por evento (Immer, structural sharing). A UI renderiza `steps[i].state` enquanto anima `steps[i].event`; nunca o estado final antes da fila drenar.
   - `pending` está SEMPRE presente enquanto o jogo corre: a engine está sempre esperando exatamente um assento escolher entre opções enumeradas. Controladores (humano ou bot) escolhem, não calculam legalidade.
   - ação inválida → `error`, estado intacto (atômico).
2. Quatro identidades: `PrintId` (arte), `OracleId` (regras → script, por face), `CardId` (carta física da partida: `layoutId`, comandante, undo), `ObjectId` (objeto de regras, novo a cada troca de zona, CR 400.7: alvos). Contadores inteiros no estado, nunca UUID.
3. Enforcement híbrido por carta: pilha, fases, prioridade e combate são rigorosos para todo mundo. Carta com `script` resolve sozinha; carta sem script é "papelão": a engine paga o mana e a põe na pilha como item opaco (`scripted: false`), emite `unscriptedResolved`, e o humano executa o efeito com ações `manual.*` (que passam PELA engine e geram eventos). Bots só têm `manualAllowed: false` e só jogam cartas com script.
4. Habilidades são JSON puro (`effects.ts`): sem closures, para bots inspecionarem a árvore (`effectPolarity`). Álgebra própria, pequena, dimensionada pelas cartas dos decks de bot/Horda. Um transpilador Forge → JSON é um adaptador futuro; o schema não se curva ao Forge.
5. `project(state, seat | 'god')` é a única coisa que cruza a fronteira do Worker. Mão alheia = placeholders com `objectId`; biblioteca = contagem; `pending` completo só para o assento decisor; reveals são concessões dinâmicas com validade.

## Lista negativa do M0/M1 (não implemente sem uma ADR)

- sistema de camadas (CR 613); estáticos são somados e casados contra características base
- efeitos de substituição (CR 614), semântica de cópia, modificadores de custo, X no custo, mana híbrido/phyrexiano
- mana só de tipos básicos de terreno (`BASIC_TYPE_COLOR`); habilidades de mana são M1
- um bloqueador por atacante; sem trample/first strike/double strike/menace (M1)
- gatilhos com alvo e habilidades ativadas (M1) — `validateScriptForM0` rejeita
- descarte no cleanup, regra das lendas, escolha "para a zona de comando?" (comandante volta automaticamente)

## Convenções

- Código e comentários em inglês; docs, commits e comunicação com o Daniel em português.
- TS estrito, ESM, sem classes no estado (JSON plano). RNG só via `state.rng` (nunca `Math.random`).
- Cartas de teste são inventadas (`fixtures.ts`). Cartas reais vêm do import Scryfall; não copie textos de cartas para os fixtures.
- Nomes de eventos são fatos no passado (`cardMoved`, `spellCast`). Nomes de ações são intenções (`decide`, `manual.moveCard`).
- Quando uma decisão nova for necessária (ex.: ordenar gatilhos), ela vira um `DecisionRequest.kind` novo com opções enumeradas — nunca um callback.
- Scripts do Forge são GPL-3: se algum dia houver transpilação, o resultado distribuído herda a licença. Uso pessoal é livre.

## Estado atual (M0 + mulligan, M3 passo 1, primeira metade do M2)

**Engine (M0 + mulligan)** — jogável para decks lineares: turnos, prioridade, pilha, combate com
flying/reach/deathtouch/lifelink/haste/vigilance/defender, SBA, dano e taxa de comandante, gatilhos sem
alvo, estáticos de P/T, tokens, ações manuais, reveals, view por assento, **mulligan London completo**
(`kind: 'mulligan'` + `kind: 'bottom'`, sequencial por assento — ADR-013). Toda partida começa pela
decisão de manter ou não a mão; `test/helpers.ts`'s `start()` resolve isso por trás para quem não está
testando o mulligan em si.

**Mesa (M3 passo 1)** — `apps/desktop` roda em Tauri 2 e no browser: Worker com a engine,
`AnimationQueue` animando um evento por vez, prompts sobre as opções enumeradas (incluindo mulligan e
bottom agora), god view, painel manual, auto-pass das janelas de prioridade vazias.

**Dados (M2, metade)** — 32.484 cartas reais em `data/cards.sqlite` com FTS5; 342 scripts instalados;
dois decks de Commander de 100 cartas com **56/56 não-terrenos scriptados**, jogáveis de ponta a ponta
pelo LinearBot, com arte em cache. 85 testes.

**A mesa é Commander de verdade agora**: 40 de vida, zona de comando, comandante conjurável. Os decks
vêm de bundles exportados (ADR-011); sem bundle, cai nos fixtures em vez de quebrar.

**Criatura vanilla é a chave do pool scriptado**: texto de oracle vazio = nenhuma habilidade, então
`{ abilities: [] }` é correto por construção. São 328 no banco. Script escrito à mão só entra travado
contra o texto de oracle (ADR-012).

## Próximas tarefas (ordem sugerida — ver docs/ROADMAP.md)

1. **M1 engine: habilidades ativadas.** É o que mais limita o pool hoje — sem elas, nenhum elfo de
   mana, nenhuma rocha, nenhum "{T}: faça X", e a lista de cartas scriptáveis fica presa em criaturas e
   mágicas de efeito único. `Ability` já tem `kind: 'activated'` no schema (`effects.ts`) e `Cost` já
   existe; falta `validateScriptForM0` parar de rejeitar, a enumeração em `priorityOptions`, e o fluxo
   de custo→alvo→pilha (mirror de `cast.ts`). Fontes de mana simples (1 mana, custo só `{T}`, tipo
   Llanowar Elves/Elvish Mystic) cabem no `autoPay`/`manaLands` existentes sem precisar de pool de mana
   — mana abilities não usam a pilha nas regras reais (CR 605.3a), então isso é dado, não fluxo novo.
   Rochas de mais de um mana (Sol Ring) ficam para depois. Depois: gatilhos com alvo, descarte no
   cleanup, ordenação de gatilhos (`kind: 'order'`), trample/first strike/menace.
2. **Ampliar o pool scriptado** conforme as ativadas entrarem — `packages/cards/src/scripts.ts` é a
   fonte da verdade, `pnpm cards:script` instala, e cada entrada trava contra o texto de oracle.
3. **Deck builder sobre FTS5** — é a feature que de fato precisa de consulta viva, e é quando
   `tauri-plugin-sql` entra (ADR-011). Hoje trocar de deck é rodar `pnpm cards:deck`.
4. **Mesa de 4 assentos** — costura já marcada: `attackersPrompt` usa `defenders[0]` porque com 2
   assentos só há um defensor.

Pendências conhecidas da mesa:

- **Sem undo/replay.** Os estados retidos e o log de ações + seed já dão os dois; falta a UI.
- **Uma impressão por carta.** O bulk `oracle_cards` traz a impressão padrão do Scryfall, então a arte
  às vezes é uma reimpressão inesperada (Lightning Bolt sai com arte de um set Marvel). Escolher
  impressão é trabalho do deck builder.
- **Decks são gerados, não montados.** `decks/*.txt` saiu de uma consulta ao banco por criaturas
  vanilla. São decks legítimos e jogáveis, não decks bons.
- **`flush()` engole as linhas do log** dos eventos pulados: o log segue a animação de propósito.
- **`ARCHITECTURE.md` diz `state == steps.at(-1).state`; por identidade não é** — a engine emite o
  `pending` seguinte com `ctx.set()`, que avança o estado sem gerar evento. A UI não depende disso;
  `drive.test.ts` documenta o comportamento real.
