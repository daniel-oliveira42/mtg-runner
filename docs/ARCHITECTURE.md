# Arquitetura

## Visão macro

```
┌───────────────────────── Tauri 2 (shell) ─────────────────────────┐
│  UI thread: React 19 + Motion (layoutId por CardId) + PixiJS (VFX)│
│      ▲ ViewStep[] + pending            │ Action                  │
│      │                                 ▼                          │
│  Web Worker: engine (TS puro, Immer) + bots (LinearBot, Horde)    │
│      │ SQL (tauri-plugin-sql)                                     │
│      ▼                                                            │
│  data/cards.sqlite (Scryfall bulk, FTS5) + data/images/*.jpg      │
└───────────────────────────────────────────────────────────────────┘
```

- A UI **nunca** segura um `GameState`. Recebe `ViewStep[]` (`{event, view}`) e um `pending`, e os consome pela `AnimationQueue`.
- A engine roda no Worker para a UI nunca travar, e para que a fronteira "mensagens serializáveis" fique estabelecida desde o dia 1 (se um dia houver MCTS em Rust/WASM, a porta está aberta).
- Bots rodam no Worker também: recebem `project(state, seat)` — a mesma informação que um humano naquele assento teria.

## Contrato 1 — Action → Engine → Steps

```ts
apply(state: GameState, action: Action): {
  steps: { event: GameEvent; state: GameState }[];  // um estado por evento
  state: GameState;                                  // == steps.at(-1).state
  pending: DecisionRequest | null;                   // sempre presente enquanto o jogo corre
  error?: string;                                    // ação inválida: estado intacto
}
```

Três artefatos, três usos — não os misture:

| artefato | uso | fonte de verdade? |
|---|---|---|
| log de ações + seed | replay, save, testes de regressão | sim (reconstrói tudo) |
| estados imutáveis retidos | undo, fork para IA | sim |
| eventos semânticos | feed de UI e bots | **não** — descrevem o que mudou, não o estado |

Por que um estado por evento e não `{events, nextState}`: se a UI renderiza o estado final enquanto a fila ainda toca, o `layoutId` leva as cartas ao destino na hora e a coreografia do wrath acontece num campo já vazio. Com Immer isso custa quase nada (structural sharing).

## Contrato 2 — DecisionRequest com opções enumeradas

A engine nunca pergunta "o que você quer fazer?". Pergunta "qual destes?":

- `priority`: `pass`, `playLand(objectId)`, `cast(objectId, fromZone)` — só o que é legal e pagável agora.
- `targets`: `specs[]` + `legal[i][]` por slot, mais `context.effect` (a árvore JSON) para o bot ler a polaridade.
- `attackers`: candidatos com os defensores possíveis.
- `blockers`: atacantes que chegam e, para cada candidato, quais pode bloquear.

Consequência: `LinearBot` tem ~150 linhas e nunca calcula uma regra. Toda decisão nova do jogo (ordenar gatilhos, mulligan, escolher zona de comando) entra como um `kind` novo com opções enumeradas.

### Projeção visual das decisões na mesa

`Interaction` (`apps/desktop/src/ui/interaction.ts`) é estado efêmero de UI: traduz as opções do
`pending` em cartões selecionáveis, sem virar estado da partida. No combate, atacantes permanecem
visíveis e destacados mesmo quando não são uma escolha; durante `blockers`, `CombatArrows.tsx`
desenha as atribuições provisórias e permite arrastar um bloqueador até um atacante legal. A barra
inferior confirma todas as atribuições de uma vez e só então envia `Choice.blockers` à engine.

O tabuleiro não mantém coordenadas nem uma ordem manual das cartas. Terrenos e não-terrenos continuam
nas linhas derivadas de `PlayerView`; isso preserva a reconciliação por `CardId` e deixa o único
arraste do campo com significado de regra — declarar um bloqueio.

## Contrato 3 — PlayerController

```ts
interface PlayerController { decide(view: PlayerView, request: DecisionRequest): Promise<Choice> | Choice }
```

Humano (UI), `LinearBot`, `RandomController` (fuzzer) e `HordeController` implementam a mesma coisa. `runGame` (headless) e o `engine.worker.ts` (app) usam o mesmo loop.

## Enforcement híbrido por carta

| | carta com `script` | carta sem script ("papelão") |
|---|---|---|
| custo de mana | engine paga (terrenos básicos) | engine paga |
| pilha / prioridade | rigoroso | rigoroso — item opaco `scripted: false` |
| resolução | interpreter executa o JSON | `unscriptedResolved`; humano executa com `manual.*` |
| permanentes | entram no campo por tipo | entram no campo por tipo |
| efeitos contínuos | `static` no script | `manual.addModifier` (P/T, keywords, flags) — visível na view do bot |

Bots (`manualAllowed: false`) só jogam cartas com script. O pool a scriptar é o dos decks de bot + Horda (≈200–300 cartas), não "Magic inteiro".

## Identidade (4 ids)

| id | tipo | estável? | usado por |
|---|---|---|---|
| `PrintId` | string (Scryfall) | por impressão | UI: arte, layout, cache de imagem |
| `OracleId` | string | por carta (regras) | carregar script — **por face** (MDFC/split/adventure são 1:N) |
| `CardId` | int | a partida inteira | `layoutId`, comandante (taxa/dano), undo, fichas e cópias nascem com um |
| `ObjectId` | int | uma zona | alvos (CR 400.7), `blocking`, reveals |

UUIDs quebrariam o determinismo (replay, fork de bot): os contadores vivem em `state.counters`.

## Fronteira de informação

`project(state, viewer)` é uma política, não uma máscara estática:

- campo, cemitérios, pilha, zona de comando, exílio: públicos
- mão: dono + assentos com `Reveal` ativo; demais veem `{hidden: true, objectId}` (a UI anima "uma carta")
- biblioteca: só contagem; cartas reveladas aparecem com índice (`libraryRevealed`)
- `pending`: completo só para o assento decisor (as opções de `cast` revelariam a mão)
- `'god'`: vê tudo; usada para desenvolver bots ("por que ele não atacou?")

## Formato como overlay

`rules/format.ts` — `Ruleset { startingLife, usesCommandZone, commanderDamageLoss, skipFirstDraw }`. Commander é uma camada sobre as regras base; Horde (M4) é outra, com as regras do formato descritas no arquivo para virar spec.

## Dados de cartas

`packages/cards/schema.sql`: `cards` (por oracle id, com o `CardDefinition` serializado), `faces` (FTS5), `printings` (por impressão, URL da imagem), `scripts` (JSON da álgebra, `source: manual | forge-transpiled`, `verified`), `decks`. Bulk do Scryfall é um download; imagens são cacheadas sob demanda em `data/images/<print_id>.jpg`. É isso que elimina o rate limit do EDHPlay.
