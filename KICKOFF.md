# Kickoff para o Claude Code

Na pasta do repositório (depois de `pnpm install` e `pnpm test` verdes):

```bash
claude --dangerously-skip-permissions
```

Prompt inicial (cole inteiro):

```
Leia CLAUDE.md, docs/ARCHITECTURE.md, docs/DECISIONS.md e docs/ROADMAP.md antes de qualquer coisa.
Rode `pnpm typecheck && pnpm test` e confirme que está tudo verde.

Tarefa: M3 passo 1 — scaffold do app desktop.
1. Em apps/desktop, scaffold Tauri 2 + Vite + React 19 + TypeScript (pnpm), mantendo os arquivos já
   existentes em apps/desktop/src/game/ (protocol.ts, engine.worker.ts, animationQueue.ts).
2. Configure o Vite para resolver @mtg-runner/engine e @mtg-runner/ai (aliases iguais aos de
   vitest.config.ts) e para compilar engine.worker.ts como Web Worker (new Worker(new URL(...), {type:'module'})).
3. Construa uma mesa mínima para 2 assentos usando os fixtures (packages/engine/src/fixtures.ts):
   humano (seat 0, RED_AGGRO) vs LinearBot (seat 1, GREEN_STOMPY). Renderize snapshot.view da
   AnimationQueue; layoutId = cardId; prompts só quando snapshot.pending != null; botão "god view".
4. Sem arte ainda: cartas são caixas com nome, custo, P/T e keywords. Foco no fluxo: jogar terreno,
   conjurar, escolher alvos, atacar, bloquear, ver a pilha resolver com a fila animando um evento por vez.
5. Não toque na engine para fazer a UI funcionar. Se faltar algo na engine, escreva o teste que falha,
   implemente em packages/engine, rode pnpm test, e registre a decisão em docs/DECISIONS.md se mudar um contrato.
6. Commits pequenos, em português. Ao final: pnpm typecheck && pnpm test verdes e um resumo do que ficou
   pendente em CLAUDE.md ("Próximas tarefas").
```

Depois disso, siga o ROADMAP (M1 engine, M2 dados) na ordem que estiver bloqueando a mesa.
