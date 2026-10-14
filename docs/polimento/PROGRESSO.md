# Progresso do polimento da mesa manual

Uma linha por divisão; cada divisão é uma sessão (prompt em [SESSOES.md](SESSOES.md)). Atualize ao terminar a
sessão: status, branch, PR, e nas notas os desvios do plano e as armadilhas que a próxima sessão precisa saber.

Status: `pendente` · `em curso` · `em PR` · `feito` · `adiado`. Esforço do modelo sugerido: alto, médio ou baixo.

## Infra

| Div. | O quê | Depende de | Esforço | Status | Branch / PR | Notas |
|---|---|---|---|---|---|---|
| S0 | Plano em `docs/polimento/`, `PROGRESSO.md`, `SESSOES.md`, `pnpm table:drive` | — | — | em PR | `docs/plano-polimento` / #81 | `table:drive` verificado: `setup` e `crowd` com 4 assentos em 1280×600 (2026-10-14). Divisões que dependem de S0 só começam depois do merge, para a branch nascer do develop já com o plano e o `table:drive`. |

## Etapa 0 — Bloqueadores ([etapa-0.md](etapa-0.md))

| Div. | O quê | Depende de | Esforço | Status | Branch / PR | Notas |
|---|---|---|---|---|---|---|
| 0.1a | Eventos projetados por assento; seed fora do cliente | S0 | alto | pendente | | |
| 0.1b | "Você só age sobre o que vê"; `POST /rooms` sem tokens; `/art` filtrado | 0.1a | alto | pendente | | |
| 0.2 | Volta à partida e presença | S0 | alto | pendente | | |
| 0.3a | Desfazer com aval: protocolo e host | S0 | alto | pendente | | |
| 0.3b | Anel de desfazer persistido no DO | 0.3a | alto | pendente | | |
| 0.3c | UI do desfazer (botão, pedido, banner) | 0.3a | médio | pendente | | |
| 0.4 | Grimório por assento | S0 | alto | pendente | | |
| 0.5a | Correções de base na UI | S0 | médio | pendente | | |
| 0.5b | Correções de base na engine e no host | S0 | médio | pendente | | |

## Etapa 1 — Pronta para a noite ([etapa-1.md](etapa-1.md))

| Div. | O quê | Depende de | Esforço | Status | Branch / PR | Notas |
|---|---|---|---|---|---|---|
| 1.1a | Faixas dos oponentes | S0 | alto | pendente | | pode correr em paralelo à etapa 0 |
| 1.1b | Seu campo, mão sempre visível, docas fora da mão, painel lateral estreito | 1.1a | alto | pendente | | |
| 1.1c | Foco 1–4/0 e regra de excesso "+N" | 1.1b | médio | pendente | | |
| 1.2 | Personalização (tamanho, terrenos, altura da mão) | 1.1b | médio | pendente | | |
| 1.3 | Apelido e sala sincronizada | 0.2 | médio | pendente | | |
| 1.4a | Pipeline de fichas para qualquer deck (`all_parts`, D1, resolvedor) | S0 | alto | pendente | | |
| 1.4b | Janela de fichas (deck, recentes, livre) | 1.4a, 0.5b | médio | pendente | | |
| 1.4c | Pilhas ×N de fichas iguais no campo | 1.1b | médio | pendente | | fecha o aceite de pilhas do 1.1 |
| 1.5 | Teclado sobre a carta | 1.1c, 1.2 | médio | pendente | | |
| 1.6 | Começar turno | S0 | baixo | pendente | | |
| 1.7 | Dano de comandante num gesto | S0 | baixo | pendente | | |
| 1.8 | Aviso de perigo | S0 | baixo | pendente | | |
| 1.9 | Comandante: aviso de volta e taxa | S0 | médio | pendente | | |
| 1.10 | Próxima partida pela sala | 1.3 | médio | pendente | | |
| V1 | Partida real com os quatro ([validacao.md](validacao.md) §7.3) | etapas 0 e 1 | — | pendente | | resultado reordena a etapa 2 |

## Etapa 2 — Fluidez e clareza ([etapa-2-3.md](etapa-2-3.md))

| Div. | O quê | Depende de | Esforço | Status | Branch / PR | Notas |
|---|---|---|---|---|---|---|
| 2.1 | Acompanhar os outros (contorno, relato agrupado, resumo) | 1.1c | médio | pendente | | |
| 2.2 | Menus, marcadores, P/T, lote e Esc | 1.5 | médio | pendente | | |
| 2.3 | Vocabulário, ajuda e tutorial | 1.5 | baixo | pendente | | |
| 2.4 | Arte indisponível | S0 | baixo | pendente | | |
| 2.5 | Entrada online enxuta | 1.3 | baixo | pendente | | |
| 2.6a | Virada para baixo no campo | 0.1b | alto | pendente | | sobe para a etapa 1 se um deck da V1 precisar |
| 2.6b | Outra face ao entrar; revelar a um jogador; exilador vê | 0.1b | médio | pendente | | idem |
| 2.6c | Grimório alheio | 0.4 | alto | pendente | | idem |
| 2.6d | Pilha com texto | S0 | médio | pendente | | |
| 2.6e | Dados dN e marcador de jogador genérico | 0.5b | baixo | pendente | | |

## Etapa 3 — Acabamento

| Div. | O quê | Depende de | Esforço | Status | Branch / PR | Notas |
|---|---|---|---|---|---|---|
| 3.x | Itens triados da V1 (issues), caixa de tempo de 1 semana | V1 | — | pendente | | uma linha por item, criada na triagem |
