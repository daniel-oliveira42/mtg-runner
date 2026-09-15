# Mesão

Mesa de Magic: The Gathering para Commander (**Mesão**), feita para quatro amigos jogarem juntos — cada
um na sua máquina, com o banco de cartas local. O repositório ainda se chama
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
Zero Trust protege o **Pages** (PIN + whitelist). O Worker fica sem Access no browser — HTTP via
proxy `/api/edge` + `EDGE_PROXY_SECRET`; WebSocket autentica com token de assento.

**Uma vez (quem administra a Cloudflare):**

1. `pnpm install` na raiz; primeiro deploy: `pnpm edge:deploy` (depois o CD cobre).
2. Hostname do Worker: `https://mtg-runner-edge.<account>.workers.dev` (ou custom).
   No GitHub → Settings → Secrets and variables → Actions, crie:
   - `CLOUDFLARE_API_TOKEN` — token com *Edit Cloudflare Workers* (e Account read)
   - `CLOUDFLARE_ACCOUNT_ID` — Account ID da Cloudflare (dashboard → overview)
   Push em `develop` roda `wrangler deploy` do edge depois do typecheck **só se**
   mudou path relevante (`apps/edge`, `packages/{engine,ai,host}`,
   `apps/desktop/src/decks`, `pnpm-lock.yaml` — ver
   [`.github/workflows/ci.yml`](.github/workflows/ci.yml)). Deploy ainda derruba
   salas ao vivo (I4).
3. **Access no Pages** (`mtg-runner.pages.dev`): self-hosted + e-mails + One-time PIN.
4. **Remova Access do hostname do Worker** (Zero Trust → Access → Applications → app de
   `mtg-runner-edge…workers.dev` → Delete). **Mantenha** Access no Pages. Cookie Access entre
   `pages.dev` e `workers.dev` é third-party — o Firefox/Chrome reporta como CORS
   (`403` sem `Allow-Origin`). O browser só fala HTTP com o Worker via proxy
   same-origin `/api/edge` (Pages Function). Confira: `curl -sI https://<edge>/health` deve
   ser **200**, não 302 para `cloudflareaccess.com`.
   (`pnpm exec tsx scripts/cf-access-edge.ts delete-edge` se tiver `CLOUDFLARE_API_TOKEN` com
   Access: Edit; o OAuth do `wrangler login` não lista apps Access.)
5. **Secret do proxy** (Worker + Pages):
   ```bash
   pnpm --filter @mtg-runner/edge exec wrangler secret put EDGE_PROXY_SECRET
   ```
   No Pages → Settings → Environment variables (Production, **encrypt** só secrets):
   - `EDGE_PROXY_SECRET` = o mesmo valor do Wrangler
   - Vars públicas (`EDGE_URL`) ficam no [`wrangler.toml`](wrangler.toml) da raiz
     (Git build → output `apps/desktop/dist`) e em [`apps/desktop/wrangler.toml`](apps/desktop/wrangler.toml)
     (deploy local). Não coloque `EDGE_URL` como secret — conflita com o var.
   - `VITE_EDGE_URL` (aba Online no client) vem de
     [`apps/desktop/.env.production`](apps/desktop/.env.production) no `vite build` —
     o dashboard não injeta isso via `EDGE_URL`.
   - Proxy `/api/edge` é a Pages Function em [`functions/api/edge/`](functions/api/edge/)
     (raiz do monorepo — senão o Git build ignora e `POST /rooms` vira 405).
6. Redeploy do **Pages** depois de mudar env (Functions + build Vite).
7. (Opcional) Se quiser manter Access no Worker: crie um **Service Token** no Zero Trust,
   policy **Service Auth** na app do Worker, e no Pages acrescente
   `CF_ACCESS_CLIENT_ID` + `CF_ACCESS_CLIENT_SECRET`. Mesmo assim o WebSocket do browser
   continua sem cookie — o caminho suportado é **sem Access no Worker** + secret.
8. (Opcional, I3) `ACCESS_TEAM_DOMAIN` + `ACCESS_AUD` no Worker. `POST /rooms` ≤ 5 / 15 min.

**Na mesa:**

1. Cada um abre o cliente web publicado (PIN do Access no **Pages**).
2. Lobby → “Conectar numa rede” → **Online** → “Criar sala”. A sala atribui um assento
   automaticamente; escolha seu deck e quantos bots entram (0 é válido — mesa de só gente,
   mínimo 2 jogadores no total). Copie **um** convite (`?room=&lobby=`). “Começar” empacota
   a mesa (assentos densos) e sobe a partida.
3. Reconexão no meio do jogo continua manual (sair → o lobby lembra o último assento).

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

Relato da mesa vira **issue no GitHub** — que é o registro, com estado, dono e fechamento junto do
commit — e ganha uma **thread num canal Forum do Discord**, que é a notificação. O canal onde os
amigos conversam nunca recebe nada automatizado (ADR-044).

Na mesa: menu **⋯ → enviar feedback**. No lobby: link **enviar feedback** (abre já como sugestão).
Se aparecer um banner de erro, use **reportar** nele. O app manda o texto digitado (obrigatório)
mais diagnóstico — versão, seed, modo, assento, erro e últimos eventos — dobrado num `<details>` da
issue. Não manda mão alheia nem o `GameState` completo. **A thread do Discord leva só o texto e o
link da issue; o log fica na issue.** Se o envio falhar, o relatório é copiado pro clipboard
sozinho, pra nunca perder o que o jogador escreveu.

### Configurar (uma vez)

Os segredos vivem no Worker, nunca num `VITE_*` — que é público no bundle.

```bash
cd apps/edge
wrangler secret put GITHUB_TOKEN   # PAT fine-grained, só "Issues: write" no repo
wrangler secret put GITHUB_REPO    # ex.: dazible-xd/mtg-runner
```

Sem esses dois, `POST /feedback` responde 501 e o modal cai no clipboard. Os do Discord são
opcionais — sem eles o relato vira issue e a thread é pulada:

```bash
wrangler secret put DISCORD_BOT_TOKEN          # aplicação do Discord → Bot → token
wrangler secret put DISCORD_GUILD_ID           # id do servidor (modo desenvolvedor → copiar id)
wrangler secret put DISCORD_FORUM_CHANNEL_ID   # canal Forum "#relatos"
wrangler secret put DISCORD_TAG_OPEN           # id da tag "aberto" desse fórum
```

No Discord, uma vez: criar o canal Forum `#relatos` com as tags `aberto`, `em andamento`,
`corrigido` e `não é bug`, e convidar o bot com permissão de criar posts nele.

Em `pnpm dev` puro o relato não é registrado: o endpoint mora no Worker, então suba
`pnpm edge:dev` junto (o proxy `/api/edge` do Vite já aponta pro `127.0.0.1:8787`).

### O caminho de volta (ADR-045)

Depois de todo deploy verde em `develop`, o job `announce` do `ci.yml` roda `pnpm announce`
(`scripts/announce-release.ts`): posta as novidades desse deploy em `#novidades`, fecha o laço de
todo relato corrigido desde o último anúncio (comenta na thread, troca a tag pra `corrigido`,
menciona quem relatou) e comita `apps/desktop/public/changelog.json` — esse push é o que faz o
Pages reconstruir o bundle com a entrada nova, que o app lê pra abrir o modal "novidades".

Segredos novos no Worker, todos opcionais (sem eles o anúncio no Discord é pulado, mas o
`changelog.json` ainda é escrito):

```bash
wrangler secret put DISCORD_NOVIDADES_CHANNEL_ID   # canal de texto comum "#novidades"
wrangler secret put DISCORD_TAG_FIXED              # id da tag "corrigido" do fórum #relatos
wrangler secret put DISCORD_REPORTER_IDS           # JSON {"Nome": "id do Discord", ...}
```

E um segredo do **repositório** GitHub (Settings → Secrets and variables → Actions — é um cofre
diferente do Worker, mesmo valor):

```
EDGE_PROXY_SECRET   # o mesmo valor que já está no Worker (wrangler secret put EDGE_PROXY_SECRET)
```

Sem ele, o CI ainda escreve `changelog.json` — só pula o anúncio no Discord e o fechamento das
issues. O job também precisa que "Workflow permissions" do repositório permita leitura/escrita pro
`GITHUB_TOKEN` do Actions (Settings → Actions → General), senão o `git push` do changelog falha.

## Git flow

`develop` é o ambiente de staging — todo trabalho nasce dela. `main` só recebe snapshots de release.

1. Feature branch a partir de `develop` (nunca a partir de `main`).
2. Valida local: `pnpm typecheck && pnpm test` verdes antes de abrir PR.
3. PR da feature branch para `develop`. Check (typecheck) no PR; no merge,
   Cloudflare Pages publica o client e o GitHub Actions faz deploy do Worker edge
   só quando o push toca paths do Worker. `pnpm test` continua obrigatório
   localmente antes do PR.
4. Quando `develop` está estável o suficiente para release, corta-se um snapshot dela para `main`.
