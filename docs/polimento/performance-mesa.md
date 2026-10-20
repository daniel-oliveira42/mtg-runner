# Performance de runtime da mesa — 19/10/2026

Implementado em `perf/mesa-fluidez`, sem commit ou PR. Este trabalho não implementa itens 2.1–2.6.
Engine, host, protocolo, pacing e CONTRACTS permanecem iguais.

## Mudanças

1. Coordenadas do gesto ficam num store local, assinado pelos overlays. A mesa observa somente início/fim e
   mudanças semânticas do drop. Movimentos acumulam no máximo um rAF; soltar/clicar recalcula a posição final
   imediatamente. Cancelamento e teardown removem o frame pendente e os listeners.
2. Setas medem geometria por invalidação: resize, scroll, mudanças de estrutura/classes e transforms do Motion.
   Há amostragem contínua apenas durante um gesto ativo. Cada passagem compartilha retângulos e estilos de
   ancestrais; todos os observers e frames são encerrados no cleanup.
3. No drain, uma comparação estrutural completa pode reutilizar a view já pintada. Diferenças em qualquer campo,
   incluindo pending/timing, continuam adotando a view final. Eventos, consumo do relato, flush e rewind são mantidos.
4. Memoização rasa somente nas entradas Battlefield, BattlefieldField e Hand, com callbacks estáveis na Table.
   Seleção, interação, view, settings/idioma e separação de pilhas continuam invalidando os componentes apropriados.

## Método e evidências

Chrome headless pelo `pnpm table:drive`, quatro contextos isolados, edge local. A versão develop foi servida e
compilada com os arquivos originais carregados em memória, sem sobrescrever a branch. Scripts de coleta ficaram
no diretório temporário do sistema, fora do repositório. Nenhuma dependência ou lockfile mudou.

Contadores React foram instalados antes do carregamento: commits, componentes executados e desmontagens.
Leituras de DOM foram contadas envolvendo getBoundingClientRect, getComputedStyle e elementsFromPoint.
Em produção, nomes minificados não foram usados para contar renders. Intervalos de frames vieram de rAF;
Event Timing registrou eventos com duração mínima de 16 ms, incluindo o próximo paint do evento. Essa duração
não mede a ida e volta ao host nem o tempo até a projeção autoritativa aparecer.

### Desenvolvimento: isolamento dos custos

Mesa com 14 permanentes por assento e 63 cartas com data-object-id no DOM. Cinco arrastes cancelados de 60
passos por variante, na mesma máquina. Medianas das contagens:

| Por arraste | develop | Só item 1 | Quatro itens |
|---|---:|---:|---:|
| Renders da Table | 58 | 4 | 4 |
| Renders de CardBox | 3.770 | 260 | 8 |
| Leituras de retângulo | 10.209 | 705 | 201 |

Na versão final, campo e mão não renderizaram durante esses arrastes; os renders restantes de carta eram do
inspector. Nenhuma CardBox desmontou. Uma tecla de virar, com view final idêntica, renderizou os quatro campos
e a mão uma vez, sem repetir essa passagem no drain.

Oito setas estáticas produziram anteriormente 16.468 leituras de retângulo e 24.344 consultas de estilo em dois
segundos. Na versão alterada, ambas ficaram em zero após estabilizar, nos quatro viewports de validação.

### Produção: mesa cheia e limites dos tempos

Cinco amostras por gesto, com quatro assentos conectados, fontes/imagens carregadas, quatro passagens de turno
e um exercício de cada gesto antes da coleta, em ambos os builds. Cenário: 14 permanentes mais oito fichas por
assento, marcadores em cinco criaturas, oito setas e um Equipment de teste adicional. A tabela mostra a mediana
dos cinco p95 de intervalo entre frames, não uma promessa de FPS nem uma latência de rede.

| Gesto | Retângulos antes → depois | p95 de frame antes → depois (ms) |
|---|---:|---:|
| Arraste cancelado | 14.037 → 201 | 99,6 → 66,8 |
| Tecla T | 580 → 388 | 116,4 → 111,0 |
| Menu: abrir e fechar | 969 → 201 | 100,2 → 66,7 |
| F6 | 672 → 480 | 244,5 → 283,4 |
| Desfazer | 580 → 388 | 116,8 → 16,8 |

Os tempos variaram bastante entre rodadas. No Event Timing dessa rodada, Esc ao cancelar o arraste passou de
mediana 120 para 72 ms. Abrir menu teve cinco entradas de 24 ms antes; depois apareceu apenas uma de 16 ms.
Entradas ausentes não foram interpretadas como latência zero. T não gerou entradas de pelo menos 16 ms em nenhuma
versão. Fechar menu e F6 não demonstraram
ganho consistente. F6 permaneceu com picos: os cinco p95 variaram entre 194,9–289,1 ms antes e 211,5–288,9 ms
depois. Portanto, o aceite de trabalho evitado está demonstrado, mas a meta subjetiva de todos os gestos instantâneos
ainda precisa de validação no notebook real e profiling específico dos picos de F6; não se atribui esse custo à
engine sem nova evidência.

A comparação completa de duas views iguais de 105.414 caracteres, isolada em Node, custou mediana 0,285 ms e
p95 0,768 ms em 500 execuções após aquecimento. O ganho principal continua sendo evitar trabalho de React/DOM.

## Validação funcional

- `table:drive`: 1280×600, 1536×730, 1920×960 e 1920×1080; quatro assentos, fichas, marcadores e oito setas.
- Setas acompanharam resize, transformação de um ancestral, scroll e troca de foco próprio/oponente/mesa.
- Soltura antes do rAF chegou à mão correta; desfazer restaurou a carta. Saída da mão chegou ao campo e desfez.
- Esc, blur e pointercancel encerraram o gesto. Carta removida por outro assento durante o arraste permaneceu no
  cemitério ao soltar, sem segunda movimentação; o autor da remoção conseguiu desfazer.
- A anexou; W criou seta; Ctrl+clique selecionou duas cartas e Shift+arraste criou duas setas. Desfazer restaurou
  os estados anteriores. Trocar idioma atualizou os títulos dos campos memoizados.
- Testes novos: batching/cancelamento/soltura do ponteiro, assinaturas do store, igualdade completa de views e
  identidade/publicação da fila, incluindo lotes concorrentes, eventos silenciosos, flush e rewind.
- Build de produção e `pnpm typecheck` passaram. Suíte integral: **208 arquivos / 3.367 testes verdes** com
  `pnpm run test --maxWorkers=4 --minWorkers=1`. A primeira execução com concorrência padrão teve um timeout de
  5 s no onboarding; isoladamente esse teste passou em 366 ms. Nenhum teste, assertion ou timeout foi relaxado.
