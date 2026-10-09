# Retomada pelo Codex

Atualizado a cada lote. Último lote concluído: **16** (aproximações anotadas: ataque, entradas no turno, poder maior e mana de qualquer cor). Próximo: **17** (notas restantes a conferir), descrito no fim de `PROGRESS.md`.

## Como abrir

Se a sessão original ainda tiver contexto:

```bash
codex resume 01a11e09-ffb8-7fb3-a780-f4357e4aa930
```

Se o contexto estiver cheio, abra uma sessão nova no repositório. O prompt abaixo funciona nos dois casos.

## Prompt

```
Retome a auditoria das cartas dos sete decks padrão. Enquanto você esteve fora, outro agente continuou o seu plano ("Continuidade da auditoria — GPT-6.1 Sol · High") com as mesmas regras.

Estado:
- Branch feat/auditoria-cartas, criada de develop. Os lotes 1–11 estão no commit fc86c16; daí em diante há um commit por lote. Leia `git log --oneline develop..HEAD` e não refaça lotes já commitados.
- docs/card-audit/PROGRESS.md é a fonte de verdade: leia as entradas a partir de "## Commits" e siga pelo "Próximo lote" registrado na última entrada.
- findings.json e inventory.json estão atualizados; regenere com `pnpm exec tsx scripts/audit-decks.ts`, nunca à mão.

Mesmas regras de antes: um script por nome inglês da face frontal, Oracle travado, `back` para a outra face; terrenos em lands.ts; edite a entrada existente; bundles só por `pnpm exec tsx scripts/sync-deck-scripts.ts --write`; não mude DeckBundle, contratos, claim nem o formato do JSON; primitiva pequena e fiel com teste em packages/engine/test/; o que a engine não diz com fidelidade continua manual, com limitação declarada.

Por lote:
1. Reproduza a divergência com regressão antes de corrigir.
2. Sincronize os bundles; `pnpm typecheck`, `pnpm test` e `git diff --check` verdes.
3. Atualize findings.json, regenere o inventário, registre "### Lote N validado" no PROGRESS.md com o próximo lote e atualize este arquivo (último e próximo lote).
4. Faça um commit nesta branch. Mensagem `fix:` ou `feat:` em português, frase curta para o jogador, sem nome de arquivo nem número de lote. Dê push para origin/feat/auditoria-cartas. Não abra PR.
5. Pare e me mostre um resumo para revisão: cartas alteradas, mudanças na engine, testes, contagens do inventário e pendências. Só siga para o próximo lote quando eu mandar.
```
