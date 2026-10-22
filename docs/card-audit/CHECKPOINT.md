# Checkpoint da auditoria

Atualizado em 2026-10-09. **Auditoria/scripting pausados por pedido do usuário.** Esta consolidação termina no lote 20. Planejamento e implementação do modo 100% manual serão tratados em outra sessão.

## Estado validado

- Base dos scripts e motor: commit `ff4dcc9`, lote 20, na branch `feat/auditoria-cartas`. Os lotes 1–11 entraram em `fc86c16`; os demais estão no histórico da branch. Confira o Git atual antes de retomar: a branch pode ter sido integrada ou o motor pode ter mudado.
- Universo existente: **484 cartas distintas**, incluindo todas as faces, nos sete decks padrão: Aragorn, Cloud, Giada, Grist, Hearthhull, Prosper e Sephiroth. SQLite e decks customizados não fazem parte da implementação desta auditoria.
- **107 cartas têm pareceres: 80 verificadas e 27 parcialmente auditadas. 377 continuam não auditadas.** Presença de script não comprova correção; partes manuais ou não verificadas impedem promover uma carta a verificada.
- Nenhuma carta nova auditada nesta consolidação. Scripts, motor, testes e classificações existentes preservados.

## Validação executada na consolidação

- `pnpm typecheck`: aprovado.
- `pnpm test`: **152 arquivos / 2.887 testes aprovados**, incluindo os testes de bots e as 42 simulações dos sete decks com quatro assentos.
- `pnpm exec tsx scripts/sync-deck-scripts.ts`: **zero bundles divergentes**; não foi necessário escrever bundles.
- `pnpm exec tsx scripts/audit-decks.ts`: inventário regenerado; mesmo universo e contagens; decklists/bundles e definições compartilhadas validados pelo gerador.
- Verificação do inventário: **zero divergências fonte/bundle e zero entradas duplicadas** localizadas no catálogo TypeScript. Pareceres completos em `findings.json`.
- `git diff --check`: aprovado no fechamento desta consolidação.

Esses resultados são deste checkpoint, não certificam mudanças posteriores. Na próxima auditoria, execute validação proporcional ao código que mudar e as verificações exigidas pelo repositório.

## Onde buscar evidências sem reler todo o histórico

| Arquivo | Uso |
|---|---|
| `RETOMADA.md` | Protocolo e prompt independentes de Codex/Claude; só executar com pedido explícito de retomada. |
| `findings.json` | Pareceres editáveis por nome: evidências, dependências e comportamentos pendentes. Leia primeiro as cartas do lote. |
| `inventory.json` / `INVENTORY.md` | Inventário derivado: presença nos decks, todas as faces, Oracle/hash, localização do script e cobertura declarada. Fora do Git (`.gitignore`): gere com `pnpm exec tsx scripts/audit-decks.ts`. Nunca editar à mão. |
| `PROGRESS.md` | Histórico dos lotes, decisões e fontes. Leia somente a última entrada e os lotes relevantes à mudança. |
| `scripts/audit-decks.ts` | Regenera o inventário existente e verifica o universo dos decks. |
| `scripts/sync-deck-scripts.ts` | Confere/sincroniza bundles a partir do catálogo TypeScript; `--write` é o único caminho de escrita desta auditoria. |

Não use contagens de entradas históricas como estado atual. Em caso de divergência, compare estes registros com Git, catálogo e geradores antes de mudar classificações.

## Retomada preparada, ainda pendente

**Lote 21:** revisar as condições de habilidades disparadas nos sete decks, começando por **Firemane Commando**, cujo problema de condição foi registrado no lote 20. Distinguir restrição do evento (`onlyIf`, conferida ao disparar) de "se" interveniente (`condition`, CR 603.4). A triagem do lote 20 indicou 32 ocorrências; reconte no código atual e leia cada texto Oracle. Não substituir em massa. Reproduza cada divergência antes de corrigir.

**Lote 22 previsto:** Archon of Coronation, Palace Jailer, Selfless Squire, Théoden, King of Rohan, Verge Rangers e Weathered Wayfarer. Depois, seguir as cartas não auditadas com as prioridades do protocolo, sem refazer lotes concluídos.

Pendências importantes permanecem em `findings.json`: mana restrito/entradas simultâneas de Giada; milagre de Entreat; buscas de Cultivate/Flare; até três alvos de Life from the Loam; uso opcional por turno de Amzu; divergências de Aragorn e Passionate Archaeologist. Os demais pareceres parciais também precisam ser concluídos. Não esconder bloqueios de contrato por trás de automação aproximada.

## Primitivas existentes para consultar antes de criar outra

- `packages/engine/src/effects.ts`: `onlyIf`, `sacrifice.whenYouDo`/`sacrificeSelf`, `oneOrMore`, gatilho de estado, `cardDrawn`, `subjectHasSubtype`, `ownedBy`, `maxManaValueGraveyardCount`, `dig.rest: bottomRandom`, `choose.to: stay`, `exiled` e `landPlayed`.
- `packages/engine/src/state.ts`, `ctx.ts`, `conditions.ts`, `interpreter.ts` e `turn.ts`: consulte as implementações atuais e a memória de sujeitos/fontes; não confundir com a memória de alvos de Reanimate.
- Testes de referência: `packages/cards/test/audit-*.test.ts`; `packages/engine/test/{reflexive-targets,batch-zone-triggers,state-triggers,only-if-source-power,card-drawn-trigger,trigger-subject-memory}.test.ts`.

Esse índice localiza código e evidências; não substitui sua leitura. Retome apenas quando o usuário pedir e mantenha este checkpoint atualizado após cada novo lote.
