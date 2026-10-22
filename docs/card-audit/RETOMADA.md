# Retomada da auditoria — Codex e Claude

**Estado de execução: auditoria pausada por pedido do usuário em 2026-10-09.** O planejamento do modo 100% manual será tratado em outra sessão. Aqui estão apenas a auditoria consolidada e sua retomada futura. Preserve este protocolo para retomada futura; execute novos lotes somente quando o usuário pedir explicitamente para retomar a auditoria. O último lote concluído continua sendo o 20; os próximos registrados permanecem pendentes. Comece por CHECKPOINT.md; não reabra a auditoria ao usar estes registros para outro trabalho.

Este protocolo funciona em uma sessão nova de qualquer agente com acesso ao repositório. O estado do trabalho fica nos registros abaixo, não no histórico de uma conversa. Não copie contagens antigas para tomar decisões.

## Prompt de continuidade

Continue a auditoria e a implementação das cartas do mtg-runner no checkout atual. Esta é uma continuação de trabalho existente: preserve alterações do usuário e de outros agentes. Execute o próximo lote viável; não pare apenas com um plano.

### Recuperação do contexto

1. Leia docs/card-audit/CHECKPOINT.md. Confira a branch, o estado da árvore e os commits recentes; confirme o checkout adequado sem descartar alterações, fazer reset, limpeza ou reconstruir trabalho existente.
2. Leia CLAUDE.md e qualquer AGENTS.md aplicável, independentemente de você estar no Codex ou no Claude. Antes de modificar o motor, leia docs/CONTRACTS.md, docs/ARCHITECTURE.md e os trechos pertinentes de docs/ROADMAP.md.
3. Consulte somente a última entrada pertinente de docs/card-audit/PROGRESS.md e os lotes relacionados à mecânica que será alterada. O checkpoint resume o estado atual e o próximo lote; não releia todo o histórico por rotina.
4. Consulte os pareceres das cartas do lote em docs/card-audit/findings.json. INVENTORY.md / inventory.json não ficam no Git: gere-os com pnpm exec tsx scripts/audit-decks.ts (saem em docs/card-audit/, ignorados) e consulte as entradas correspondentes. Use o gerador existente; não escreva o inventário à mão. Se registros, Git e código divergirem, registre a diferença e verifique os arquivos afetados antes de editar. Entradas históricas não substituem o estado mais recente.
5. Antes da primeira alteração, informe brevemente o último lote encontrado, as contagens registradas, o lote que vai executar e eventuais divergências. Validação registrada de outra sessão não equivale a testes executados por você.

### Escopo e prioridades

Somente os sete decks padrão: Aragorn, Cloud, Giada, Grist, Hearthhull, Prosper e Sephiroth. O universo existente contém 484 cartas distintas, incluindo todas as faces. Não ampliar a implementação ao SQLite nem criar importação de decks customizados.

Prioridade 1: corrigir bugs dos scripts existentes; completar scripts parciais; implementar cartas manuais que possam ser representadas com fidelidade. Prioridade 2: corrigir falhas do motor que afetem essas cartas, com evidência suficiente e escopo controlado; um bloqueio necessário do motor vem antes da carta afetada.

Não refaça lotes concluídos, exceto regressões exigidas por mudanças compartilhadas ou contradições concretas. Depois da fila registrada, trabalhe em grupos pequenos por mecânica ou dependência, em geral de 3–8 cartas, priorizando as presentes em mais decks e desempatando pelo nome inglês.

### Fonte única e limites de implementação

- O script nasce uma vez em TypeScript, chave pelo nome inglês da face frontal, com oracleText travado. MDFC guarda a outra face em back, no padrão de Malakir Rebirth. Não chavear scripts por Oracle ID; o inventário pode manter sua identidade atual por Oracle ID.
- Terrenos ficam em packages/cards/src/lands.ts. Edite a entrada existente de qualquer carta em CARD_SCRIPTS, lands.ts, scripts.ts ou decks/*.ts. Carta nova exclusiva de um deck fica no arquivo TypeScript desse deck. Reutilize helpers e implementações compartilhadas; não duplique definições.
- Não edite apps/desktop/src/decks/*.json manualmente. Após modificar o catálogo, execute pnpm exec tsx scripts/sync-deck-scripts.ts --write. Fonte TypeScript prevalece sobre bundles antigos. Confira a igualdade catálogo/bundle exigida pelos testes.
- Não altere DeckBundle, decisões públicas, contratos, claim ou formato dos bundles. Não faça refatorações amplas nem alterações especulativas do motor.
- Primitivas pequenas só entram para necessidades concretas, com semântica fiel e testes em packages/engine/test/. Comportamento obrigatório não expressável permanece manual, com limitação explícita. Não substitua uma regra por uma aproximação conveniente.
- Antes de chamar uma carta de papelão pela ausência de script próprio, procure suporte nativo e implementações compartilhadas.

### Auditoria e execução de cada lote

1. Leia texto completo, todas as faces, scripts, helpers, motor pertinente e testes. Compare com Oracle e rulings aplicáveis, priorizando fontes oficiais. Registre fontes e incertezas; não invente comportamento nem alegue consultas que não ocorreram.
2. Reproduza cada bug com teste de comportamento que falhe antes da correção. Para implementações novas, teste os comportamentos exigidos e extremos relevantes. Use cartas reais no pacote de cartas e fixtures inventadas no motor.
3. Cubra, quando aplicável: respostas, alvos inválidos, saída da fonte, controlador versus dono, custos, simultaneidade, escolhas, pilha e retomada de decisões/estado salvo.
4. Corrija a entrada existente. Se uma mudança exigir contexto ou contrato além do escopo autorizado, documente o bloqueio e avance para outras cartas viáveis do lote.
5. Sincronize bundles quando necessário e execute testes direcionados, pnpm typecheck, pnpm test, git diff --check e simulação de bots pertinente às mudanças. Corrija falhas e informe limitações reais da execução; nunca trate comando não executado como aprovado.
6. Atualize findings.json com classificação, evidências, dependências e pendências por carta. Regenere o inventário com pnpm exec tsx scripts/audit-decks.ts. Acrescente o lote, resultados e próximo passo ao PROGRESS.md e atualize CHECKPOINT.md com último lote, validação, pendências e próximo passo. RETOMADA.md guarda o protocolo estável.

O próximo lote deve ser sempre o indicado no registro mais recente. No ponto em que este protocolo foi preparado, era o lote 21: conferir os condition de habilidades disparadas nos sete decks, começando por Firemane Commando. Distinguir "se" interveniente (CR 603.4, condition) de restrição do evento (onlyIf), lendo cada Oracle; não fazer substituição em massa. Depois, o lote 22 previsto trata as criaturas restantes do Aragorn. Se esses lotes já estiverem concluídos, siga o próximo registrado.

### Entrega e continuidade

O fluxo registrado para a auditoria é um lote por revisão. Na branch original feat/auditoria-cartas: após validar, faça um commit com mensagem fix: ou feat: curta em português, voltada ao jogador, sem nomes de arquivos nem número de lote; dê push para origin/feat/auditoria-cartas; não abra PR. Inclua apenas as alterações atribuíveis ao lote e preserve trabalho alheio. Se a branch já tiver sido integrada, confira a base de trabalho e o fluxo de Git vigente antes de alterar ou publicar. Siga sempre a política mais recente definida pelo usuário.

Ao terminar o lote, pare para revisão e informe: total do escopo; quantas cartas foram integralmente verificadas, parcialmente auditadas e ainda não auditadas; cartas corrigidas/completadas/implementadas; falhas do motor e cartas beneficiadas; testes executados e resultados; bloqueios e comportamentos não verificados. Indique o próximo lote. Não declare uma carta verificada se tiver comportamento obrigatório manual, bloqueado ou não validado. Cobertura de scripts não é correção comprovada. Só declare conclusão integral quando todas as cartas do escopo e suas faces cumprirem esses critérios.

Mantenha os registros concisos e atualizados durante o trabalho para permitir outra sessão nova sem depender deste chat. Não crie sessões auxiliares nem delegue a outros agentes sem solicitação explícita.
