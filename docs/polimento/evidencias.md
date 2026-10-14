# Diagnóstico e evidências

> Parte do plano de polimento da mesa manual. Índice, decisões e fluxo de trabalho em [README.md](README.md).
> Só abrir quando um item citar um código O/M/C/P ou o motivo de uma decisão importar.
> Os números de seção (§) são os do plano original e valem em todos os arquivos — ver o mapa no README.

## 2. Jornada e diagnóstico priorizado

| Momento | Hoje (evidência) | Gravidade | Etapa |
|---|---|---|---|
| Entrar e criar sala | 3 telas até a sala; convite repetido; moldura corta em 1280×600 (M1) | baixa | 2.5 |
| Sala de espera | modo e quem começa escolhidos no cliente de quem aperta "Começar", invisíveis aos outros; nomes são comandantes (M1, M2) | média | 1.3, 1.10 |
| Quem começa e mulligan | claros e simultâneos (M3) | — | preservar |
| Ler a mesa em 13" | 1 terreno já empurra a mão para fora; o verso da mão alheia ocupa a melhor faixa; criaturas alheias exigem rolar (M4, M5) | **crítica** | 1.1 |
| Ler a mesa em 1080p | com ~15 permanentes, criaturas alheias cortadas; ordem mão → terrenos → outros → criaturas (M6) | alta | 1.1 |
| Gestos básicos | virar, arrastar e menu funcionam; marquee acidental (M7); duplo clique vira e desvira (C9) | média | 0.5, 2.2 |
| Grimório | folhas boas (O7, M9); uma sessão por mesa trava o Kit do ativo; sessão morre ao mudar de fase (M9, C3) | **crítica** | 0.4 |
| Fichas | só 4 fixas; nos decks do catálogo, 5–18 cartas por deck criam fichas sem caminho; num deck qualquer, nenhuma ficha fora das 4 | **crítica** | 1.4 |
| Mecânicas de qualquer deck | sem virar para baixo no campo (morph, manifest, disfarce, cloak); sem entrar com a outra face; revelar só "a todos"; exilador não vê o que exilou virado; sem olhar ou buscar no grimório alheio; dados só d6/d20/moeda; marcador de jogador só veneno, energia e experiência; pilha só aceita carta (C14) | alta | 2.6 |
| Marcadores e P/T | só +1/+1, −1/−1 e lealdade; "+2/+2" fixo sem como remover (C14) | alta | 2.2 |
| Combate | setas funcionam, mas Shift+arrastar está escondido (C13, P1) | média | 1.5, 2.3 |
| Vida e dano de comandante | 7 de dano ≈ 11 cliques; nada a 21 | média | 1.7, 1.8 |
| Turno | F6 funciona; início do turno custa 2 cliques; enjoo eterno (C8) | média | 1.6, 0.5 |
| Acompanhar os outros | relato repetitivo (M11); jogada alheia dura 70–320 ms (O13) | média | 2.1 |
| Corrigir erro | desfazer apaga ação alheia sem aviso; sem botão; o anel some quando o DO hiberna (M10, C4) | **crítica** | 0.3 |
| Queda e ausência | fechar a aba tira da partida; ausência só aparece na próxima ação de alguém (M13, C2, C6) | **crítica** | 0.2 |
| Informação oculta | eventos crus, seed exposta, revelar sem checar dono, tokens de assento com o criador (C1) | **bloqueador** | 0.1 |
| Fim e próxima partida | tela de fim boa; "Jogar de novo" não troca deck e inclui quem saiu (M14) | alta | 1.10 |
| Ajuda e treino | a ajuda mistura modos; o tutorial ensina gestos errados; o feedback no app funciona | baixa | 2.3 |

**Pontos fortes a preservar:**
- mulligan e d20 simultâneos;
- folhas de "olhar o topo" e de busca (destino por carta, filtro por tipo, prévia, Enter);
- Kit com Z;
- relato com nomes clicáveis;
- ping no botão do meio;
- tela de fim de partida;
- tutorial com exercícios;
- inspetor no hover e Alt para ampliar;
- concessão em dois cliques;
- envio de feedback como issue.

## Apêndice A — Evidências

### A.1 Goldfish e tutorial no painel do app (1536×864)

- O1 [OBS] Tutorial com 16 passos de exercícios reais. Durante o treino, a mesa ocupa 614 de 864 px e a mão fica
  cortada.
- O2 [OBS] "Jogar sozinho" leva ao picker onde Goldfish (manual) e Jogar (automatizado) ficam lado a lado, com "59
  automatizadas". A versão aparece como v0.0.36 no canto e v0.0.44 nas Novidades.
- O3 [OBS] Mão de abertura clara: Enter mantém, M faz mulligan.
- O4 [OBS] A barra tem vida, mão, "Desvirar tudo", "Comprar 1" e timers. A faixa de fases é só marcador. Campo por
  tipo, alinhado à esquerda.
- O5 [OBS] Menu de terreno com "+2/+2 até o fim do turno". Criatura só com marcadores +1/+1 e −1/−1. Mover para ▸ não
  tem "N-ésima do topo".
- O6 [OBS] Kit (Z): grimório, revelar a mão, 4 fichas fixas, desvirar tudo, dados, emblema, vida, veneno, energia,
  experiência, monarca e iniciativa.
- O7 [OBS] "Olhar o topo": destino por carta, reordenar, embaralhar ao confirmar. Boa.
- O8 [OBS] Desfazer só por Ctrl+Z. Reabriu a sessão do grimório. O aviso usa o texto "decisão".
- O9 [OBS] O relato usa "(manual)" e "carta(s)".
- O10 [OBS] O menu ⋯ mostra "Atalhar loop" e "God view" na mesa manual. "Voltar ao lobby" não confirma.
- O11 [OBS] Configurações sem tamanho de carta, layout ou atalhos.
- O12 [OBS] A ajuda mistura os dois modos.
- O13 [COD] `pacing.ts` só dá destaque a eventos do automatizado. Na mesa manual, a jogada alheia dura 70–320 ms.
- O14 [DAN] Issue #69 (Jean): configurar a visualização.
- O15 [COD] O modo mesa entrou em 10/10/2026.

### A.2 Quatro assentos (edge local e Chrome headless)

- M1 [OBS] Entrada em 3 telas; convite repetido; modo editável na sala por quem aperta "Começar".
- M2 [OBS] Nomes são os comandantes em tudo.
- M3 [OBS] d20 e mulligan simultâneos claros.
- M4 [OBS] Em 1280×600 e grade: versos da mão alheia dominam; a mão própria sai da tela com 1 terreno; o BatchDock
  cobre a mão.
- M5 [OBS] Em 1280×600 e Triptych: criaturas alheias só aparecem rolando cada painel.
- M6 [OBS] Em 1920×960: criaturas alheias cortadas com cerca de 15 permanentes; ordem invertida.
- M7 [OBS] Arraste em área vazia da mão vira marquee e seleciona 4 cartas.
- M8 [OBS] Arte que não carrega mostra ícone de imagem quebrada com o texto alternativo sobreposto.
- M9 [OBS] A busca de um assento trava o Kit do ativo ("Conclua a escolha atual"); a própria folha espera a fila
  (cerca de 10 s).
- M10 [OBS] O Ctrl+Z do Prosper desfez o −5 de vida do Grist.
- M11 [OBS] Relato com 12 × "compra uma carta" e 16 linhas por busca.
- M12 [OBS] Shift+arrastar desenha a seta; F6 passa o turno e limpa as setas.
- M13 [OBS] Fechar a aba e voltar pelo convite cai numa sala vazia com "Não foi possível sentar"; a ausência só
  apareceu cerca de 80 s depois, na próxima ação de alguém.
- M14 [OBS] A tela de fim é boa. Eliminado por ausência aparece como "rendeu-se". "Jogar de novo" reinicia sem passar
  pela sala e inclui o assento ausente.

### A.3 Código (✔ = conferido por mim)

- C1 ✔ Eventos crus a todos os assentos (`host.ts:588`), com `cardId` (`events.ts:44`). Seed exposta (`index.ts:140`).
  `reveal`, `copyToken` e `moveCard` sem checar visibilidade. Criador da sala com todos os tokens.
- C2 ✔ Token do assento em `sessionStorage` (`onlineInvite.ts:85`); claim recusado depois do início.
- C3 ✔ Uma sessão de grimório por mesa (`library.ts:35`); `enterStep` zera `pending` (`turn.ts:407`).
- C4 ✔ Rewind unilateral, até de eliminado, atravessa concessão; o anel fica fora do snapshot.
- C5 ✔ Reiniciar: online usa `window.confirm` só no cliente; o host aceita qualquer assento; no Goldfish reinicia sem
  confirmar.
- C6 Assento que nunca conecta trava o pré-jogo. Não há fila de saída enquanto desconectado.
- C7 Contadores de jogador e mana por valor absoluto.
- C8 ✔ Enjoo de invocação nunca é limpo na mesa manual.
- C9 "Ações" com uma carta não faz nada; duplo clique vira e desvira.
- C10 Diálogo engole as teclas; o marquee limpa a seleção nos controles da barra.
- C11 Ficha identificada por nome e P/T.
- C12 Controle emprestado não volta ao dono.
- C13 Shift+arrastar não documentado; o tutorial erra sobre mana de terreno.
- C14 Lacunas de marcadores, P/T, fichas, revelar, busca e lote.
- C15 Esc inconsistente entre folhas.
- C16 Layout 2×2; criaturas nunca empilham.
- Extra ✔: "Atalhos da carta" com ficha cobrem 0–3 cartas por deck, contra 5–18 cartas que criam ficha.
- Extra ✔: amostra dos sete decks (só como evidência; não orienta escopo por R23): nenhum usa morph nem manifest;
  tipos de marcador citados incluem charge, quest, stun, void e cell.

### A.4 Concorrentes (pesquisa de 2026-10-13; Reddit não lido)

- P1 Recurso escondido não existe (Cockatrice #5624, cor de seta).
- P2 Ação frequente no topo do menu (Cockatrice #2402; Moxfield #2693).
- P3 Marcadores em lote e pilha de fichas (Moxfield #2698 e #2705).
- P4 Log agrupado e linhas privadas marcadas (Cockatrice #743, #2663, #2048).
- P5 "Desvirar tudo" sem rastro (Cockatrice #3404).
- P6 Preferem desfazer a diálogos (Cockatrice #584).
- P7 Rewind do Untap com voto da maioria (vendor).
- P8 Estado de presença claro (Cockatrice #6982).
- P9 Dano de comandante que também tira vida (SpellTable).
- P10 Não travar quem passa o turno (Cockatrice #957).
- P11 Teclas do EDHPlay sobre a carta, 1–6 para focar jogador, =/− para tamanho (demo do vendor).
- P12 "O que mudou" com anel e piscada (Untap, Cockatrice 3.1).
