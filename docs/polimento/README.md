# Polimento da mesa manual

Plano aprovado em 2026-10-13 para deixar a mesa manual (`play: 'table'`) pronta para uma noite inteira de Commander
entre os quatro amigos, com **qualquer deck**: do catálogo, colado na sala ou montado na Oficina. O estado de cada
divisão está em [PROGRESSO.md](PROGRESSO.md); o prompt de cada sessão, em [SESSOES.md](SESSOES.md).

> Legenda de evidência: [OBS] observado na aplicação · [COD] confirmado no código · [DAN] relatado pelo Daniel ·
> [3RD] relatado por terceiros · [HIP] hipótese não validada. Os códigos O/M/C/P estão em
> [evidencias.md](evidencias.md).

## Como trabalhar

Uma sessão por divisão, sempre começando do zero. O que precisa passar de uma sessão para outra fica no repositório,
não na conversa.

1. Leia este README (só "Como trabalhar", o mapa e §1), [PROGRESSO.md](PROGRESSO.md) e o bloco da divisão em
   [SESSOES.md](SESSOES.md).
2. Leia no arquivo da etapa só o item da divisão. Abra `interface.md`, `contratos.md` e `validacao.md` apenas nas
   seções que o item cita. `evidencias.md` só quando o item citar um código O/M/C/P e o motivo importar.
3. Branch a partir de `develop`, uma por divisão.
4. Implemente só o escopo da divisão. O que sobrar do item vai para a divisão seguinte, registrado no PROGRESSO.
5. Durante o trabalho, rode só os testes afetados (`pnpm vitest run <arquivo>`). No fim:
   `pnpm typecheck && pnpm test`.
6. Divisão com UI: valide com `pnpm table:drive` ([validacao.md](validacao.md), "Ferramenta").
7. Contrato que mudou entra em `docs/CONTRACTS.md` no mesmo PR ([contratos.md](contratos.md) lista os previstos).
8. Atualize o [PROGRESSO.md](PROGRESSO.md): status, branch, PR, desvios do plano e armadilhas encontradas.
9. Se a sessão ficar longa, atualize o PROGRESSO antes de continuar.

## Mapa de arquivos e seções

Os números de seção (§) são os do plano original e valem em todos os arquivos.

| Seções | Conteúdo | Arquivo |
|---|---|---|
| Contexto, §1 | experiência desejada, decisões R1–R23 e padrões D1–D6 | este README |
| §2, Apêndice A | jornada, diagnóstico priorizado e evidências | [evidencias.md](evidencias.md) |
| §3, §4 | modelo de interação e propostas de interface (com esboços) | [interface.md](interface.md) |
| §5, etapa 0 | bloqueadores de integridade multiplayer | [etapa-0.md](etapa-0.md) |
| §5, etapa 1 | pronta para a noite | [etapa-1.md](etapa-1.md) |
| §5, etapas 2 e 3 | fluidez, clareza e acabamento | [etapa-2-3.md](etapa-2-3.md) |
| §6 | contratos e interfaces que mudam | [contratos.md](contratos.md) |
| §7, §8 | validação e critérios de pronto | [validacao.md](validacao.md) |
| — | estado das divisões | [PROGRESSO.md](PROGRESSO.md) |
| — | prompt de cada sessão | [SESSOES.md](SESSOES.md) |

## Contexto

A mesa manual entrou em 10/10/2026, e gestos, setas, ping, "olhar o topo" e o tutorial são de 10 a 13/10. O grupo
tem quatro veteranos de Commander que hoje jogam no EDHPlay. Eles falam por voz no Discord o tempo todo, jogam duas ou
mais partidas por noite e usam notebook de 13" e desktop 1080p, sempre com mouse.

O objetivo é que uma noite inteira de Commander na mesa manual seja fluida, legível e confiável, sem automatizar regras
além do que foi combinado. Isso vale para **qualquer deck**: do catálogo, colado na sala ou montado na Oficina. Nenhuma
decisão se apoia nos sete decks atuais; eles servem só como amostra de teste.

**Como investiguei:**
- docs vigentes e inventário do código (UI, engine, host e sala);
- Goldfish e tutorial no painel do app;
- mesa real de quatro assentos com o edge local (`wrangler dev --local`) e quatro contextos isolados do Chrome
  headless, em 1280×600 e 1920×960;
- pesquisa em issues do Cockatrice, feedback do Moxfield, do SpellTable e da Steam, e no material do EDHPlay;
- seis rodadas de discovery com o Daniel.

**Limitações:**
- os quatro threads do Reddit não foram lidos (as ferramentas recusam o reddit.com);
- o EDHPlay não foi jogado, porque o demo exige conta;
- ainda não houve partida real com quatro pessoas;
- aviso de turno, som e notificação não foram verificados.

## 1. Experiência desejada e decisões acordadas

**A noite que queremos:**
- Cada um abre o convite, aparece pelo apelido, escolhe o deck e joga.
- No notebook de 13" se vê o próprio campo e a mão inteiros, e as criaturas de todos os oponentes, sem rolar.
- As ações frequentes custam um gesto: arraste, tecla sobre a carta ou menu.
- O que os outros fazem fica visível de leve, sem interromper; a voz faz o resto.
- Erro se corrige com um desfazer que respeita quem foi afetado.
- Quem cai volta.
- Ninguém vê o que não deveria.
- Ao fim, a próxima partida sai em segundos, com troca de deck se alguém quiser.

| # | Decisão | Fonte |
|---|---|---|
| R1 | Público: quatro veteranos (Commander e mesa digital). Prioridade em velocidade e densidade, tutorial em segundo plano | rodada 1 |
| R2 | Aparelhos: notebook 13" e desktop ≥1080p, com mouse. Trackpad, tablet e celular fora do escopo | rodada 1–2 |
| R3 | Voz o tempo todo: sem chat na mesa; a mesa mostra e confirma | rodada 1 |
| R4 | Referência de hábito: EDHPlay | rodada 2 |
| R5 | Noite com duas ou mais partidas: próxima partida e troca de deck são parte do núcleo | rodada 2 |
| R6 | Vazamento de informação oculta pela rede é **bloqueador** | rodada 2 |
| R7 | Layout "seu campo + faixas": oponentes em faixas no topo, com criaturas e planeswalkers primeiro, terrenos resumidos e mão como número; seu campo com ~60% e a mão sempre visível; 1–4 focam um jogador | rodada 3 |
| R8 | Leem a mesa com todos visíveis juntos, focam um jogador quando precisam e leem passando o mouse | rodada 3 |
| R9 | Personalização: poucas opções no aparelho (tamanho da carta, terrenos acima ou abaixo, altura da mão); posição livre continua fora | rodada 3 |
| R10 | Nome: apelido e comandante ("Jean · Aragorn") | rodada 3 |
| R11 | Desfazer: instantâneo se ninguém agiu depois; se outros agiram, os afetados aceitam ou recusam, e qualquer recusa cancela. Botão visível, lista do que volta, eliminado não desfaz | rodada 4 |
| R12 | Grimório: uma sessão por assento, simultâneas; nada trava o Kit alheio; mudar de fase ou passar o turno não fecha sessão de ninguém | rodada 4 |
| R13 | Próxima partida volta à sala com os decks anteriores marcados; troca opcional; assento ausente fica livre | rodada 4 |
| R14 | Volta à partida: automática no mesmo navegador; em outro aparelho, o convite oferece "Voltar ao assento de X"; queda percebida em segundos | rodada 4 |
| R15 | Teclado: a tecla age na carta sob o mouse ou na seleção, com padrões próximos do EDHPlay e a tecla escrita no menu. Desde 2026-10-20 as teclas se trocam em Configurações, e macros da mesa (vários gestos, um desfazer) ficam no Kit | rodada 5 |
| R16 | Botão e tecla "Começar turno" (desvira o que pode e compra 1); nunca automático | rodada 5 |
| R17 | Fichas: sugestões do deck, recentes e formulário livre, com quantidade e controlador; fichas iguais empilham ×N | rodada 5 |
| R18 | Acompanhar os outros: contorno na cor do autor, relato agrupado e resumo ao voltar à aba | rodada 5 |
| R19 | Dano de comandante num gesto só, que tira também a vida (corrigível) | rodada 6 |
| R20 | Em 0 de vida, 21 de dano de um comandante ou 10 de veneno: aviso com botão "Sair da partida"; nada automático | rodada 6 |
| R21 | Comandante: pergunta "Voltar para a zona de comando?"; sair da zona de comando para a pilha ou o campo soma a taxa | rodada 6 |
| R22 | Ordem: pronta para a noite (etapas 0 e 1), depois partida real de quatro, depois acabamento guiado por ela | rodada 6 |
| R23 | O plano vale para qualquer deck na mesa manual (catálogo, colado, Oficina); mecânicas gerais de Commander têm caminho manual mesmo que nenhum deck atual as use | Daniel, durante o fechamento |

**Padrões que eu defini** (contestar na revisão do plano):
- D1: o novo layout vale também no modo automatizado, que usa a mesma `Table`. Docas e prompts do automatizado não
  mudam, e o modo passa por smoke test.
- D2: viewport mínimo de 1280×600. Validar também 1536×730 e 1920×960, no Chromium.
- D3: o mapa de teclas da §3.3 fica num módulo único; as letras são confirmadas com os jogadores na partida de
  validação.
- D4: as sugestões do app (fichas, tipos de marcador) vêm dos dados do Scryfall de cada carta do deck resolvido, não
  de listas feitas à mão para os decks atuais. Quando não há dado, sempre existe o caminho livre.
- D5: o marcador de enjoo de invocação some na mesa manual.
- D6: a arte de deck colado é servida só para cartas que aquele assento vê.
