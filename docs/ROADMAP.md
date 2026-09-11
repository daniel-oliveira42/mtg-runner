# Roadmap

## M0 — scaffold + engine jogável (ENTREGUE)
Monorepo, contratos, engine para decks lineares, bots, fuzzer, conversor Scryfall, contratos do app.

## M1 — engine completa para o pool dos bots
- ~~mulligan (`kind: 'mulligan'` + `kind: 'bottom'`, sequencial por assento — ADR-013)~~ ENTREGUE
- ~~habilidades ativadas (custo: mana/tap/sacrifício) — ADR-014~~ ENTREGUE. Fontes de mana ficaram
  restritas a 1 mana por ativação (Llanowar Elves); rochas de mais de um mana (Sol Ring) são extensão
  futura do `autoPay`.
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
- regra das lendas; escolha da zona de comando (supersede ADR-009)
- custos com X e híbridos no `autoPay`
- fast-check: propriedades (determinismo, "fuzzer nunca ilegal", vida nunca sobe sem evento)

## M2 — dados
- `packages/cards/src/import.ts` real: stream-json + node:sqlite (ou better-sqlite3), transações em lote
- cache de imagens sob demanda com respeito ao rate limit do Scryfall (User-Agent, ≤10 req/s)
- ~~carregar scripts do banco (`scripts` table) e anexar em `CardDefinition.faces[i].script`~~ ENTREGUE
- primeiras ~50 cartas reais scriptadas (decks de bot mono/bicolor), cada uma com teste — 30 escritas
  à mão, 23 delas com `kind: 'mana'`/`kind: 'activated'`, mais 328 vanilla em massa. O que falta são
  as formas de custo que a álgebra ainda não tem (ver as "próximas tarefas" de `CLAUDE.md`)

## M3 — app
- ~~scaffold Tauri 2 + Vite + React (`apps/desktop/README.md`); Worker + `AnimationQueue`~~ ENTREGUE
- ~~mesa para 2 assentos~~ ENTREGUE; mesa para 4 ainda pendente (layout dos 4 tabuleiros é a maior
  incógnita de UX — prototipar cedo)
- ~~prompts de decisão em cima das opções enumeradas; god view como painel de depuração~~ ENTREGUE
- ~~clareza visual do combate: highlight persistente dos atacantes, declaração de bloqueadores por
  seta e confirmação antes de enviar `Choice.blockers`~~ ENTREGUE
- organização manual de mão/campo: adiada; o protótipo de snap grid foi removido por conflitar com o
  layout responsivo e com o gesto semântico de bloqueio
- deck builder sobre FTS5; import de decklist (texto)
- undo pelos estados retidos; replay pelo log de ações + seed

## M4 — IA
- `LinearBot` com perfis por deck (política de "quem atacar" em mesa de 4, avaliação de trocas)
- overlay Horde (`rules/format.ts` descreve as regras) + `HordeController`
- (opcional) busca rasa em fork de estado para combate

## M5 — polish
- VFX PixiJS, som (Howler), animações por tipo de evento, temas de mesa
- Electron como plano B se a WebView do Tauri decepcionar em algum OS
