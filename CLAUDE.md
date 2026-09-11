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

## Git flow

`develop` é o ambiente de staging — todo trabalho nasce dela. `main` só recebe snapshots de release.

1. Feature branch a partir de `develop` (nunca a partir de `main`).
2. Valida local: `pnpm typecheck && pnpm test` verdes antes de abrir PR.
3. PR da feature branch para `develop`. CI/CD publica `develop` em staging a cada merge.
4. Quando `develop` está estável o suficiente para release, corta-se um snapshot dela para `main`.

Banco de cartas (nesta ordem; tudo em `data/` é derivado e gitignorado):

```bash
pnpm cards:import                    # bulk do Scryfall → data/cards.sqlite (~30s, 32k cartas)
pnpm cards:script                    # instala os scripts (vanilla em massa + os escritos à mão);
                                     # recusa script cujo texto de oracle mudou ou que a engine não aceita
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
- fontes de mana de mais de um mana por ativação (Sol Ring) — `validateScriptForM0` rejeita (ADR-014)
- planeswalkers como alvo de dano — exige modelar lealdade do zero (contador, SBA, tipo)
- regra das lendas, escolha "para a zona de comando?" (comandante volta automaticamente)

## Convenções

- Código e comentários em inglês; docs, commits e comunicação com o Daniel em português.
- TS estrito, ESM, sem classes no estado (JSON plano). RNG só via `state.rng` (nunca `Math.random`).
- Cartas de teste são inventadas (`fixtures.ts`). Cartas reais vêm do import Scryfall; não copie textos de cartas para os fixtures.
- Nomes de eventos são fatos no passado (`cardMoved`, `spellCast`). Nomes de ações são intenções (`decide`, `manual.moveCard`).
- Quando uma decisão nova for necessária (ex.: ordenar gatilhos), ela vira um `DecisionRequest.kind` novo com opções enumeradas — nunca um callback.
- Scripts do Forge são GPL-3: se algum dia houver transpilação, o resultado distribuído herda a licença. Uso pessoal é livre.

## Estado atual (M0 + mulligan + ativadas + gatilhos com alvo/ordenados + combate multi-fase + descarte no cleanup, M3 passo 1, primeira metade do M2)

**Engine (M0 + mulligan + ativadas + gatilhos com alvo/ordenados + combate multi-fase + descarte no
cleanup)** — jogável para decks lineares: turnos, prioridade, pilha, SBA, dano e taxa de comandante, estáticos de P/T,
tokens, ações manuais, reveals, view por assento, **mulligan London completo** (`kind: 'mulligan'` +
`kind: 'bottom'`, sequencial por assento — ADR-013), **habilidades ativadas** (custo tap/sacrifício/
mana, alvo opcional, pela pilha — `activate.ts`) **e fontes de mana simples** (1 mana por `{T}`, tipo
Llanowar Elves — direto no `planPayment`/`manaSources`, sem pool, sem pilha — ADR-014). **Pagamento de
mana com planejador** (ADR-015): terreno e artefato antes de criatura, menor corpo primeiro;
`Choice.cast/activate.pay.prefer` reserva fontes; `pay.confirmCreatures` abre `pending: 'payment'`
antes de tapar um dork não reservado, validado por `paysCost` (cores exatas). A mesa sempre pede
confirmação; bots nunca veem a decisão. Toda partida começa pela decisão de manter ou não a mão;
`test/helpers.ts`'s `start()` resolve isso por trás para quem não está testando o mulligan em si.
**Gatilhos com alvo e ordenados** (ADR-016 + ADR-018): `GameState.triggerBatches` agrupa gatilhos que
dispararam juntos por controlador — lote de 1 empilha/enfileira direto como antes; lote maior abre
`kind: 'order'` primeiro (CR 603.3b), com ou sem alvo dentro do lote —, drenado em `requestPriority`;
gatilho sem alvo legal nunca chega a empilhar (CR 603.3c) e `Choice.cancel` é recusado tanto pro alvo
de um gatilho quanto pra ordenação (ambos obrigatórios, CR 603.2/603.3b/603.3c). **Combate multi-fase** (ADR-017):
flying/reach/deathtouch/lifelink/haste/vigilance/defender, mais **trample** (excedente vaza pro jogador
defensor), **first strike/double strike** (sub-fase `TurnState.combatDamageSubstep` dentro do step
`combatDamage` existente, sem step novo), **menace** (validado em `declareBlockers`: bloqueado exige
≥2 criaturas) e **múltiplos bloqueadores por atacante** (já era possível estruturalmente; o que faltava
era a distribuição de dano entre eles). Planeswalkers como alvo de dano continuam fora — exigem
modelar lealdade do zero. **Descarte no cleanup** (ADR-019): `kind: 'discard'` no cleanup do PRÓPRIO
assento ativo, sempre antes do resto da limpeza (CR 514.1 antes de 514.2) — `TurnState.discardPending`,
`Ruleset.maxHandSize` (separado do `handSize` de mulligan de propósito).

**Mesa (M3 passo 1)** — `apps/desktop` roda em Tauri 2 e no browser: Worker com a engine,
`AnimationQueue` animando um evento por vez, prompts sobre as opções enumeradas (mulligan, bottom,
ativar habilidade), god view, painel manual, auto-pass das janelas de prioridade vazias. O combate
mantém atacantes destacados e declara bloqueadores no próprio campo por setas, com confirmação antes
de enviar `Choice.blockers` (ADR-020).

**Dados (M2, metade)** — 32.484 cartas reais em `data/cards.sqlite` com FTS5; 365 scripts instalados,
30 deles escritos à mão, **23 usando `kind: 'mana'`/`kind: 'activated'`** (Llanowar Elves e cia.,
Prodigal Pyromancer, Mogg Fanatic, Goblin Fireslinger); dois decks de Commander de 100 cartas com
**56/56 não-terrenos scriptados**, jogáveis de ponta a ponta pelo LinearBot, com arte em cache.
256 testes.

**A mesa é Commander de verdade agora**: 40 de vida, zona de comando, comandante conjurável. Os decks
vêm de bundles exportados (ADR-011); sem bundle, cai nos fixtures em vez de quebrar.

**Criatura vanilla é a chave do pool scriptado**: texto de oracle vazio = nenhuma habilidade, então
`{ abilities: [] }` é correto por construção. São 328 no banco, e ainda são o corpo dos dois decks.
Script escrito à mão só entra travado contra o texto de oracle (ADR-012) — e, desde agora, também
contra `validateScriptForM0`, para script ilegal falhar no instalador e não lá na frente, em
`createGame`. O cabeçalho de `scripts.ts` lista o que fica de fora do pool e por quê.

## Próximas tarefas (ordem sugerida — ver docs/ROADMAP.md)

Ordenação de gatilhos (ADR-018), combate multi-fase (trample/first strike/double strike/menace/
múltiplos bloqueadores, ADR-017) e descarte no cleanup (ADR-019) já ENTREGUES.

1. **Deck builder sobre FTS5** — é a feature que de fato precisa de consulta viva, e é quando
   `tauri-plugin-sql` entra (ADR-011). Hoje trocar de deck é rodar `pnpm cards:deck`.
2. **Mesa de 4 assentos** — costura já marcada: `attackersPrompt` usa `defenders[0]` porque com 2
   assentos só há um defensor.
3. **Formas de custo que faltam para ampliar mais o pool** — "sacrifique outra criatura" (Tar
   Pitcher), fonte de mais de um mana (Sol Ring), "add one mana of any color" (Birds of Paradise:
   `produces` significa "cores" para `manaSources` e "quantidade" para `validateScriptForM0`, e as
   duas leituras brigam). Cada uma precisa de ADR — ver o cabeçalho de `scripts.ts` para a lista
   completa do que ficou de fora e por quê.
4. **M1 remanescente** — regra das lendas + escolha de zona de comando (supersede ADR-009), custos X
   e híbridos no `autoPay`, fast-check (propriedades: determinismo, "fuzzer nunca ilegal", vida nunca
   sobe sem evento — dependência nova, não instalada ainda).

Pendências conhecidas da mesa:

- **Sem undo/replay.** Os estados retidos e o log de ações + seed já dão os dois; falta a UI.
- **Sem reorganização manual do campo/mão.** O protótipo de snap grid foi removido: alterava o layout
  responsivo e concorria com o arraste semântico de bloqueadores (ADR-020).
- **Uma impressão por carta.** O bulk `oracle_cards` traz a impressão padrão do Scryfall, então a arte
  às vezes é uma reimpressão inesperada (Lightning Bolt sai com arte de um set Marvel). Escolher
  impressão é trabalho do deck builder.
- **Decks são gerados, não montados.** O corpo de `decks/*.txt` saiu de uma consulta ao banco por
  criaturas vanilla; as cartas com habilidade foram escolhidas à mão. São decks legítimos e
  jogáveis, não decks bons.
- **Renomear um deck deixa o bundle velho para trás.** `setup.ts` pega `BUNDLES[0]` e `BUNDLES[1]`
  em ordem alfabética sobre `apps/desktop/src/decks/*.json`, então um bundle órfão pode virar uma
  mesa de verde contra verde. São derivados gitignorados: apague e rode `pnpm cards:deck` de novo.
- **`flush()` engole as linhas do log** dos eventos pulados: o log segue a animação de propósito.
- **`ARCHITECTURE.md` diz `state == steps.at(-1).state`; por identidade não é** — a engine emite o
  `pending` seguinte com `ctx.set()`, que avança o estado sem gerar evento. A UI não depende disso;
  `drive.test.ts` documenta o comportamento real.
