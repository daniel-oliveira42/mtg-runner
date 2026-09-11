# mtg-runner

Runner local de Magic: The Gathering para Commander, com IA em escopo controlado. Substituto do EDHPlay para playtest solo e contra bots.

- `docs/ARCHITECTURE.md` — os contratos
- `docs/DECISIONS.md` — por que as coisas são assim
- `docs/ROADMAP.md` — o que vem depois
- `CLAUDE.md` — instruções para o Claude Code
- `KICKOFF.md` — como continuar o desenvolvimento

## Instalação (Windows)

```powershell
cd C:\Users\danli\Documentos\GitHub\mtg-runner
git init && git add -A && git commit -m "M0: scaffold, engine, bots, dados"
pnpm install          # Node 22+, pnpm 9+  (npm i -g pnpm se preciso)
pnpm typecheck
pnpm test             # vitest — packages/*/test e apps/*/test
pnpm sim 1 5          # bots jogando entre si
```

O `git init` antes de mexer não é cerimônia: o Claude Code vai rodar com `--dangerously-skip-permissions`,
e o histórico é o único botão de desfazer que sobra.
