# Validação e critérios de pronto

> Parte do plano de polimento da mesa manual. Índice, decisões e fluxo de trabalho em [README.md](README.md).
> Ler em itens com UI, antes do PR, e na preparação da partida real.
> Os números de seção (§) são os do plano original e valem em todos os arquivos — ver o mapa no README.

## 7. Plano de validação

### 7.1 Automatizado (em todo PR)

- `pnpm typecheck && pnpm test` verdes. Os testes novos estão nos critérios de aceite de cada item.
- Compatibilidade do automatizado: `pnpm sim 42 5`, `seatIsolation.test.ts` nos dois modos e os testes de prompt
  existentes.

### 7.2 Navegador com vários assentos (antes de cada merge das etapas 0 e 1)

Ambiente:
- Vite em `apps/desktop` (:1420);
- `pnpm --filter @mtg-runner/edge exec wrangler dev --local --port 8787`;
- quatro contextos isolados do Chrome headless (Playwright de `playwright-core`, `channel: 'chrome'`).

O painel do app não serve para isso: aba oculta não roda rAF.

Viewports: 1280×600, 1536×730 e 1920×960.

**Montagem da "mesa cheia":** cada assento busca 14–16 cartas para o campo, cria 8 fichas iguais e põe marcadores
em 5 criaturas.

**Decks de validação fora do catálogo.** São colados na sala depois de `pnpm cards:sync-d1` (local é o padrão). O
plano não depende de nenhum deck específico, e as listas ficam numa pasta de validação, fora do catálogo. Os testes de
engine usam só fixtures inventadas, como manda o `CLAUDE.md`.
- **Deck de fichas:** muitas cartas que criam fichas de tipos diferentes, para chegar a 40+ fichas.
- **Deck de mecânicas:**
  - morph, manifest, disfarce e cloak;
  - MDFC e cartas que transformam;
  - sagas e batalhas (marcadores variados);
  - efeitos de exilar virado olhando, e de buscar no grimório do oponente.
- **Deck de comandantes múltiplos:** parceiros ou antecedente.
- **Deck da Oficina:** montado na Oficina e jogado no Goldfish e na sala.

**Roteiro** (o critério de cada passo está no item correspondente):

| # | Passo | Item |
|---|---|---|
| 1 | Entrada, apelido, sala, começar, d20, mulligan | 1.3, 2.5 |
| 2 | Leitura da mesa cheia nos 3 viewports, com capturas | 1.1 |
| 3 | Turno completo: começar turno, terreno, conjurar, setas, dano de comandante, F6 | 1.5–1.8 |
| 4 | Busca simultânea em dois assentos com o ativo mudando de fase | 0.4 |
| 5 | Desfazer do M10 nas três variantes | 0.3 |
| 6 | Fechar a aba e voltar nos dois caminhos; ausência em até 5 s | 0.2 |
| 7 | Revisão de rede: DevTools/WS sem `cardId` oculto nem seed | 0.1 |
| 8 | Fim, próxima partida e troca de deck | 1.10 |
| 9 | Decks de validação: fichas sugeridas, mecânicas da §4.11, comandantes múltiplos | 1.4, 2.6 |

### 7.3 Partida real com os quatro (marco depois da etapa 1, publicado em `develop`)

- **Aparelhos reais:** pelo menos o notebook de 13" e um desktop; voz no Discord; duas partidas.
- **Primeira partida sem orientação:** cada um entra sozinho pelo convite. O Daniel anota cada "como faço X?"
  (meta: no máximo 3 na noite, nenhum sobre ação frequente).
- **Durante, o Daniel anota:**
  - correções de erro (com e sem aval) e se resolveram;
  - um teste forçado: um jogador fecha a aba no turno 3 e volta;
  - momentos em que alguém não percebeu a jogada de outro;
  - cartas ilegíveis;
  - fichas ou marcadores que não deu para representar.
- **Depois:** 10 minutos de conversa com quatro perguntas fixas:
  1. O que travou?
  2. O que demorou?
  3. O que não viu?
  4. O que quer igual ao EDHPlay?

  Os relatos viram issues pelo "Enviar feedback" (nada automatizado no chat do Discord).

### 7.4 Metas por fluxo (contagem de ações, sem medir tempo)

| Fluxo | Hoje | Meta |
|---|---|---|
| Início do turno | 2 | 1 |
| +1/+1 em 6 criaturas | 8 | ≤ 3 |
| 7 de dano de comandante (com a vida) | ~11 | 3 |
| 3 fichas que o deck cria (qualquer deck) | impossível fora das 4 fixas | ≤ 4 |
| Morph ou manifest no campo, depois virar para cima | impossível | ≤ 2 |
| Ficha livre | impossível | ≤ 6, mais a digitação |
| Ver as criaturas de todos os oponentes (13", mesa cheia) | rolar 3 painéis | 0 rolagens |
| Voltar depois de fechar a aba | impossível | ≤ 1 clique |
| Kit travado pela busca de outro | trava | nunca |
| Desfazer erro próprio imediato | Ctrl+Z sem botão | 1 ação, com prévia |

## 8. Critérios de pronto

**"Pronta para jogar"** (fim da etapa 1):
- etapas 0 e 1 em `develop`;
- §7.1 verde e o roteiro da §7.2 completo nos três viewports;
- na §7.3, as duas partidas terminam sem bloqueador, sem nenhum assento perdido por queda e sem informação oculta
  vista;
- metas da §7.4 atingidas nas linhas que pertencem às etapas 0 e 1.

**"Polimento concluído":**
- etapas 2 e 3 em `develop` e todas as metas da §7.4;
- segunda noite real com no máximo 1 "como faço X?" e nenhuma reclamação de ler a mesa ou de acompanhar os outros;
- issues da primeira noite triadas.

**Fica para depois:**
- tela de reconfigurar teclas;
- posição livre no campo;
- celular, tablet e trackpad;
- desfazer além do turno, replay e log persistido (ROADMAP itens 3 e 4);
- regra das lendas automática;
- semântica de cópia de regras (CR 707; a pilha com texto cobre o registro manual);
- espectadores;
- chat ou reações na mesa.

Nenhum item fica de fora por não aparecer nos decks atuais: o critério é a necessidade de qualquer mesa de Commander.

---

## Ferramenta: `pnpm table:drive`

Mesa de quatro assentos em Chrome headless, um contexto isolado por assento. O painel de navegador do app não serve:
aba oculta para o `requestAnimationFrame` e os botões do pré-jogo nunca habilitam.

Preparação (três terminais):

```bash
pnpm --filter @mtg-runner/desktop dev
pnpm edge:dev
pnpm table:drive serve --w 1280 --h 600
```

- `playwright-core` não é dependência do projeto, para não mexer no lockfile. Na primeira vez rode
  `npx -y playwright-core@1.63 --version`, ou aponte `PLAYWRIGHT_CORE` para o `index.mjs` dele. O Chrome precisa
  estar instalado.
- Para decks colados fora do catálogo, popule o D1 local antes: `pnpm cards:sync-d1` (sem `--remote`).

Uso típico, num quarto terminal:

```bash
pnpm table:drive setup
pnpm table:drive crowd --n 14
pnpm table:drive state
pnpm table:drive shot 1 mesa-cheia
```

- `setup` cria a sala pela interface, escolhe decks distintos (ou `--decks "A,B,C,D"` pelo nome do comandante),
  começa, rola o d20 e mantém as mãos. `--names "Jean,Ana,…"` dá um apelido a cada assento. `--rule random` usa o
  sorteio, escolhido pelo último assento (o 0 começa a partida e o resultado diz se viu a troca).
- Com outra mesa de pé (Vite :1420, edge :8787, driver :9333), suba a sua em outras portas:
  `VITE_EDGE_URL=http://127.0.0.1:<edge> npx vite --port <vite>` em `apps/desktop`, e `TABLE_URL` e
  `TABLE_DRIVE_PORT` no `serve` e em cada comando.
- `crowd` faz cada assento buscar N cartas para o campo, um de cada vez.
- `cards <assento>` lista suas cartas com coordenadas para `click`, `drag` e `hover`.
- `eval <assento> <arquivo.js>` roda um trecho (corpo de função async) na página do assento.
- `viewport all 1920 960` troca o tamanho de todos; `tab <assento> [url]` fecha a aba e abre outra no mesmo navegador
  (o `localStorage` fica); `close <assento>` fecha o navegador inteiro do assento; `add` abre um contexto novo
  (outro aparelho); `stop` encerra.
- Num navegador novo, o modal de novidades e o de boas-vindas cobrem o lobby: rode o mesmo `dismiss` do `setup`
  (botões "entendi" e "Pular") num `eval` antes de clicar.
- `window.confirm` (Eliminar, reiniciar online) precisa ser sobrescrito antes, com um `eval`.
