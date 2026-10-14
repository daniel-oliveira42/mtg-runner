# Etapa 0 — Bloqueadores de integridade multiplayer

> Parte do plano de polimento da mesa manual. Índice, decisões e fluxo de trabalho em [README.md](README.md).
> Ler só o item da sessão.
> Os números de seção (§) são os do plano original e valem em todos os arquivos — ver o mapa no README.

## 5. Backlog em etapas (legenda)

Esforço: P ≤ 1 dia · M 2–4 dias · G 1–2 semanas. Confiança A (alta), M (média) ou B (baixa). Cada item vira uma feature
branch a partir de `develop`, com regra nova testada em `packages/engine/test/` e `pnpm typecheck && pnpm test`
verdes antes do PR.

### Etapa 0 — Bloqueadores de integridade multiplayer

Resultado esperado: a partida de quatro é correta, privada e recuperável.

**0.1 Informação oculta** (G, M)
- Escopo:
  - Projetar os eventos por assento. Em `host.ts` (passos enviados por assento, cerca da linha 587), usar um
    `projectEvent(event, state, viewer)` novo em `packages/engine/src/view.ts`, que zera `cardId` e `oldObjectId` de
    `cardMoved` quando a carta é oculta ao assento na origem e no destino. Vale para compra, busca, mulligan, topo,
    fundo e exílio virado.
  - O cliente usa `objectId` como `layoutId` nesses casos (`useTable.ts:289-296`).
  - Remover a seed de `POST /rooms`, `/init`, do payload da sala e do evento `gameStarted`, e de `format.ts:85`.
  - Seed de reinício com 32 bits criptográficos (`room.ts:682`).
  - Regra no `engine.ts`: uma `manual.*` sobre objeto oculto ao autor é recusada (`reveal`, `copyToken`, `moveCard`,
    `setCounters`…), exceto quando é o dono sobre a própria mão ou o próprio exílio virado.
  - `POST /rooms` sem tokens de assento (`index.ts:140-153`); o criador recebe o seu no claim.
  - `/rooms/:id/art` devolve só a arte de cartas visíveis ao assento e do próprio deck.
- Contratos: CONTRACTS §`project` (eventos projetados, seed nunca vai ao cliente, a regra "você só age sobre o que
  vê") e ARCHITECTURE §Rede.
- Riscos:
  - quebrar animações de movimento (layoutId);
  - o automatizado também usa eventos (o teste precisa cobrir os dois modos).
- Aceite:
  - Teste em `apps/desktop/test/seatIsolation.test.ts`, estendido a `table` e aos eventos: para os quatro assentos,
    nenhum `ViewStep.event` cita `cardId` de carta que o assento não vê. Cobre mulligan, compra, busca e exílio virado.
  - Nenhum payload ao cliente contém `seed`.
  - As `manual.*` acima, sobre objeto oculto alheio, devolvem `error` com o estado intacto (teste de engine).
  - A animação de compra continua no navegador.

**0.2 Volta à partida e presença** (M, M)
- Escopo:
  - Token do assento em `localStorage` por sala (`onlineInvite.ts:85-103`).
  - A sala aceita "voltar" a um assento ausente depois do início: gira o token e derruba o socket antigo com 4409.
    Em `room.ts`, o claim que hoje responde `'started'` passa a aceitar o assento ausente.
  - Tela do convite numa partida em andamento (§4.6).
  - `webSocketClose` propaga presença mesmo com o DO sem sinks vivos: religar os sinks antes ou transmitir por
    `ctx.getWebSockets()` (`room.ts:696-728`, `host.ts:133-146`).
  - `presence` leva `since`, para mostrar o tempo ausente.
  - No pré-jogo, assento que nunca conectou conta como ausente após 20 s (`host.ts:207`).
- Contratos: ARCHITECTURE §Rede (reconexão), o protocolo `presence` e as rotas de claim do edge.
- Riscos:
  - tomada de assento por outra pessoa (aceitável entre amigos; aviso visível);
  - corridas entre dois sockets do mesmo assento.
- Aceite:
  - Repetir o M13: fechar a aba e reabrir o convite no mesmo navegador volta à mesa sem clique.
  - Num contexto novo, um clique em "Voltar ao assento" e os outros veem o aviso.
  - Os outros veem "ausente" em até 5 s sem ninguém agir (teste de host com hibernação simulada).
  - Pré-jogo com um assento que nunca conecta não trava os outros.
  - F5 continua sem flash.

**0.3 Desfazer com aval e que sobrevive à hibernação** (G, B)
- Escopo:
  - Protocolo novo em `packages/host/src/protocol.ts`: `rewindRequest`, `rewindRespond`, `rewindPending` e
    `rewindResolved`.
  - Fluxo em `host.ts` (`rewindInner`, linhas 293-324):
    - instantâneo quando todas as entradas depois da âncora são do autor;
    - caso contrário, aval dos afetados;
    - recusa ou nova ação cancelam.
  - Recusado para eliminados, e nunca atravessa `concede`, `gameEnded` ou a passagem do turno. As mesmas permissões
    valem para reiniciar (`restartInner`).
  - Persistir o anel do turno no armazenamento do DO, com teto de entradas. Recomendação: patches inversos do Immer
    por entrada, em vez de estados inteiros. Restaurar o anel no `restore`.
  - UI da §4.5, com botão na topbar, `useShortcuts.ts:94-102` e o banner de `Table.tsx:642`.
- Contratos: CONTRACTS §`project` (anel e rewind), ADR-045 marcado como superado pelo item novo, e ROADMAP item 3
  (parcial: o anel sobrevive à hibernação, mas continua dentro do turno).
- Riscos:
  - o tamanho do snapshot no DO (`snapshotSize.test.ts`);
  - a UX do pedido pendente durante ações rápidas.
- Aceite:
  - Teste de host do M10:
    - Grist recusa e fica com 35;
    - Grist aceita e volta a 40;
    - ação nova cancela;
    - desfazer só das próprias ações sai sem pedido;
    - desfazer depois de `snapshot` → `restore` funciona;
    - eliminado recebe `error`.
  - No navegador: botão, tooltip e banner como no esboço.

**0.4 Grimório por assento** (M, M)
- Escopo:
  - Na mesa manual, as sessões vão para `GameState.open`, uma por assento, reaproveitando o mecanismo do pré-jogo.
    Em `library.ts`, `openSession` deixa de checar `pending` global.
  - `enterStep` não zera sessões na mesa manual (`turn.ts:401-410`).
  - O Kit trava só as ações de grimório do próprio assento, se houver sessão aberta (`ManualPanel.tsx:35`).
  - Chip não bloqueante na topbar.
  - A folha do próprio assento abre sem esperar a fila de animações alheias.
- Contratos: CONTRACTS §`apply` (exceção de `pending` na mesa manual → `open` por assento).
- Riscos:
  - `reissueTablePending` (`engine.ts:1064-1083`);
  - `pending` na view do automatizado.
- Aceite:
  - Teste de engine: busca e "olhar o topo" simultâneos em dois assentos concluem.
  - `setStep` e `passTurn` com sessão alheia aberta não a fecham.
  - Repetir o M9: o Kit do ativo continua usável e a folha abre em até 1 s.

**0.5 Correções de base** (M, A). Um teste ou uma verificação por item:
- Enjoo de invocação não aparece na mesa manual (D5; `CardBox.tsx:229`).
- "Ações" com uma carta abre o menu da carta (`BatchMenu.tsx:79-81`).
- Duplo clique não vira e desvira.
- Diálogo não engole as teclas da mesa (`Dialog.tsx:44`).
- Marquee só nasce em área vazia do campo e clique em controle da barra não limpa a seleção
  (`useMarqueeSelect.ts:12-19`).
- Contadores de jogador e de mana por delta (`manual.adjustPlayerCounter`; teste de host com dois cliques
  simultâneos que somam).
- Ficha identificada pela spec inteira (`cards.ts:155-160`, `ctx.ts:602`).
- Controle emprestado volta ao dono quando quem controla sai (`turn.ts:957-986`).
- Erro de ação vai só para quem agiu (`host.ts:581`).
- Reiniciar no Goldfish pede confirmação.
- "Atalhar loop", "God view" e as teclas H, E, B e R ficam escondidos na mesa manual (`Controls.tsx:283-318`,
  `useShortcuts.ts`).
