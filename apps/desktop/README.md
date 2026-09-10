# apps/desktop — a mesa (M3)

Ainda não scaffoldado. O plano (ver docs/ROADMAP.md, M3):

```bash
cd apps/desktop
pnpm create tauri-app@latest . --template react-ts --manager pnpm   # Tauri 2 + Vite + React
pnpm add motion pixi.js howler @mtg-runner/engine @mtg-runner/ai
pnpm add -D @tauri-apps/cli
```

O que já existe aqui e deve ser mantido:

- `src/game/protocol.ts` — contrato UI ⇄ Worker (a UI nunca vê `GameState`, só `PlayerView`).
- `src/game/engine.worker.ts` — o Worker que guarda o estado, roda os bots e projeta a view.
- `src/game/animationQueue.ts` — consome `steps` um a um e só libera `pending` quando a fila esvazia.

Regras de ouro da mesa:

1. Renderizar `snapshot.view` (o estado **daquele evento**), nunca a view final antes da fila drenar.
2. `layoutId` das cartas = `cardId` (estável entre zonas). `objectId` é só para alvos.
3. Cartas ocultas são placeholders com `objectId`; biblioteca mostra só contagem.
4. Prompt de decisão aparece apenas quando `snapshot.pending` é não-nulo.
