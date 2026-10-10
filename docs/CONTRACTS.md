# Contratos

O que não pode quebrar. O porquê longo de cada número de ADR está em `docs/archive/DECISIONS.md` — não leia o arquivo inteiro; abra só o ADR citado se o motivo histórico importar. Mudança de contrato atualiza este arquivo.

## Produto

Mesa de Commander no **browser** (Vite em `apps/desktop`, nome legado; publicado no Cloudflare Pages) com autoridade online num Durable Object `Room`. Não há app nativo: Tauri, Electron e `tauri-plugin-sql` estão fora. SQLite (`data/cards.sqlite`, FTS5) é pipeline Node (`pnpm cards:*`), nunca runtime do cliente. O cliente joga bundles JSON; decklist colada no online resolve nome no D1.

IA não é pilar. `RandomController` é o fuzzer; `LinearBot` preenche assento vazio. Horde e perfil de bot por deck são V2.

## `apply`

```ts
apply(state, action) → { steps: { event, state }[], state, pending, error? }
```

- Um estado por evento (Immer). A UI renderiza `steps[i].state` enquanto anima `steps[i].event`. Nunca o estado final antes da fila drenar.
- Enquanto o jogo corre, a engine espera escolhas entre opções enumeradas. Controlador (humano ou bot) escolhe; não calcula legalidade.
- Pré-jogo (quem começa, mulligan): `GameState.open` guarda um pedido por assento ainda decidindo, e `pending` espelha `open[0]`. `dispatch` valida contra `open`, então qualquer assento responde sem esperar a vez dos outros. Fora do pré-jogo, `open` está vazio.
- Ação inválida → `error`, estado intacto.

Decisão nova é um `DecisionRequest.kind` com opções enumeradas, nunca um callback.

## Identidades

Contadores inteiros em `state.counters`. Nunca UUID.

| id | estável | uso |
|---|---|---|
| `PrintId` | impressão | arte |
| `OracleId` | regras, por face | script |
| `CardId` | a partida | `layoutId`, comandante, undo |
| `ObjectId` | uma zona (CR 400.7) | alvos |

RNG só via `state.rng`.

## Papelão e mana

Pilha, fases, prioridade e combate são rigorosos para todo mundo. Carta com `script` resolve sozinha. Carta sem script é papelão: a engine paga o mana, põe um item opaco na pilha (`scripted: false`), emite `unscriptedResolved`, e o humano executa com `manual.*` (ações da engine, geram eventos). Com humano em todo assento, papelão é o caminho normal. Bots têm `manualAllowed: false` e só jogam carta com script.

O planejador (`manaSources` / `planPayment`) é o caminho normal de pagamento. Geração que a engine não enxerga usa o pool flutuante: `manual.addMana` / `manual.produceMana`; o pagamento gasta o pool como cobertura extra; o resto esvazia no fim do step. Com o pool vazio, o planejador não muda. Bots não enxergam o pool.

A taxa de comandante (CR 903.8) é `players[].commanderCasts` por `CardId`, público na projeção: conjurar da zona de comando soma sozinho; `manual.setCommanderCasts` corrige à mão (só os próprios comandantes) — o caminho papelão para o campo não conta como conjuração.

`manaSources` enxerga tipo básico de terreno e habilidade de mana de custo `{T}`, com quantidade e tipo separados. Fonte cujo custo não é exatamente `{T}`, filtro híbrido, phyrexiano/snow e quantidade computada continuam sem script automático.

## Efeitos

Habilidades são JSON puro (`effects.ts`): sem closures. Álgebra própria, pequena, do que vale automatizar nos decks da mesa. O schema não se curva ao Forge. Script de carta real só entra travado contra o texto de oracle (`pnpm cards:script` recusa divergência e o que `unsupportedScriptFeatures` não aceita). Scripts derivados do Forge, se um dia houver transpilação, herdam GPL-3.

## `project`

`project(state, seat | 'god')` é a única coisa que cruza o Worker e, no online, a fronteira de segurança. Mão alheia = placeholders com `objectId`; biblioteca = contagem; `pending` completo só para o assento decisor; reveals são concessões com validade — o evento `revealed` leva `by` (quem revelou). `waiting` / `firstPlayer` são públicos no pré-jogo e não expõem mão nem rolagem alheia. `'god'` nunca chega a um cliente de rede.

O cliente manda `Action` e recebe a própria projeção. Quem decide legalidade é a engine do host (Worker local no solo; Durable Object no online). Reconexão entrega a projeção atual, não um replay. O anel de rewind fica fora do snapshot: volta a fita só dentro do turno e da sessão do host.

## Lista negativa

Não implemente sem atualizar este arquivo:

- sistema de camadas (CR 613); estáticos somam e casam contra características base
- efeitos de substituição (CR 614), semântica de cópia, modificadores de custo
- mana phyrexiano/snow em custo de conjurar (`ManaCost.unsupported`)

Ainda em aberto (ver `docs/ROADMAP.md`): regra das lendas e a escolha "para a zona de comando?" — hoje o comandante volta sozinho.

## Dados

`pnpm cards:deck` exporta `DeckBundle` (lista, definições, URL de arte do Scryfall). O browser faz lazy-load; JPEG de carta não entra no git nem no `dist`. Anotação `(SET) número` na decklist escolhe a impressão. Comandante no bundle é por oracle id.
