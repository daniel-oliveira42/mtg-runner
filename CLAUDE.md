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

Antes de dar uma tarefa por concluída: `pnpm typecheck && pnpm test` verdes. Toda regra nova entra com teste em `packages/engine/test/`.

## Layout

```
packages/engine   regras puras em TS (sem DOM, sem I/O). Roda em Web Worker.
packages/ai       controladores: RandomController (fuzzer), LinearBot, HordeController (stub M4)
packages/cards    Scryfall bulk → SQLite (schema.sql); conversor puro em src/scryfall.ts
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
- mulligan, descarte no cleanup, regra das lendas, escolha "para a zona de comando?" (comandante volta automaticamente)

## Convenções

- Código e comentários em inglês; docs, commits e comunicação com o Daniel em português.
- TS estrito, ESM, sem classes no estado (JSON plano). RNG só via `state.rng` (nunca `Math.random`).
- Cartas de teste são inventadas (`fixtures.ts`). Cartas reais vêm do import Scryfall; não copie textos de cartas para os fixtures.
- Nomes de eventos são fatos no passado (`cardMoved`, `spellCast`). Nomes de ações são intenções (`decide`, `manual.moveCard`).
- Quando uma decisão nova for necessária (ex.: ordenar gatilhos), ela vira um `DecisionRequest.kind` novo com opções enumeradas — nunca um callback.
- Scripts do Forge são GPL-3: se algum dia houver transpilação, o resultado distribuído herda a licença. Uso pessoal é livre.

## Estado atual (M0 entregue, M3 passo 1 entregue)

**Engine (M0)** — jogável para decks lineares: turnos, prioridade, pilha, combate com
flying/reach/deathtouch/lifelink/haste/vigilance/defender, SBA, dano de comandante, taxa de comandante,
gatilhos sem alvo (ETB, dies, upkeep, combate, end step), estáticos de P/T, tokens, ações manuais,
reveals, view por assento. Fuzzer aleatório sem escolha ilegal em 5 seeds; bots lineares terminam
partidas deterministicamente.

**Mesa (M3 passo 1)** — `apps/desktop` roda: Vite + React 19 + Motion, shell Tauri 2 (`cargo check`
verde), Worker com a engine, `AnimationQueue` animando um evento por vez, mesa de 2 assentos
(humano RED_AGGRO × LinearBot GREEN_STOMPY, freeform), prompts sobre as opções enumeradas, god view,
painel manual. 57 testes.

**Auto-pass é política do cliente, não regra.** A engine dá prioridade em todo passo; `src/game/autoPass.ts`
responde as janelas vazias e para na sua main com opções, com a pilha cheia, e em toda decisão que não
seja de prioridade. O botão "segurar prioridade" desliga isso. Nada disso vive na engine.

## Próximas tarefas (ordem sugerida — ver docs/ROADMAP.md)

O que a mesa cobra primeiro, jogando:

1. **M1 engine — habilidades ativadas e mulligan.** São as duas ausências que mais incomodam com a mesa
   na mão: sem ativadas não há como usar nada no campo, e sem mulligan uma mão de 7 terrenos é a partida
   inteira. Depois: gatilhos com alvo, descarte no cleanup, ordenação de gatilhos (`kind: 'order'`),
   trample/first strike/menace.
2. **M2 dados** — `import.ts` de verdade (stream-json + node:sqlite), cache de imagens, carregar scripts
   do banco, primeiras ~50 cartas reais scriptadas com teste. Só então a mesa deixa de ser fixtures.
3. **Mesa de 4 assentos** — o layout dos 4 tabuleiros é a maior incógnita de UX. Já existe uma costura
   pronta: `attackersPrompt` usa `defenders[0]` porque com 2 assentos só há um defensor; com 4 vira um
   seletor de quem atacar.

Pendências conhecidas da mesa (nada bloqueia jogar):

- **Sem undo/replay.** Os estados retidos e o log de ações + seed já dão os dois de graça; falta a UI.
- **Sem VFX, som ou arte** (M5). Cartas são caixas; `printId` já viaja na view para quando houver imagem.
- **Sem deck builder** — os decks são os fixtures de `packages/engine/src/fixtures.ts`, fixos em
  `src/game/setup.ts`.
- **`flush()` engole as linhas do log** dos eventos pulados: o log segue a animação de propósito, para
  não contar o que o tabuleiro ainda não mostrou.
- **`ARCHITECTURE.md` diz `state == steps.at(-1).state`; por identidade não é.** A engine emite o
  `pending` seguinte com `ctx.set()`, que avança o estado sem gerar evento. A UI não depende disso (lê
  `pending` do campo separado), e `drive.test.ts` documenta o comportamento real. Vale um ajuste na frase
  quando alguém encostar no contrato 1.
- **Ações manuais não são exercitadas** — os decks de fixture são 100% scriptados. O painel manual existe
  e valida, mas o caminho crítico do papelão só aparece com cartas reais (M2).
