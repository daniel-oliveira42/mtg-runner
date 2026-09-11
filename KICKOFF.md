# Kickoff para o Claude Code

Na pasta do repositório (depois de `pnpm install` e `pnpm test` verdes):

```bash
claude --dangerously-skip-permissions
```

Prompt inicial (cole inteiro):

```
Leia CLAUDE.md, docs/ARCHITECTURE.md, docs/DECISIONS.md e docs/ROADMAP.md antes de qualquer coisa.
A ADR-021 é a diretriz atual: o produto é uma mesa de Commander para quatro amigos, cada um na sua
máquina. Bot é ferramenta de teste e preenchimento de assento, não o caso de uso.
Rode `pnpm typecheck && pnpm test` e confirme que está tudo verde.

Tarefa: V1.1 — mesa de 4 assentos (local).
1. apps/desktop/src/game/setup.ts hoje exporta HUMAN_SEAT/BOT_SEAT e monta uma mesa de dois; troque
   por uma lista de assentos com controlador por assento, com bots preenchendo quem não tem gente.
2. apps/desktop/src/ui/Table.tsx desenha exatamente dois campos; desenhe quatro sem perder a leitura
   do próprio campo (o layout é a maior incógnita de UX do projeto — prototipe antes da rede).
3. usePrompt.tsx's attackersPrompt usa `defenders[0]` porque com dois assentos só há um defensor;
   com quatro, escolher QUEM atacar é uma decisão do jogador. `attackerCandidates` já devolve
   `defenders: Seat[]`.
4. Múltiplos defensores declarando bloqueadores no mesmo combate: `TurnState.blockersPending` já é
   fila de assentos; a mesa é que só desenha setas para um campo.
5. Não toque na engine para fazer a UI funcionar. Se faltar algo na engine, escreva o teste que falha,
   implemente em packages/engine, rode pnpm test, e registre a decisão em docs/DECISIONS.md se mudar
   um contrato.
6. Commits pequenos, em português. Ao final: pnpm typecheck && pnpm test verdes e o estado atualizado
   em CLAUDE.md ("Estado atual" e "Próximas tarefas") e em docs/ROADMAP.md.
```

Depois disso, siga o ROADMAP (V1.2 rede, V1.3 mana de EDH real, V1.4 decks dos amigos) na ordem que
estiver bloqueando a mesa.
