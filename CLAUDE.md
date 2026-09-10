# mtg-runner — instruções para o Claude Code

Runner local de Magic: The Gathering focado em Commander (EDH), para substituir o EDHPlay. Três pilares, nesta ordem de prioridade: (1) UI/UX polida estilo Hearthstone, (2) execução local com banco de cartas offline, (3) IA em escopo controlado (bots para decks lineares + Horde Magic).

Leia `docs/ARCHITECTURE.md` e `docs/DECISIONS.md` antes de mexer na engine. `docs/ROADMAP.md` diz o que vem depois.

## Comandos

```bash
pnpm install
pnpm test            # vitest — todos os pacotes (packages/*/test)
pnpm typecheck       # tsc --noEmit em todo o monorepo
pnpm sim [seed] [n]  # bots jogando entre si, headless
```

Antes de dar uma tarefa por concluída: `pnpm typecheck && pnpm test` verdes. Toda regra nova entra com teste em `packages/engine/test/`.

## Layout

```
packages/engine   regras puras em TS (sem DOM, sem I/O). Roda em Web Worker.
packages/ai       controladores: RandomController (fuzzer), LinearBot, HordeController (stub M4)
packages/cards    Scryfall bulk → SQLite (schema.sql); conversor puro em src/scryfall.ts
apps/desktop      Tauri 2 + React (ainda não scaffoldado — ver apps/desktop/README.md)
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

## Estado atual (M0 entregue)

Engine jogável para decks lineares: turnos, prioridade, pilha, combate com flying/reach/deathtouch/lifelink/haste/vigilance/defender, SBA, dano de comandante, taxa de comandante, gatilhos sem alvo (ETB, dies, upkeep, combate, end step), estáticos de P/T, tokens, ações manuais, reveals, view por assento. 35 testes, fuzzer aleatório sem escolha ilegal em 5 seeds, bots lineares terminam partidas deterministicamente.

## Próximas tarefas (ordem sugerida — ver docs/ROADMAP.md M1 e M2)

1. `apps/desktop`: scaffold Tauri 2 + Vite + React (ver `apps/desktop/README.md`), ligar `engine.worker.ts` + `AnimationQueue`, mesa mínima para 2 assentos com god view para depurar.
2. M1 engine: gatilhos com alvo (pending `targets` para gatilhos), habilidades ativadas, mulligan, descarte no cleanup, trample/first strike/menace, ordenação de gatilhos (`DecisionRequest.kind = 'order'`).
3. M2 cards: `import.ts` de verdade (stream-json + node:sqlite), cache de imagens, deck builder lendo `data/cards.sqlite`.
4. Scripts das primeiras ~50 cartas reais dos decks de bot (mono/bicolor, sem tutores), todas com teste.
