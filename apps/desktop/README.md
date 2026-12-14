# apps/desktop — o cliente

Vite + React 19. O nome da pasta é legado: não há janela nativa. A engine roda num Web Worker; a UI só vê `PlayerView`.

```bash
pnpm dev          # Vite no browser
pnpm build        # bundle de produção (Cloudflare Pages)
```

Decks do catálogo entram por bundle (`pnpm cards:deck` na raiz). Arte é URL do Scryfall no JSON. O [guia de operação](../../docs/OPERACAO.md#catálogo-local) explica como importar uma lista.

```
src/game/     Worker, fila de animação, rede, setup da mesa
src/ui/       a mesa
test/         fila, auto-pass, bloqueio visual, drive
```

## Regras de ouro

1. Renderizar `snapshot.view` (o estado daquele evento), nunca a view final antes da fila drenar.
2. `layoutId` das cartas = `cardId`. `objectId` é só para alvos.
3. Cartas ocultas são placeholders com `objectId`; biblioteca mostra só contagem.
4. Prompt de decisão aparece só quando `snapshot.pending` é não-nulo.
5. A UI não calcula legalidade: renderiza as opções enumeradas e devolve um `Choice`.
6. No combate, o arraste só aceita pares que a engine listou.
7. O campo não é reposicionável à mão.
