# Mesão

Mesa de Magic: The Gathering para Commander (**Mesão**), feita para quatro amigos jogarem juntos — cada
um na sua máquina, com o banco de cartas local. Substituto do EDHPlay. O repositório ainda se chama
`mtg-runner`. Bots existem como ferramenta de teste e para preencher assento vazio, não como o caso de
uso (ver ADR-021 em `docs/DECISIONS.md`).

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
pnpm cards:deck                      # bundles dos decks/*.txt (arte = URL do Scryfall)
pnpm cards:deck decks/<nome>.txt     # um deck só
```

### Importar um deck

Não há import na UI ainda (isso é a V1.4). Trocar de deck é escrever uma lista em texto e exportar um
bundle. Precisa do banco já importado (`pnpm cards:import` + `pnpm cards:script`).

1. Crie `decks/<nome>.txt` (veja `decks/aragorn.txt` e `decks/prosper.txt`).
2. Rode `pnpm cards:deck decks/<nome>.txt`.
3. Reinicie `pnpm dev` / `pnpm tauri dev` para a mesa recarregar os bundles.

O exportador resolve cada nome contra `data/cards.sqlite` e grava
`apps/desktop/src/decks/<nome>.json` com a `DeckList`, os `CardDefinition` e a URL de arte no CDN
do Scryfall — o browser baixa o JPEG só quando a carta aparece (`<img loading="lazy">`). Os decks
dos amigos entram no git; arte de carta (copyright WotC) não. Sem pelo menos dois bundles, a
mesa cai nos fixtures de teste em vez de quebrar.

Formato da lista — comentários (`//` ou `#`) marcam seção; o resto é `quantidade nome`:

```
// commander
1 Aragorn, King of Gondor
// deck
7 Plains
1 Sol Ring
4x Path to Exile
```

- `// commander` / `// comandante` põe as linhas seguintes na zona de comando.
- `// deck` / `// main` volta para o baralho. Qualquer outro comentário é ignorado (serve de rótulo).
- Aceita `1 Grizzly Bears`, `4x Lightning Bolt` ou só o nome (quantidade 1). `(SET)` no fim da linha é descartado.
- Nome que o banco não acha aborta o comando com a lista do que faltou.

A mesa carrega todo `apps/desktop/src/decks/*.json` e sorteia entre eles pela seed da partida
(`shuffleInPlace`, determinístico — nunca `Math.random`), sem repetir enquanto houver bundles
suficientes para os quatro assentos. Com os sete decks dos amigos (Aragorn, Giada, Prosper, Cloud,
Hearthhull, Sephiroth, Grist), cada assento recebe um deck distinto e três ficam de fora naquela
partida. Escolher o deck de cada assento (não só o seu) continua V1.4.

O bot só conjura não-terreno com script. Carta sem script entra como papelão e o humano resolve à
mão (`manual.*`); fonte de mana que a engine não enxerga continua permanente morto — não existe
`manual.addMana`.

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

## Jogando em rede

### Online (ADR-043) — amigos em casas diferentes, US$0

Ninguém roda host em casa. A partida vive num Durable Object na Cloudflare (Workers Free); o Access
Zero Trust que o grupo já usa (PIN no e-mail + whitelist) protege o hostname.

**Uma vez (quem administra a Cloudflare):**

1. `pnpm install` na raiz; `pnpm --filter @mtg-runner/edge deploy` (Wrangler / conta CF).
2. Aponte um hostname (custom domain ou `*.workers.dev`) ao Worker `mtg-runner-edge`.
3. No Zero Trust → Access: aplicação **self-hosted no hostname** (não o botão “Enable Access” do
   Worker — esse modo quebra WebSocket com 403). Policy: e-mails dos amigos + One-time PIN.
   Cliente `*.pages.dev` → Worker `*.workers.dev` é cross-origin: o browser manda `OPTIONS` sem
   cookie e o Access devolve **403** (UI: “Não alcançou o edge”). Na app Access do **edge** →
   Advanced → CORS: ligue **Bypass options requests to origin** (o Worker já responde CORS), ou
   configure origin `https://mtg-runner.pages.dev`, methods `GET, POST, OPTIONS`, header
   `Content-Type`, credentials on. Login no Pages não autentica o edge — abra o Worker numa aba
   e faça o PIN também.
4. No build do cliente (Pages → Environment variables): `VITE_EDGE_URL=https://<hostname-do-edge>`
   sem barra no fim (ver `apps/desktop/.env.example`). Mudou o env → **rebuild** do Pages.
5. (Opcional, I3) No Worker, secrets `ACCESS_TEAM_DOMAIN` (`<team>.cloudflareaccess.com`) e
   `ACCESS_AUD` (audience tag da app Access) — o Worker revalida o JWT. Sem eles, só o Access no
   hostname vale, e `wrangler dev` local continua aberto. `POST /rooms` aceita no máximo 5 salas
   por e-mail/IP a cada 15 min.

**Na mesa:**

1. Cada um abre o cliente web publicado (ou `pnpm dev` com o env).
2. Abra o hostname do edge numa aba e complete o PIN do Access (uma vez por sessão).
3. Lobby → “Conectar numa rede” → **Online** → “Criar sala”. A sala atribui um assento
   automaticamente; escolha seu deck e quantos bots entram (0 é válido — mesa de só gente,
   mínimo 2 jogadores no total). Copie **um** convite (`?room=&lobby=`). “Começar” empacota
   a mesa (assentos densos) e sobe a partida.
4. Reconexão no meio do jogo continua manual (sair → o lobby lembra o último assento).

Decks online são os bundles Commander reais (embaralhados pela seed). Reconexão manual como na LAN.
Sala expira ~6 h sem atividade. Logs do Worker não incluem mão, `pending` nem token.

### LAN (V1.2 / ADR-026) — mesma Wi-Fi

Um dos amigos hospeda a partida rodando um processo à parte; os outros conectam de dentro da mesa
normal (`pnpm dev`), sem instalar nada a mais. Só LAN.

**Quem hospeda:**

1. Descubra o IP da sua máquina na rede local:
   - Windows: `ipconfig` (procure "Endereço IPv4" na sua placa de rede/Wi-Fi)
   - macOS/Linux: `ifconfig` ou `ip addr` (procure algo como `192.168.x.x` ou `10.x.x.x`)
2. Na raiz do repo: `pnpm host [seed] [porta] [assentosComBot]` — por exemplo:
   ```bash
   pnpm host 1 8787        # 4 assentos, todos esperando gente conectar
   pnpm host 1 8787 2,3    # assentos 2 e 3 viram LinearBot; só 0 e 1 precisam entrar
   ```
   O terminal imprime os assentos livres. O Windows pode pedir permissão de firewall na primeira
   vez — permita (rede privada/particular basta, não precisa expor na rede pública).
3. Passe seu IP + porta pros amigos (ex.: `192.168.0.5:8787`).

**Quem entra:**

1. `cd apps/desktop && pnpm dev` (cada um na própria máquina — não precisa do banco de cartas nem do
   host rodando localmente).
2. Na tela inicial, "conectar numa rede" → digite `<ip-de-quem-hospeda>:<porta>` → escolha o assento
   combinado → "conectar".

Se cair no meio da partida, a reconexão é sempre manual: "sair da partida" volta pro lobby, que já
lembra o último host+assento — só clicar em "conectar" de novo. O jogo continua de onde estava
enquanto o processo do host (ou o Durable Object online) viver; se o host LAN cair, a partida se
perde (log persistido ainda não existe — ver `docs/ROADMAP.md`).

Hoje `pnpm host` (LAN) usa decks de teste da engine (fixtures). Online usa bundles Commander.
"Jogar sozinho" continua 100% offline.

## Enviar feedback (bugs e sugestões)

Os amigos reportam bugs, problemas de regra/UI ou **sugestões** direto pra um canal do Discord.

1. No Discord do grupo: Editar canal → Integrações → Webhooks → Novo webhook (ex.: `#feedback`).
2. Copie a URL e cole em `apps/desktop/.env.local` (gitignorado; veja `.env.example`):

```
VITE_DISCORD_WEBHOOK_URL=https://discord.com/api/webhooks/...
```

   Se a URL vazar, regenere o webhook no Discord.

3. Na mesa: menu **⋯ → enviar feedback**. No lobby: link **enviar feedback** (abre já como sugestão).
   Se aparecer um banner de erro, use **reportar** nele.

O app manda o texto digitado (obrigatório) mais diagnóstico: seed, modo, assento, erro e últimos
eventos. Não manda mão alheia nem o `GameState` completo. Se o envio falhar, dá pra **copiar** o
relatório e colar no Discord na mão.

## Git flow

`develop` é o ambiente de staging — todo trabalho nasce dela. `main` só recebe snapshots de release.

1. Feature branch a partir de `develop` (nunca a partir de `main`).
2. Valida local: `pnpm typecheck && pnpm test` verdes antes de abrir PR.
3. PR da feature branch para `develop`. CI/CD publica `develop` em staging a cada merge.
4. Quando `develop` está estável o suficiente para release, corta-se um snapshot dela para `main`.
