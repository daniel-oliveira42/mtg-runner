# Retomada da auditoria — entrada de compatibilidade

**Auditoria pausada no lote 20.** Planejamento do modo 100% manual pertence a outra sessão. Só retomar lotes com pedido explícito do usuário.

O protocolo passou a ser independente do harness e está em [RETOMADA.md](RETOMADA.md). O estado curto, validação e próximos passos estão em [CHECKPOINT.md](CHECKPOINT.md). O histórico completo permanece em [PROGRESS.md](PROGRESS.md); os pareceres e inventários existentes foram preservados.

Para uma sessão nova no repositório, em Codex ou Claude, use:

~~~text
Retome explicitamente a auditoria das cartas do mtg-runner.
Leia docs/card-audit/CHECKPOINT.md e siga docs/card-audit/RETOMADA.md.
Confira o Git e os pareceres das cartas do próximo lote; preserve o trabalho existente.
Não reconstrua o inventário nem repita lotes concluídos sem evidência de regressão.
Execute o próximo lote registrado, valide, atualize os registros e entregue para revisão.
~~~

Este arquivo é um apontador estável para links antigos. Não duplique aqui o prompt, contagens ou histórico: atualize o checkpoint e os pareceres a cada lote.
