# Mesão

Mesa de Magic: The Gathering para Commander (**Mesão**), no browser, para quatro amigos — cada um na sua máquina. O repositório ainda se chama `mtg-runner`. Bots testam a engine e preenchem assento vazio.

- `docs/ARCHITECTURE.md` — como as peças se encaixam
- `docs/CONTRACTS.md` — o que não pode quebrar
- `docs/ROADMAP.md` — o que falta
- `CLAUDE.md` — instruções para agentes
- `docs/archive/` — histórico; não é instrução de trabalho (cada ADR em `docs/archive/adr/ADR-NNN.md`)

## Requisitos

- Node 22+
- pnpm 9+ (`npm i -g pnpm` se preciso)

## Instalação

```bash
cd mtg-runner
pnpm install
```

## Testes

```bash
pnpm typecheck       # tsc --noEmit na raiz, em apps/desktop e em apps/edge
pnpm test            # vitest — packages/*/test e apps/*/test
pnpm sim [seed] [n]  # bots jogando entre si, headless — ex.: pnpm sim 1 5
```

## Banco de cartas

`data/` é derivado e gitignorado. O cliente não abre o SQLite: lê bundles JSON, e a arte vem do CDN do Scryfall. O banco existe para gerar esses bundles e para popular o D1 do import online.

```bash
pnpm cards:import                    # bulk do Scryfall → data/cards.sqlite
pnpm cards:tokens                    # arte das fichas curadas
pnpm cards:script                    # instala os scripts; recusa oracle divergente ou script ilegal
pnpm cards:deck                      # bundles dos decks/*.txt
pnpm cards:deck decks/<nome>.txt     # um deck só
pnpm cards:sync-d1 --remote          # depois de um import novo, senão decklist colada falha; só manda o que mudou (--full manda tudo)
```

### Catálogo local

1. Crie `decks/<nome>.txt` (veja `decks/aragorn.txt`).
2. Rode `pnpm cards:deck decks/<nome>.txt`.
3. Reinicie `pnpm dev` para a mesa recarregar os bundles.

O exportador grava `apps/desktop/src/decks/<nome>.json` com a lista, as definições e a URL de arte. Os decks dos amigos entram no git; JPEG de carta não. Sem bundles suficientes, a mesa solo cai nos fixtures de teste.

```
// commander
1 Aragorn, King of Gondor
// deck
7 Plains
1 Sol Ring
1 Path to Exile (MH2) 15
```

- `// commander` / `// comandante` põe as linhas seguintes na zona de comando.
- `// deck` / `// main` volta para o baralho.
- Aceita `1 Grizzly Bears`, `4x Lightning Bolt` ou só o nome (quantidade 1).
- `(SET) número` escolhe a impressão. Sem anotação, sai a arte padrão do Scryfall.

No solo, a mesa sorteia os bundles pela seed. No online, cada assento escolhe um deck do catálogo ou cola uma decklist; o `Room` resolve os nomes no D1.

Carta sem script é papelão: o humano resolve com `manual.*`. Mana que a engine não enxerga entra pelo pool (`manual.addMana`).

## Rodando a mesa

```bash
cd apps/desktop
pnpm dev             # Vite no browser
pnpm build           # bundle de produção (Pages)
```

Atacantes ficam destacados no combate. Para bloquear, arraste a criatura até o atacante e confirme na barra. O campo não se reorganiza à mão.

Em **Configurações → Aviso do seu turno**, ajuste som, volume e notificação do sistema. Por padrão, o som toca só com a aba/janela em segundo plano; a notificação precisa ser ativada e permitida no navegador. O botão de teste funciona também em primeiro plano. A opção de título mostra “Seu turno” na aba até você voltar à mesa.

O aviso acontece uma vez no começo do seu turno, incluindo turnos extras, com a mesa aberta no computador. Reconectar, mudar de fase ou reproduzir turnos já vistos ao voltar a fita não repete o aviso.

## Jogando em rede

Ninguém hospeda em casa. A partida vive num Durable Object na Cloudflare (Workers Free). O Access protege o **Pages** (login com Google + whitelist de e-mails). HTTP do browser vai pelo proxy `/api/edge`; o WebSocket autentica com token de assento. O hostname do Worker fica sem Access.

**Como entrar (quem joga):** abra `https://mtg-runner.pages.dev`. O Cloudflare Access pede login: escolha **Google** e entre com a conta cujo e-mail está na lista dos quatro. Outra conta Google é barrada pelo Access antes da mesa carregar. Não existe conta no aplicativo nem PIN por e-mail. O login dura um mês; quando vence, o Access manda direto para o Google, e com o Google ainda logado no navegador a volta é um clique. Partida em andamento não cai quando o login vence: o WebSocket usa só o token de assento. Para sair antes, abra `https://mtg-runner.pages.dev/cdn-cgi/access/logout`. Dentro da mesa, quem manda na partida é o convite (token de assento), não o e-mail.

**Uma vez (quem administra a Cloudflare):**

1. `pnpm install` na raiz; primeiro deploy: `pnpm edge:deploy` (depois o CD cobre).
2. No GitHub → Settings → Secrets and variables → Actions:
   - `CLOUDFLARE_API_TOKEN` — token com *Edit Cloudflare Workers*
   - `CLOUDFLARE_ACCOUNT_ID`
   Push em `develop` faz `wrangler deploy` do edge só se mudou path relevante (`apps/edge`, `packages/{engine,ai,host}`, `apps/desktop/src/decks`, `pnpm-lock.yaml`). Deploy não derruba sala ao vivo: o cliente reconecta sozinho.
3. Access no Pages (`mtg-runner.pages.dev`): aplicação self-hosted com **Google** como único método de login (IdP Google em Zero Trust → Settings → Authentication; client OAuth criado no Google Cloud com o callback `https://<team>.cloudflareaccess.com/cdn-cgi/access/callback`) e política Allow com os e-mails dos quatro. One-time PIN desligado, Instant Auth ligado. Session Duration da aplicação e Global session timeout (Settings → Authentication) em 1 mês, o máximo do Access. O client secret do Google fica só no Zero Trust, nunca no repositório.
4. Remova Access do hostname do Worker. Cookie entre `pages.dev` e `workers.dev` quebra o SPA. `curl -sI https://<edge>/health` deve ser **200**, não 302 para `cloudflareaccess.com`.
5. Secret do proxy (Worker + Pages):
   ```bash
   pnpm --filter @mtg-runner/edge exec wrangler secret put EDGE_PROXY_SECRET
   ```
   No Pages → Settings → Environment variables (Production): `EDGE_PROXY_SECRET` com o mesmo valor. `VITE_EDGE_URL` vem de `apps/desktop/.env.production` no `vite build`. O proxy é a Pages Function em `functions/api/edge/`.
6. Redeploy do Pages depois de mudar env.
7. (Opcional) `ACCESS_TEAM_DOMAIN` + `ACCESS_AUD` (AUD da aplicação do Pages) no Worker. Com eles, o Worker valida o JWT do Access que o proxy repassa no header `Cf-Access-Jwt-Assertion` e limita `POST /rooms` (≤ 5 / 15 min) por e-mail; sem eles, por IP.

**Na mesa:** abrir o cliente publicado → Jogar online → Criar sala → escolher deck → copiar um convite → Começar. Se a conexão cair, o cliente reconecta sozinho. "Jogar sozinho" não fala com a rede.

## Homenagem do beta

Na tela inicial, **Mesa fundadora** agradece a todos os participantes, com cartões de destaque para Di, Edu e Leo e uma menção honrosa a Jean. Os vínculos com as contas ficam apenas em `apps/edge/src/betaFounders.ts`; os e-mails não entram no cliente nem nas respostas públicas. Os próximos participantes entram automaticamente durante o beta, usando o apelido do perfil ou o nome do login.

A presença vale uma vez por dia em `America/Bahia`, independentemente do aparelho, de abas abertas ou de atualizações da página. Os símbolos são permanentes: sapo para Leo, asas angelicais com pedra facetada para Di, lápide para Edu e pena para Jean. A progressão de 1, 3, 7, 15 e 30 dias não consecutivos modifica apenas a moldura: bronze, prata, ouro, ametista e lendária, com folhas, contornos, raios e coroa externa. A galeria “Lendas do beta” não aparece; cada pessoa acompanha sua própria moldura. Não há ranking nem perda por ausência. Os homenageados antigos já aparecem, sem inventar contagens de acessos anteriores. O acesso à homenagem fica no rodapé da tela inicial, com realce dourado discreto.

O Worker precisa de `ACCESS_TEAM_DOMAIN` e `ACCESS_AUD` (a configuração de JWT descrita acima) para identificar cada conta com segurança. O deploy cria o Durable Object `BetaHonors` pela migração `v3`. `BETA_TESTING_OPEN = "true"` em `apps/edge/wrangler.toml` habilita novas presenças; mudar para `"false"` e publicar congela participantes e contagens, mantendo a homenagem. Falha na contagem não impede jogar.

Esta entrega deve usar o commit **`chore: ajustes internos [skip announce]`** (inclusive no título de squash, se houver). O marcador pula o anúncio imediato e também exclui o commit de intervalos reprocessados no futuro. Não adicionar esta homenagem ao changelog ou ao anúncio de release.

## Enviar feedback

Relato da mesa vira issue no GitHub e thread no canal Forum `#relatos`. O canal de conversa dos amigos não recebe automação.

Na mesa: **⋯ → enviar feedback**. Sem `GITHUB_TOKEN` / `GITHUB_REPO` no Worker, `POST /feedback` responde 501 e o texto vai para o clipboard. Em `pnpm dev` puro, suba `pnpm edge:dev` junto.

```bash
cd apps/edge
wrangler secret put GITHUB_TOKEN
wrangler secret put GITHUB_REPO
wrangler secret put DISCORD_BOT_TOKEN
wrangler secret put DISCORD_GUILD_ID
wrangler secret put DISCORD_FORUM_CHANNEL_ID
wrangler secret put DISCORD_TAG_OPEN
```

Depois de um deploy verde em `develop`, o job `announce` posta em `#novidades` e comita `apps/desktop/public/changelog.json`. Ele chama `POST /release` direto no hostname do Worker: o proxy `/api/edge` não leva essa rota, e o Worker recusa o que chega marcado pelo proxy (`X-Mesao-Via: pages`). Nenhuma mensagem do bot menciona alguém além do relator mapeado em `DISCORD_REPORTER_IDS`. Segredos opcionais: `DISCORD_NOVIDADES_CHANNEL_ID`, `DISCORD_TAG_FIXED`, `DISCORD_REPORTER_IDS`, e `EDGE_PROXY_SECRET` também nos secrets do GitHub Actions.

`POST /release` só aceita quem manda o `RELEASE_SECRET`. O `EDGE_PROXY_SECRET` sozinho não basta, porque o Pages também o tem. Sem `RELEASE_SECRET` no Worker, a rota responde 401 e não há anúncio; o `changelog.json` continua sendo escrito. Gere um valor e grave o mesmo no Worker e nos secrets do GitHub Actions. Nunca no Pages:

```bash
node -e "console.log(require('node:crypto').randomBytes(32).toString('base64url'))"
pnpm --filter @mtg-runner/edge exec wrangler secret put RELEASE_SECRET
```

## Git flow

`develop` é staging. `main` só recebe snapshot de release. Feature branch nasce de `develop`. Rode `pnpm typecheck && pnpm test` antes do PR.

**O merge para `develop` ainda é manual.** Aguarde o job `check` do CI (typecheck + testes) e o check do Cloudflare Pages passarem no commit mais recente e então faça o merge pelo GitHub. Os jobs `edge-paths`, `deploy-edge` e `announce` são exclusivos do push em `develop`; ficarem pulados no PR é esperado. Depois do merge, o push dispara o deploy e o anúncio conforme as condições do workflow.

### Por que CI verde não faz o merge

O workflow `.github/workflows/ci.yml` valida PRs e publica pushes em `develop`; ele não contém uma etapa de merge. Na verificação de 10/11/2026, o GitHub retornou `allow_auto_merge: false`, e as APIs de proteção de branch e rulesets responderam 403 pedindo upgrade para GitHub Pro ou mudança de visibilidade. A afirmação anterior de que o merge já era automático estava incorreta.

O [auto-merge nativo do GitHub](https://docs.github.com/en/pull-requests/how-tos/merge-and-close-pull-requests/automatically-merging-a-pull-request) em repositórios privados requer GitHub Pro, Team ou Enterprise. Habilitar a opção no repositório também não agenda todos os PRs automaticamente: é preciso ativá-la em cada PR.

### Como habilitar o auto-merge nativo

1. Para manter este repositório privado, use um plano compatível com auto-merge e proteção de branch.
2. Em Settings → General → Pull Requests, habilite **Allow auto-merge**.
3. Configure a proteção de `develop` para exigir o check `check` do workflow CI e, se a publicação de preview também deve bloquear o merge, `Cloudflare Pages`. Não exija os jobs exclusivos de push. Antes de aplicar a proteção, adapte ou permita explicitamente o push do job `announce`, que hoje grava o changelog direto em `develop`; bloquear esse push quebra essa atualização.
4. Em cada PR pronto para `develop`, selecione **Enable auto-merge**, ou execute `gh pr merge <numero> --auto --merge`. Confira no PR que o agendamento ficou ativo. Conflitos, reviews e checks exigidos ainda podem bloquear o merge. PR para `main` continua sendo uma decisão de release.

Sem mudar de plano, é possível implementar uma automação própria via Actions, mas ela ainda não existe neste projeto. Ela precisa conferir os checks do commit atual e preservar o disparo do deploy: [eventos gerados pelo `GITHUB_TOKEN` normalmente não iniciam novos workflows](https://docs.github.com/en/actions/how-tos/write-workflows/choose-when-workflows-run/trigger-a-workflow). Só acrescentar um comando de merge com esse token pode deixar o CI de push, o deploy do edge e o anúncio sem executar.
