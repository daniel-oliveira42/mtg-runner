# Roadmap

## Diretriz (ADR-021)

O produto é **uma mesa de Commander para quatro amigos, cada um na sua máquina**. Bot não é feature:
`RandomController` é o fuzzer que prova a engine, `LinearBot` preenche assento vazio quando não há
quatro pessoas. Horde e perfis de bot são V2.

Consequência prática na ordem das coisas: com humano em todo assento, carta sem script continua
jogável como papelão (ADR-004), então **ampliar o pool scriptado deixa de ser caminho crítico** — mas
**mana não**, porque a engine é o único caminho para pagar custo e não existe `manual.addMana`.

Os marcos M0–M3 e M5 abaixo ficam com a numeração original: comentários no código e em
`rules/format.ts` citam "M1"/"M4", e reciclar número faria comentário existente mentir.

## V1 — jogar Commander a 4 com os amigos

### V1.1 — Mesa de 4 assentos (local)

O layout de quatro tabuleiros é a maior incógnita de UX do projeto; vale prototipar antes da rede,
com bots preenchendo os assentos que ainda não têm gente.

- layout dos quatro campos, mãos e barras de jogador sem sacrificar a leitura do próprio campo
- escolher QUEM atacar: `attackerCandidates` já devolve `defenders: Seat[]`, mas `attackersPrompt`
  (`apps/desktop/src/ui/usePrompt.tsx`) usa `defenders[0]` porque com dois assentos só há um defensor
- múltiplos defensores declarando bloqueadores no mesmo combate — `TurnState.blockersPending` já é
  fila de assentos; a mesa é que só desenha setas para um campo
- `apps/desktop/src/game/setup.ts` deixa de ser `HUMAN_SEAT`/`BOT_SEAT` e passa a uma lista de
  assentos com controlador por assento
- indicadores que só existem em mesa cheia: dano de comandante por par (o estado já guarda
  `Record<CardId, number>`), de quem é a vez, quem ainda tem prioridade

### V1.2 — Rede: host autoritativo

Um amigo hospeda a engine; os outros entram como clientes. A fronteira do Worker já tem a forma da
fronteira de rede (ADR-001/ADR-021) — o trabalho é trocar o transporte, não a arquitetura.

- extrair `apps/desktop/src/game/protocol.ts` de `postMessage` para um transporte abstrato (Worker
  local e rede implementam a mesma interface)
- host resolve decks e regras; cliente só manda `Action` e recebe os `ViewStep[]` da própria
  projeção — `project(state, seat)` vira fronteira de segurança, não só higiene
- `pending` completo só para o assento decisor deixa de ser detalhe e vira requisito (as opções de
  `cast` revelariam a mão)
- reconexão e ressincronização pelo log de ações + seed, em vez de dump de estado
- lobby mínimo: criar mesa, entrar, escolher assento, começar

### V1.3 — Mana de EDH real (bloqueio duro para decks de verdade)

Sem isso, toda fonte de mana que não é terreno básico é um permanente morto na mão do amigo. Cada
item precisa de ADR própria.

- mais de um mana por ativação (Sol Ring) — hoje `validateScriptForM0` rejeita, e o nome da função
  envelhece junto com esta entrada
- `{C}` incolor: `Color` é W/U/B/R/G, então Sol Ring, Arcane Signet e Boreal Druid não cabem no tipo
- "uma cor qualquer" (Command Tower, Birds of Paradise): `produces` significa "cores que a fonte
  pode fazer" para `manaSources` e "quantidade por ativação" para `validateScriptForM0`, e as duas
  leituras brigam — é mudança de schema, não de heurística
- terreno sem tipo básico que só produz por habilidade
- custos com X e mana híbrido no pagamento (também em aberto desde o M1)

### V1.4 — Decks dos amigos

Hoje a mesa lê `BUNDLES[0]` e `BUNDLES[1]` em ordem alfabética sobre
`apps/desktop/src/decks/*.json`, e trocar de deck é rodar `pnpm cards:deck` na linha de comando.

- import de decklist por texto, resolvida contra o banco do host (o cliente não precisa ter o
  SQLite; quem valida nomes é quem tem a fonte da verdade)
- quatro decks por mesa, um por assento, em vez de dois bundles fixos
- deck builder sobre FTS5 — é a feature que de fato precisa de consulta viva, e é quando
  `tauri-plugin-sql` entra (ADR-011)
- escolha de impressão (hoje sai a impressão padrão do Scryfall, às vezes uma reimpressão inesperada)

### V1.5 — Regras que quatro pessoas notam

- regra das lendas; escolha da zona de comando (`kind: 'commanderZone'`, supersede ADR-009) — com
  quatro decks na mesa, lendas colidem de verdade
- UI de ações manuais boa o bastante para papelão ser confortável, já que papelão é o mecanismo
  principal e não mais a exceção: executar o efeito de uma carta sem script não pode ser pior que
  fazer isso com cartas de papel
- log de partida legível por todos — é o que torna o enforcement híbrido auditável entre amigos
- undo pelos estados retidos; replay pelo log de ações + seed

## V2 — IA (adiado)

Nada aqui está no caminho crítico de jogar com os amigos.

- `LinearBot` com perfis por deck (política de "quem atacar" em mesa de 4, avaliação de trocas)
- overlay Horde (`rules/format.ts` descreve as regras) + `HordeController`
- (opcional) busca rasa em fork de estado para combate

Continua valendo desde já, porque é teste e não IA: o fuzzer (`RandomController`) responde a todo
`DecisionRequest.kind` novo, e `pnpm sim` continua sendo a maneira mais barata de rodar partidas
inteiras sem abrir a mesa.

---

## Histórico

### M0 — scaffold + engine jogável (ENTREGUE)
Monorepo, contratos, engine para decks lineares, bots, fuzzer, conversor Scryfall, contratos do app.

### M1 — engine completa para o pool dos bots
- ~~mulligan (`kind: 'mulligan'` + `kind: 'bottom'`, sequencial por assento — ADR-013)~~ ENTREGUE
- ~~habilidades ativadas (custo: mana/tap/sacrifício) — ADR-014~~ ENTREGUE. Fontes de mana ficaram
  restritas a 1 mana por ativação (Llanowar Elves); rochas de mais de um mana (Sol Ring) são V1.3.
- ~~pagamento de mana: planejador que evita tapar dork com terreno disponível, `pay.prefer` para
  reservar fonte, `pay.confirmCreatures` + decisão `payment` para confirmar antes de tapar dork não
  reservado, `paysCost` com validação de cores — ADR-015~~ ENTREGUE
- ~~gatilhos com alvo (`pending: 'targets'` reaproveitado; `GameState.triggerQueue` drena um de cada vez em `requestPriority`, `validateScriptForM0` passa a aceitar — ADR-016)~~ ENTREGUE
- ~~ordenação de gatilhos (`kind: 'order'`; `GameState.triggerBatches` — supersede parte da ADR-016 —
  ADR-018)~~ ENTREGUE
- ~~descarte no cleanup (`kind: 'discard'`, só o assento ativo — CR 514.1 — ADR-019)~~ ENTREGUE
- ~~combate: trample, first/double strike, menace, múltiplos bloqueadores por atacante — ADR-017~~
  ENTREGUE. Planeswalkers como alvo de dano ficou de fora (exige modelar lealdade do zero — ADR
  futura).
- regra das lendas; escolha da zona de comando (supersede ADR-009) — movido para V1.5
- custos com X e híbridos no `autoPay` — movido para V1.3
- fast-check: propriedades (determinismo, "fuzzer nunca ilegal", vida nunca sobe sem evento)

### M2 — dados
- `packages/cards/src/import.ts` real: stream-json + node:sqlite (ou better-sqlite3), transações em lote
- cache de imagens sob demanda com respeito ao rate limit do Scryfall (User-Agent, ≤10 req/s)
- ~~carregar scripts do banco (`scripts` table) e anexar em `CardDefinition.faces[i].script`~~ ENTREGUE
- primeiras ~50 cartas reais scriptadas, cada uma com teste — 30 escritas à mão, 23 delas com
  `kind: 'mana'`/`kind: 'activated'`, mais 328 vanilla em massa. **Rebaixado pela ADR-021**: ampliar
  o pool era caminho crítico quando o bot precisava jogar as cartas; com humano em todo assento,
  carta sem script é papelão jogável. O que restou de crítico aqui virou V1.3 (mana), porque mana a
  engine cobra e o humano não tem como pagar à mão.

### M3 — app
- ~~scaffold Tauri 2 + Vite + React (`apps/desktop/README.md`); Worker + `AnimationQueue`~~ ENTREGUE
- ~~mesa para 2 assentos~~ ENTREGUE; mesa para 4 virou V1.1
- ~~prompts de decisão em cima das opções enumeradas; god view como painel de depuração~~ ENTREGUE
- ~~clareza visual do combate: highlight persistente dos atacantes, declaração de bloqueadores por
  seta e confirmação antes de enviar `Choice.blockers`~~ ENTREGUE
- organização manual de mão/campo: adiada; o protótipo de snap grid foi removido por conflitar com o
  layout responsivo e com o gesto semântico de bloqueio
- deck builder sobre FTS5; import de decklist (texto) — virou V1.4
- undo pelos estados retidos; replay pelo log de ações + seed — virou V1.5

### M4 — IA
Virou V2 (ADR-021).

### M5 — polish
- VFX PixiJS, som (Howler), animações por tipo de evento, temas de mesa
- Electron como plano B se a WebView do Tauri decepcionar em algum OS
