# apps/desktop — a mesa (M3)

Tauri 2 + Vite + React 19 + Motion. A engine roda num Web Worker; a UI só vê `PlayerView`.

```bash
pnpm dev          # Vite no browser — o loop de iteração rápido
pnpm build        # bundle de produção (o Worker sai como chunk ESM próprio)
pnpm tauri dev    # a janela nativa
pnpm tauri build  # instalador
```

`pnpm tauri dev` exige o toolchain Rust: `rustup` (host `x86_64-pc-windows-msvc`) e o workload
"Desenvolvimento para desktop com C++" do Visual Studio. O runtime WebView2 já vem no Windows 11.
Sem Rust, `pnpm dev` entrega exatamente a mesma mesa no browser.

## Layout

```
src/game/     protocol.ts       contrato UI ⇄ Worker (a UI nunca vê GameState)
              engine.worker.ts  encanamento: mensagem entra, view projetada sai
              drive.ts          o loop até a próxima decisão humana (testável, sem Worker)
              autoPass.ts       política de cliente para as janelas de prioridade vazias
              animationQueue.ts consome os steps um a um; só libera `pending` na fila vazia
              useTable.ts       o hook: Worker + fila + estado da UI
              setup.ts          a config da mesa (assentos, decks, formato)
src/ui/       Table.tsx         o layout
              Board.tsx         campo, mão, pilha, barra de jogador
              CardBox.tsx       a carta como caixa (nome, custo, P/T, keywords)
              usePrompt.tsx     um prompt por DecisionRequest.kind
              Controls.tsx      god view, segurar prioridade, velocidade, conceder, reiniciar
              ManualPanel.tsx   ações manual.* (papelão)
              format.ts         rótulos e a descrição dos eventos para o log
src-tauri/    o shell nativo
test/         AnimationQueue, autoPass e o fluxo da mesa (drive)
```

## Regras de ouro da mesa

1. Renderizar `snapshot.view` (o estado **daquele evento**), nunca a view final antes da fila drenar.
2. `layoutId` das cartas = `cardId` (estável entre zonas). `objectId` é só para alvos.
3. Cartas ocultas são placeholders com `objectId`; biblioteca mostra só contagem.
4. Prompt de decisão aparece apenas quando `snapshot.pending` é não-nulo.
5. A UI **não** calcula legalidade: renderiza as opções que a engine enumerou e devolve um `Choice`.
   Se falta uma opção, o conserto é na engine, com teste — nunca uma regra escrita aqui.
