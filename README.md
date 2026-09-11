# mtg-runner

Mesa de Magic: The Gathering para Commander, feita para quatro amigos jogarem juntos — cada um na sua
máquina, com o banco de cartas local. Substituto do EDHPlay. Bots existem como ferramenta de teste e
para preencher assento vazio, não como o caso de uso (ver ADR-021 em `docs/DECISIONS.md`).

- `docs/ARCHITECTURE.md` — os contratos
- `docs/DECISIONS.md` — por que as coisas são assim
- `docs/ROADMAP.md` — o que vem depois
- `CLAUDE.md` — instruções para o Claude Code
- `KICKOFF.md` — como continuar o desenvolvimento

## Requisitos

- Node 22+
- pnpm 9+ (`npm i -g pnpm` se preciso)
- Para `pnpm tauri dev` (janela nativa): [rustup](https://rustup.rs/) + MSVC C++ Build Tools (Windows). O
  browser (`pnpm dev`) não precisa de nada disso.

## Instalação

```bash
cd mtg-runner
pnpm install
```

## Testes e verificação

Rode isto antes de dar qualquer tarefa por concluída:

```bash
pnpm typecheck       # tsc --noEmit na raiz e em apps/desktop
pnpm test            # vitest — packages/*/test e apps/*/test
```

```bash
pnpm sim [seed] [n]  # bots jogando entre si, headless — ex.: pnpm sim 1 5
```

## Banco de cartas

Tudo em `data/` é derivado e gitignorado; rode nesta ordem depois de um clone novo ou se apagar `data/`:

```bash
pnpm cards:import                    # bulk do Scryfall → data/cards.sqlite (~30s, 32k cartas)
pnpm cards:script                    # instala os scripts (vanilla em massa + os escritos à mão);
                                      # recusa script cujo texto de oracle mudou ou que a engine não aceita
pnpm cards:deck decks/<nome>.txt     # bundle do deck + cache de arte para o app
```

`apps/desktop` espera hoje dois bundles em `apps/desktop/src/decks/*.json` (`BUNDLES[0]` e `[1]`, em
ordem alfabética) — sem bundle, a mesa cai nos fixtures de teste em vez de quebrar. Um deck por
assento numa mesa de quatro é a V1.4 do roadmap; por enquanto a mesa é de dois assentos.

## Rodando a mesa (apps/desktop)

```bash
cd apps/desktop
pnpm dev             # só o Vite, no browser — o loop de iteração rápido
pnpm tauri dev       # a janela nativa (precisa de rustup + MSVC C++)
```

Na mesa, atacantes permanecem destacados durante todo o combate. Para declarar bloqueadores, arraste
uma criatura sua até um atacante (ou clique primeiro no bloqueador e depois no atacante), confira as
setas e confirme a declaração na barra inferior. Terrenos e não-terrenos permanecem em linhas fixas;
reorganização manual do campo está fora da UI por enquanto.

## Git flow

`develop` é o ambiente de staging — todo trabalho nasce dela. `main` só recebe snapshots de release.

1. Feature branch a partir de `develop` (nunca a partir de `main`).
2. Valida local: `pnpm typecheck && pnpm test` verdes antes de abrir PR.
3. PR da feature branch para `develop`. CI/CD publica `develop` em staging a cada merge.
4. Quando `develop` está estável o suficiente para release, corta-se um snapshot dela para `main`.
