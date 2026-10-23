# Roadmap

Mesa de Commander no browser, quatro amigos, cada um na sua máquina. Narrativa do que já saiu: `docs/archive/ROADMAP.md`.

## Já entregue

- Engine de Commander jogável: turnos, prioridade, pilha, SBA, mulligan London simultâneo, ativadas, mana de EDH (quantidade ≠ tipo, fontes computadas, X, híbrido de duas cores), gatilhos com alvo e ordem, combate multi-fase, descarte no cleanup, modais, planeswalker, primitivas de efeito, caps de loop.
- Mesa de 4 assentos, kit manual, yield no turno alheio, rewind dentro do turno corrente.
- Online: Durable Object, sala de espera, reconexão que sobrevive a deploy. LAN removida.
- Decks: bundles no cliente; import de decklist por texto no online (D1) com arte da impressão anotada; fichas com arte; sete decks dos amigos scriptados ou com atalho.
- Feedback: issue no GitHub, thread no Discord, changelog no app, 👍 do bot na thread de cada relato.
- Modo mesa (`play: 'table'`): mesa à mão no estilo EDHPlay, só humanos, escolhida no lobby; Goldfish local de um assento para testar o deck.

## Em aberto

1. **Oficina de decks (em curso).** Montar deck do zero com busca no Scryfall, curvas de mana e de cor, avisos de regra, colar lista ou copiar da caixa; salvo no navegador; jogar no Goldfish, contra bots ou na sala online. Fora da v1: escolha de impressão e sugestão de cartas.
2. **Regra das lendas e zona de comando.** Com quatro decks, lendas colidem. No automatizado o comandante ainda volta sozinho para a zona de comando; na mesa manual já não volta (a mesa pergunta ao dono, e sair da zona de comando soma a taxa). Falta a regra das lendas, e o automatizado. Exige atualizar `docs/CONTRACTS.md` (supersede o retorno automático).
3. **Undo além do turno.** O desfazer (`Host.requestRewind`) cobre o turno corrente e já sobrevive a hibernação e a deploy (o anel vai para o armazenamento do DO como patches inversos). Falta atravessar a passagem do turno.
4. **Replay pelo log de ações + seed.** Reconexão já devolve a projeção atual. Replay e recuperação se o próprio Durable Object morrer de vez ainda não existem.
5. **Mana que sobrou.** Phyrexiano/snow em custo; fonte com sacrifício ou híbrido (Lotus Petal, Treasure); quantidade computada (Cabal Coffers, Nykthos). Cada um atualiza `docs/CONTRACTS.md`. O pool flutuante já deixa o humano creditar o pip.
6. **Infra em aberto.** O que a revisão de infraestrutura deixou para decisão ou para o painel.
   - O Pages publica o cliente pela integração Git, sem esperar o CI nem o deploy do edge. Publicar pelo CI depois do `deploy-edge` exige desligar no painel o deploy automático de produção (mantendo as prévias) e um token do Actions com permissão de Pages.
   - A reconexão desiste depois de ~1 min e espera um clique em "Reconectar"; poderia seguir tentando enquanto a aba estiver visível.
   - A graça do lobby depois de um F5 é de 25 s; um celular lento que demora mais perde o assento e o deck escolhido.
   - O primeiro `pnpm cards:sync-d1` de cada máquina ainda manda a base inteira; conferir no painel do D1 se ele cabe nas 100 mil linhas escritas por dia.

## Fora do caminho

- Perfis de bot por deck, Horde, busca em fork de estado.
- CR 729 (detectar o mesmo estado repetido e atalhar N iterações).
- WebRTC, voz, conta além do Access.
- Reorganização manual do campo.
- Renomear a pasta `apps/desktop`.
