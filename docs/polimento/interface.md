# Modelo de interação e propostas de interface

> Parte do plano de polimento da mesa manual. Índice, decisões e fluxo de trabalho em [README.md](README.md).
> Ler em itens que mexem em gesto, tecla, menu, layout ou tela.
> Os números de seção (§) são os do plano original e valem em todos os arquivos — ver o mapa no README.

## 3. Modelo de interação

### 3.1 Princípios

1. Toda ação frequente tem três caminhos equivalentes: arrastar, tecla sobre a carta e menu (com a tecla escrita).
2. Você só age sobre o que vê. O dono pode agir sobre as próprias cartas ocultas.
3. Atalhos compõem ações manuais e viram uma linha no relato; nada aplica regra sozinho.
4. Erros se corrigem com o desfazer. Confirmação fica só para o que mexe na mesa toda (conceder, próxima partida).
5. Nada cobre a sua mão. Docas e avisos flutuam no canto superior direito do seu campo.

### 3.2 Gestos

| Gesto | Efeito |
|---|---|
| Clique em permanente seu | vira ou desvira; um segundo clique dentro de 300 ms é ignorado (acaba o virar+desvirar do duplo clique) |
| Clique em carta alheia | mostra no inspetor |
| Botão direito | menu da carta. Numa carta de uma seleção de 2 ou mais, abre o menu de lote com "Só esta carta" |
| Botão do meio | ping (mantém) |
| Hover / Alt | inspetor / ampliar (mantém) |
| Arrastar | mover, com a doca de destinos no topo (mantém). Equipamento sobre criatura anexa |
| Arrastar com o botão direito, Shift+arrastar ou W sobre a carta | seta de ataque ou bloqueio (W: clicar no alvo depois; clique direito sem arrastar abre o menu) |
| Marquee | só começa em área vazia do campo; nunca na mão, na barra ou nas docas |
| Ctrl/Cmd+clique | alterna a carta na seleção |
| Esc | sobe uma escada: gesto em curso → menu/popover → folha ou diálogo (folhas de grimório **minimizam**, nunca descartam escolhas) → seleção → foco de jogador |

### 3.3 Teclado (mapa padrão, módulo único; vale só na mesa manual, e o automatizado mantém o mapa atual)

O mapa abaixo é o padrão. Cada jogador troca as teclas em Configurações → "Teclas da mesa", que fica só no navegador dele (exporta e importa em JSON). Ficam fixas: Esc, Enter, ? / F1, Ctrl+Z, os números e = / −. Alt fica para ampliar, e as teclas com Ctrl que o navegador usa são recusadas. Tecla de outra ação pede "Trocar" antes de mudar.

**Sobre a carta sob o mouse, ou sobre a seleção se a carta faz parte dela:**

| Tecla | Ação | Tecla | Ação |
|---|---|---|---|
| T | virar/desvirar | K | pilha |
| H | mão | F | transformar |
| G | cemitério | A | anexar a… |
| E | exílio | W | seta |
| L | topo do grimório | J | marcadores… |
| B | fundo do grimório | + / _ | +1/+1 / −1/−1 |
| X | criar cópia (ficha) | R | revelar (mão ou exílio virado) |

**Globais:**

| Tecla | Ação |
|---|---|
| F6 | passar o turno |
| U | começar o turno |
| D | comprar 1 |
| N | nova ficha |
| Z | Kit |
| Ctrl+Z | desfazer |
| Ctrl+A | seleciona o seu campo |
| 1 | seu campo em foco |
| 2–4 | oponentes, em ordem visual |
| 0 | mesa inteira |
| = / − | tamanho da carta |
| Shift+G / Shift+E | seu cemitério / exílio (substituem C/X) |
| Shift+F | pular animações (substitui F) |
| ? / F1 | ajuda |
| Enter | confirma |

**Regras:**
- as teclas não disparam com foco em campo de texto;
- diálogo aberto não engole as teclas da mesa;
- Z, ? e Esc fecham o que abriram;
- H, E/B/R e Espaço do automatizado não existem na mesa manual.

**Macros da mesa:** uma tecla, ou um botão no Kit, manda vários gestos da mesa (fichas, vida, drenar, comprar, moer, olhar o topo, embaralhar, desvirar tudo, dado, marcador de jogador, monarca, iniciativa) como uma `manual.sequence`: um Ctrl+Z desfaz a macro inteira, e o relato abre com "X usa a macro Y". Nada age sobre uma carta, e nada aplica regra sozinho. Cria-se no Kit ("Nova macro…") ou na janela de fichas ("Guardar como macro", que já leva a ficha e a quantidade).

### 3.4 Seleção e lote

- Ctrl+A seleciona o seu campo. "Ações" com uma carta abre o menu da carta.
- O lote tem os mesmos itens do menu individual onde fizer sentido: inclui "Pilha" e cópia de não-criaturas.
- O lote usa `manual.moveCards`, com a mesma ordem e o mesmo aviso de falha parcial do arraste.
- Cartas que saem do campo saem da seleção (mantém).

### 3.5 Menu da carta no campo (frequente primeiro)

Ordem dos itens:
1. Atalhos da carta.
2. Virar (T).
3. Marcadores (J): steppers em linha e "Outro marcador…". As sugestões juntam uma lista fixa de tipos comuns (+1/+1,
   −1/−1, lealdade, carga, saga/lore, tempo, atordoamento, escudo, óleo, missão, nível, defesa) com os tipos que o
   oracle das cartas do seu deck cita. Sempre há texto livre.
4. Mudar P/T…: +X/+Y, "até o fim do turno" ligado por padrão, e uma lista de modificadores ativos com remover.
5. Mover para ▸ (H, G, E, L, B, K, exílio virado, zona de comando, **campo virada para baixo**).
6. Virar para cima / Virar para baixo (só no campo; §4.11).
7. Criar cópia (X).
8. Anexar a (A).
9. Dar o controle a.
10. Transformar (F).
11. Não desvira.

Fora do campo, o menu tem:
- Mover para, incluindo **"Campo com a outra face"** em carta de duas faces;
- Revelar, com submenu **a todos / a um jogador…**;
- Criar cópia.

"+2/+2 até o fim do turno" sai do menu de terreno.

### 3.6 Feedback, erros e recuperação

- Ação recusada pelo host mostra o motivo só para quem agiu (hoje vai para todos).
- Avisos repetidos se fundem. Os informativos somem em 4 s; pedidos ficam até serem respondidos.
- Recuperação: desfazer (§4.5), sessão de grimório minimizada que sobrevive, volta à partida (§4.6).

## 4. Propostas de interface

### 4.1 Mesa "seu campo + faixas" (3–4 jogadores; com 2, uma faixa larga)

Orçamento em 1280×600:
- topbar: 48 px;
- faixas: cerca de 180 px;
- seu campo: cerca de 372 px (barra 40, campo cerca de 210, mão 110 px fixa);
- painel lateral: 240 px até 1440 px de largura, 300 px acima disso. Contém só o inspetor e a sua zona de comando; as
  zonas dos oponentes vão para as faixas.

```
┌ 1 TURNO  Jean·Aragorn ▸Desvirar Manut Compra Princ.1 Combate Princ.2 Final ┊ ↶ Desfazer ┊ ⚡ ? ⚙ ⋯ ┐
├─ Ana·Grist ♥38 ✋7 📚64 ⚰3 ✦1 ⚔cmd 0│0│4 ──┬─ Beto·Prosper ♥40 ✋5 … ─┬─ Caio·Giada ♥21⚠ … ─┬ INSPETOR ┐
│ [▢][▢][▢][▢ ×4][PW▢][▢][▢]            │ [▢][▢][▢]                 │ [▢][▢][▢][▢][▢]…     │          │
│ ⚙ 3  ✨ 2   ⛰ 9 (3↻) ●●●              │ ⚙ 1  ⛰ 8 (0↻)              │ ⚙ 4 ✨1 ⛰ 6 (6↻)      │  carta   │
├─────────────────────────────────────┴──────────────────────────┴──────────────────────┤  sob o  │
│ VOCÊ · Jean·Aragorn ♥40 ⚔cmd …   [Começar turno U] [Comprar 1 D]       ⧉2 setas ▤Pilha 1 │  mouse  │
│ Criaturas  [▢][▢][▢][▢][▢][▢]   PW [▢]   Outros [▢][▢][▢]                               │          │
│ Terrenos   [▢][▢][▢][▢][▢][▢][▢][▢]   (acima/abaixo: configuração)                        │ cmd zone │
│ ✋ [▭][▭][▭][▭][▭][▭][▭]   ← mão sempre inteira; nada flutua sobre ela                    │          │
└─────────────────────────────────────────────────────────────────────────────────────────┴──────────┘
```

**Faixa de oponente:**
- Barra: apelido·comandante, vida, ✋N (só o número), grimório, cemitério e exílio (clique abre), dano de comandante,
  designações e selos (ausente, perigo).
- Configurações → Campos da mesa → "Permanentes" escolhe entre dois modos; só muda a sua tela.
- **Sempre visíveis** (padrão): campo aberto, igual ao seu, ao da mesa clássica e ao do foco. Quatro seções, nesta
  ordem, só as que têm carta — "Criaturas, planeswalkers e batalhas", "Artefatos", "Encantamentos e outros" e
  "Terrenos" (o cabeçalho dos terrenos traz os pips de cor dos desvirados). Fichas iguais ×N, anexos atrás do
  hospedeiro e cartas reveladas da mão numa seção "Mão" no fim. Todas as permanentes usam a mesma escala
  (`--card-scale`, de "Tamanho das cartas"), em qualquer jogador e vista; as cartas quebram em linhas e, cheio, o
  campo rola na vertical em vez de encolher.
- **Modo reduzido**: a mesa compacta.
  - Linha 1: criaturas, planeswalkers e batalhas em mini cartas com P/T, fichas iguais ×N e cartas reveladas da mão.
    Até duas linhas; acima disso, o chip "+N" abre o foco.
  - Linha 2: chips "⚙ artefatos", "✨ encantamentos/outros" e "⛰ N (k↻) com pips de cor". O hover no chip abre um
    popover com as cartas; o hover numa carta alimenta o inspetor.

**Foco (1–4):**
- O jogador focado ocupa toda a área da mesa: só a barra, as informações visíveis da mão, as permanentes e os terrenos dele. O seu campo e as barras dos outros jogadores saem dessa vista.
- Em 1, o seu campo ocupa tudo.
- 0 ou Esc volta.
- Em Configurações → Foco da mesa, "Seguir o jogador ativo" alterna para essa vista a cada turno (inclusive para o seu campo no seu turno). Vem desligado e fica salvo no aparelho. Uma troca manual vale até o próximo turno; habilitar a opção já foca o ativo. Não altera o foco durante a preparação nem após o fim da partida.
- Reaproveita a vista focada atual (`Controls.tsx` Vista, `seatOrder.ts`, `styles.css`).

### 4.2 Barra e apelido

- Na primeira entrada online: "Como você quer aparecer na mesa?". O apelido fica guardado no aparelho e pode ser
  editado nas Configurações e na sala.
- A barra mostra "Jean · Aragorn"; o relato e os avisos usam "Jean".

### 4.3 Janela de fichas (N, Kit → "Nova ficha…", menu da carta → "Criar ficha…")

```
┌ Nova ficha ───────────────────────────────────────────── ✕ ┐
│ Do seu deck   [Soldado 1/1 ⚪] [Humano Soldado 1/1] [Tesouro] … │
│ Recentes      [Inseto 1/1 ⚫🟢] [Zumbi 2/2]                     │
│ Livre  nome [        ] P/T [ ]/[ ] cores ⚪🔵⚫🔴🟢 tipo [Criatura▾] │
│        subtipos [      ] habilidades [voar, vigilância…]       │
│ Quantidade [ 3 ]  Controlador [Você ▾]        [Criar 3  ⏎]     │
└────────────────────────────────────────────────────────────┘
```

"Do seu deck" vem das relações de ficha do Scryfall (`all_parts`) de cada carta do deck resolvido. Vale para qualquer
deck: catálogo, decklist colada na sala e deck da Oficina (os dois últimos passam pelo resolvedor do D1). Se uma carta
não tem relação conhecida, a ficha não aparece nas sugestões, e o formulário livre e as recentes continuam disponíveis.

No campo, fichas iguais (mesma spec, estado, marcadores e modificadores, sem anexo) viram "▢ ×N". Um clique vira uma;
o menu tem "Virar todas (N)" e "Separar"; Ctrl+clique seleciona a pilha inteira.

### 4.4 Começar turno, dano de comandante, perigo e comandante

- **"Começar turno" (U):**
  - Fica em destaque na sua barra quando o turno é seu e o marcador está em Desvirar.
  - Desvira tudo o que não tem "Não desvira", compra 1 e leva o marcador para Principal 1.
  - No relato vira "Jean começa o turno: desvira 6, compra 1".
- **Dano de comandante** (clique no retrato):
  - Popover `[−1] [ 7 ] [+1]  ☑ também tira vida  [Aplicar ⏎]`.
  - No relato: "Aragorn causa 7 de dano de comandante a Ana (38 → 31)".
- **Perigo** (calculado no cliente):
  - Para o próprio jogador: "Você chegou a 21 de dano de Aragorn — [Sair da partida] [Continuar]".
  - Para os outros: um selo ⚠ na barra.
  - O aviso some se o valor voltar.
- **Comandante:**
  - Quando o seu comandante vai para cemitério, exílio, mão ou grimório, aparece o aviso "Aragorn foi para o cemitério
    — mandar para a zona de comando? [Sim ⏎] [Não]". Ele não bloqueia nada.
  - Sair da zona de comando para a pilha ou o campo soma na taxa; o −/+ continua.

### 4.5 Desfazer

```
Topbar: [↶ Desfazer]  (tooltip: "Desfazer: Tainted Peak virada")   desabilitado: "Nada seu para desfazer neste turno"
Só ações suas depois da âncora → desfaz na hora; todos veem "Jean desfez: Tainted Peak virada".
Com ações de outros:
  Quem pede:  Desfazer até "Tainted Peak virada"? Também volta: • Ana: −5 de vida
              Esperando Ana…                                         [Cancelar]
  Ana:        Jean quer desfazer 2 ações (inclui sua perda de 5 de vida).   [Aceitar] [Recusar]
  Recusa de qualquer um cancela; qualquer ação nova na mesa invalida o pedido ("a mesa mudou").
```

### 4.6 Volta à partida e ausência

- **Convite numa partida em andamento:**
  - No mesmo navegador: entra direto no seu assento.
  - Em outro navegador: "Partida em andamento — [Voltar ao assento de Leo] (ausente há 2:10)". O botão pede
    confirmação, e os outros veem "Leo voltou (outro aparelho)".
- **Banner de ausência:** "Leo está ausente há 0:45 · [Passar o turno] [Eliminar]", em até 5 s após a queda.
- **Na tela de fim:** "eliminado pela mesa (ausente)", em vez de "rendeu-se".

### 4.7 Grimório por assento

- Cada um abre a própria folha.
- Os outros veem um chip "Aragorn está olhando o grimório" sem bloquear nada.
- A sua folha abre na hora, mesmo com animações alheias na fila.

### 4.8 Próxima partida

- A tela de fim troca "Jogar de novo" por "Próxima partida": todos voltam para a sala da mesma sala com os decks
  anteriores marcados.
- Cada um pode trocar de deck.
- "Começar" fica disponível quando todos os presentes têm deck.
- Assento ausente fica "vago".
- Modo e regra de quem começa ficam visíveis a todos, com "alterado por Jean".

### 4.9 Acompanhar os outros

- **Contorno na cor do autor** em carta que outro assento:
  - pôs no campo ou na pilha;
  - virou ou desvirou;
  - mudou marcador ou P/T.

  O contorno fica até você passar o mouse ou até o seu próximo turno, e mana não conta.
- **Relato agrupado:**
  - "Hearthhull compra 12 cartas";
  - "Grist busca no grimório: 16 cartas → campo [ver]";
  - sem "(manual)" e sem "carta(s)".
- **Volta à aba depois de 30 s ou mais:** o relato abre um bloco "Enquanto você estava fora" com o que cada jogador pôs
  no campo, mudanças de vida e turnos passados.
- **Ritmo:** jogada alheia da mão para o campo ou para a pilha segura pelo menos 450 ms.

### 4.10 Personalização (Configurações → "Só neste aparelho")

- Tamanho das cartas: P, M ou G, também com =/−.
- Terrenos: acima ou abaixo das outras permanentes, só no seu campo.
- Altura da mão: compacta, normal ou grande.

### 4.11 Mecânicas gerais de Commander (qualquer deck)

Cada item é um caminho manual; nenhum aplica regra.

- **Virada para baixo no campo** (morph, megamorph, manifest, disfarce, cloak):
  - Mover para o campo virada para baixo, pelo menu ou pela doca de arraste.
  - Quem controla vê a carta, com um selo "virada para baixo".
  - Os outros veem um verso com "2/2" e o selo.
  - "Virar para cima" revela a carta a todos e entra no relato.
  - Ao sair do campo, a carta é revelada a todos, como na mesa física.
- **Duas faces:** "Campo com a outra face" para MDFC e cartas que entram transformadas. "Transformar" continua no campo.
- **Revelar a um jogador:** a engine já aceita assentos específicos; a UI ganha o submenu. A revelação vale até o fim
  do turno ou até a carta mudar de zona.
- **Exílio virado por outro jogador:** quem exilou vê a carta (efeitos "exile face down; you may look at"). Hoje só o
  dono vê (`view.ts:201-205`). O dono continua vendo a própria carta.
- **Grimório alheio:** "Olhar N do topo de Ana" e "Buscar no grimório de Ana", a partir do chip de grimório na faixa
  da Ana. Usa as sessões por assento da 0.4.
  - Quem busca vê as cartas.
  - A Ana vê "Jean está olhando o seu grimório".
  - A carta tirada vai para a zona escolhida, com o dono preservado.
- **Pilha com texto:** "Pôr na pilha…" cria um item que não é carta, com texto livre e carta de origem opcional (para
  habilidade, gatilho ou cópia de mágica). Reordena e sai como os outros itens; não resolve nada.
- **Dados:** d4, d6, d8, d10, d12, d20, moeda e "dN" livre (a engine já aceita de 2 a 1000).
- **Marcador de jogador genérico:** além de veneno, energia e experiência, "Outro…" com texto livre (por exemplo rad,
  ticket). Por delta, como os de carta.
- **Comandantes múltiplos** (parceiro, antecedente): dano, taxa e o aviso da §4.4 valem por comandante.
