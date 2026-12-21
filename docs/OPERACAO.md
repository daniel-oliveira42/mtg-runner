# Operação do Mesão

Os comandos partem da raiz do repositório. Para jogar com o catálogo incluído, siga o [início rápido](../README.md#executar-localmente).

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

O exportador grava `apps/desktop/src/decks/<nome>.json` com a lista, as definições e a URL de arte. Os decks do catálogo entram no Git; JPEG de carta não. Sem bundles suficientes, a mesa solo cai nos fixtures de teste.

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

## Controles da mesa

Atacantes ficam destacados no combate. Para bloquear, arraste a criatura até o atacante e confirme na barra. O campo não se reorganiza à mão.

Em **Configurações → Aviso do seu turno**, ajuste som, volume e notificação do sistema. Por padrão, o som toca só com a aba/janela em segundo plano; a notificação precisa ser ativada e permitida no navegador. O botão de teste funciona também em primeiro plano. A opção de título mostra “Seu turno” na aba até você voltar à mesa.

O aviso acontece uma vez no começo do seu turno, incluindo turnos extras, com a mesa aberta no computador. Reconectar, mudar de fase ou reproduzir turnos já vistos ao voltar a fita não repete o aviso.

## Multiplayer local

Em dois terminais, rode `pnpm dev` e `pnpm edge:dev`. Em **Jogar online**, crie uma sala com um deck do catálogo. Abra o convite em outro perfil de navegador para ocupar um segundo assento. O modo manual exige ao menos duas pessoas. O modo automatizado pode preencher assentos vazios com bots.

O Vite encaminha o HTTP de `/api/edge` ao Wrangler local. O WebSocket usa o endereço do Worker. A importação de listas coladas precisa também do catálogo em D1 local. Depois de preparar o SQLite com os comandos acima, rode `pnpm cards:sync-d1`.

## Publicação na Cloudflare

O Pages compila `pnpm build` e serve `apps/desktop/dist`. A Pages Function encaminha o HTTP ao Worker. Os arquivos na raiz e em `apps/desktop/functions` expõem o mesmo handler nos dois contextos de build.

1. Para uma instalação própria, configure a origem do Worker em `wrangler.toml`, `apps/desktop/wrangler.toml` e `apps/desktop/.env.production`. Ajuste também os domínios de `CORS_ORIGINS` no Worker. Crie o D1 e use o identificador dele em `apps/edge/wrangler.toml`. As migrações nesse arquivo criam os Durable Objects.
2. Proteja o site Pages com Cloudflare Access, um provedor de identidade e a lista de participantes. O hostname do Worker recebe diretamente o WebSocket autenticado pelo token de assento. No beta, o provedor é o Google.
3. Configure o mesmo `EDGE_PROXY_SECRET` no Pages e no Worker. No Worker, `ACCESS_TEAM_DOMAIN` e `ACCESS_AUD` habilitam a validação do JWT do Access e a identificação por e-mail. Sem essa configuração, o limite de criação de salas usa o IP e a homenagem autenticada fica indisponível.
4. Para a homenagem do beta, defina **antes do deploy** o secret `BETA_FOUNDER_ACCOUNTS` no Worker. O valor é um objeto JSON que associa cada SHA-256 hexadecimal do e-mail normalizado (`trim().toLowerCase()`, UTF-8) ao respectivo ID em [BETA_TRIBUTES](../shared/betaHonors.ts). Na instalação existente, use os mesmos quatro vínculos para preservar as contagens. Se a configuração faltar ou estiver incompleta, a rota responde 503 antes de escrever. `BETA_TESTING_OPEN=false` congela novas presenças.
5. No GitHub Actions, configure `CLOUDFLARE_API_TOKEN` e `CLOUDFLARE_ACCOUNT_ID` para publicar o Worker. O primeiro deploy pode ser feito com `pnpm edge:deploy`. Para habilitar listas coladas em produção, popule o D1 com `pnpm cards:sync-d1 --remote`.

Para cadastrar um secret interativamente, use `pnpm --filter @mtg-runner/edge exec wrangler secret put NOME`. Valores com prefixo `VITE_` são incorporados ao JavaScript entregue ao navegador. As credenciais de serviço pertencem ao Worker ou ao Pages. Sem `EDGE_URL` no Pages, o proxy responde 503. Domínios próprios também encaminham o HTTP por `/api/edge`.

`pnpm cf:proxy-secrets` aplica o mesmo valor ao Worker e ao Pages. Para reaplicar o segredo do ambiente ou manter o CI sincronizado, forneça `EDGE_PROXY_SECRET` no ambiente do processo. Quando ele está ausente, o comando gera um valor novo. `PAGES_PROJECT` seleciona o projeto Pages (padrão `mtg-runner`).

## Feedback e releases

No beta aberto, o formulário entrega o resumo e o diagnóstico a `#triagem`, canal privado da equipe. O jogador recebe um protocolo para informar à equipe se precisar acompanhar o caso. A equipe revisa o conteúdo e registra uma issue ou postagem pública quando fizer sentido, depois de retirar dados pessoais e detalhes de partida que não precisam ser divulgados. Para feedback legado já espelhado, a integração de release continua usando o vínculo registrado na issue original.

Sem `DISCORD_TRIAGE_CHANNEL_ID`, vale o fluxo legado. O formulário abre uma issue em `GITHUB_REPO` e espelha o resumo no fórum. Quem pode ler o repositório pode ler essas issues.

| Destino | Configuração |
| --- | --- |
| Worker → triagem privada | `DISCORD_TRIAGE_CHANNEL_ID` e `DISCORD_BOT_TOKEN`. O bot precisa ver o canal, enviar mensagens e anexar arquivos. Mantenha esses acessos no canal privado da equipe. |
| Worker → GitHub Issues | `GITHUB_TOKEN` com permissão de escrita em issues do repositório de destino e `GITHUB_REPO` no formato `owner/repo`. Sem esses valores, a interface oferece o relato para cópia. |
| Worker → fórum do Discord | `DISCORD_BOT_TOKEN`, `DISCORD_GUILD_ID`, `DISCORD_FORUM_CHANNEL_ID` e `DISCORD_TAG_OPEN`. Para avisos de correção, `DISCORD_NOVIDADES_CHANNEL_ID`, `DISCORD_TAG_FIXED` e `DISCORD_REPORTER_IDS`. |
| CI → anúncio | `EDGE_PROXY_SECRET` e `RELEASE_SECRET` no Actions. O Worker recebe os dois. O Pages recebe apenas o primeiro. O CI chama `POST /release` no Worker indicado pela variável de repositório `EDGE_URL` ou, na ausência dela, por `apps/desktop/.env.production`. |

## Abertura do beta

1. Publique Pages e Worker com o fluxo de triagem. Configure `DISCORD_TRIAGE_CHANNEL_ID` e confirme que membros sem cargo da equipe não veem o canal. Envie um relato identificado como teste pelo app. O app deve exibir o protocolo, o canal privado deve receber a descrição e o anexo, e o teste não deve aparecer no fórum nem no GitHub.
2. Confira os limites do plano do Access e valide o tráfego em um ambiente de teste com várias mesas simultâneas. Crie pods distintos, abra a sala por convite, jogue turnos, importe decks e simule uma reconexão. Observe latência e erros do Worker, uso de Durable Objects e D1 e respostas 429 nos limites. O Worker permite 5 salas por conta em 15 minutos e 60 no total na mesma janela. Por e-mail verificado ou IP, a triagem aceita 3 relatos em 10 minutos, com teto de 30 por hora para todos. Os logs do Worker amostram eventos estruturados e desativam o registro automático de invocações.
3. No Access do Pages, preserve o login Google e troque a lista de endereços por uma regra que aceite o provedor Google. Mantenha a validação de identidade e a audiência do Access no Worker. Teste com uma conta Google que não participava do beta e com uma janela sem sessão. Verifique criação de sala, convite, reconexão e triagem. Se algum fluxo falhar, restaure a política anterior antes da divulgação.

## Fluxo de entrega

Trabalhe em uma branch criada a partir de `develop`. O PR verifica os tipos, executa os testes e empacota tanto o cliente Vite quanto o Worker. Para reproduzir o empacotamento do Worker localmente, rode `pnpm edge:check`. O merge para `develop` é manual após o job `check` e o preview do Pages. `main` recebe snapshots de release.

Em pushes para `develop`, o Pages publica o cliente e o Actions compara os arquivos alterados com o último push bem-sucedido para decidir se publica o Worker. O job de anúncio atualiza `apps/desktop/public/changelog.json` e usa as integrações configuradas. Ao definir proteção de branch, considere a escrita desse job em `develop`. Os filtros e permissões estão no [workflow de CI](../.github/workflows/ci.yml).
