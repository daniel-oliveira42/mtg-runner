/**
 * Prosper, Tome-Bound — the friend's exile-and-Treasure deck (F6). "Exile the
 * top card, you may play it" is `exileTop` with a play permission, and "play a
 * card from exile" is a cast (or a land entering) whose object came from
 * exile. What stays with the table: replacement effects (Academy Manufactor,
 * Xorn, Dauthi Voidwalker), cascade, free casts, and every "add {R}" (there is
 * no mana pool). Modal spells are a rule (ADR-042), but Rakdos Charm, You Find
 * Some Prisoners and Jeska's Will each have a mode the algebra can't say.
 */
import type { Ability, Effect, Selector, TokenSpec } from '@mtg-runner/engine';
import type { ScriptEntry } from '../scripts';
import { TREASURE_TOKEN, draw, etb, make, manual, s, spell, token } from './shared';

const creature: Selector = { types: ['Creature'] };
const opponentTarget = { kind: 'player' as const, who: 'opponent' as const };
const exileTop = (count: number | 'x', mayPlay: 'endOfTurn' | 'yourNextTurn'): Effect => ({ op: 'exileTop', player: 'controller', count, mayPlay });
const makeTapped = (spec: TokenSpec, count: Parameters<typeof make>[1]): Effect => ({ op: 'sequence', effects: [make(spec, count), { op: 'tap', what: 'chosen' }] });
const upkeep = (effect: Effect): Ability => ({ kind: 'triggered', trigger: { on: 'beginningOfUpkeep', whose: 'you' }, effect });

const DINOSAUR = token('Dinosaur', ['R'], [3, 1], ['Dinosaur']);
const SERVO = token('Servo', [], [1, 1], ['Servo'], [], ['Artifact', 'Creature']);
const FOOD: TokenSpec = {
  ...token('Food', [], null, ['Food'], [], ['Artifact']),
  script: s([{ kind: 'activated', cost: { mana: '{2}', tap: true, sacrificeSelf: true }, effect: { op: 'gainLife', player: 'controller', amount: 3 } }]),
};
const CLUE: TokenSpec = {
  ...token('Clue', [], null, ['Clue'], [], ['Artifact']),
  script: s([{ kind: 'activated', cost: { mana: '{2}', sacrificeSelf: true }, effect: draw(1) }]),
};

export const PROSPER_SCRIPTS: Record<string, ScriptEntry> = {
  'Prosper, Tome-Bound': {
    oracleText:
      'Deathtouch\nMystic Arcanum — At the beginning of your end step, exile the top card of your library. Until the end of your next turn, you may play that card.\nPact Boon — Whenever you play a card from exile, create a Treasure token.',
    note: 'a land that enters from exile counts as played from exile even when an effect put it there',
    script: s([
      { kind: 'triggered', trigger: { on: 'endStep', whose: 'you' }, effect: exileTop(1, 'yourNextTurn') },
      { kind: 'triggered', trigger: { on: 'castSpell', which: {}, by: 'you' }, condition: { kind: 'enteredFrom', what: 'subject', zone: 'exile' }, effect: make(TREASURE_TOKEN) },
      {
        kind: 'triggered',
        trigger: { on: 'entersBattlefield', which: { types: ['Land'], controller: 'you' } },
        condition: { kind: 'enteredFrom', what: 'subject', zone: 'exile' },
        effect: make(TREASURE_TOKEN),
      },
    ]),
  },

  // --- Artifacts -----------------------------------------------------------

  'Rakdos Signet': {
    oracleText: '{1}, {T}: Add {B}{R}.',
    script: s([{ kind: 'mana', cost: { mana: '{1}', tap: true }, produces: [{ amount: 1, types: ['B'] }, { amount: 1, types: ['R'] }] }]),
  },

  "Sensei's Divining Top": {
    oracleText: '{1}: Look at the top three cards of your library, then put them back in any order.\n{T}: Draw a card, then put this artifact on top of its owner\'s library.',
    script: s([
      { kind: 'activated', cost: { mana: '{1}' }, effect: { op: 'arrange', count: 3 } },
      { kind: 'activated', cost: { tap: true }, effect: { op: 'sequence', effects: [draw(1), { op: 'move', what: 'self', to: 'library', position: 'top' }] } },
    ]),
  },

  'Talisman of Indulgence': {
    oracleText: '{T}: Add {C}.\n{T}: Add {B} or {R}. This artifact deals 1 damage to you.',
    script: s([
      { kind: 'mana', cost: { tap: true }, produces: [{ amount: 1, types: ['C'] }] },
      { kind: 'mana', cost: { tap: true }, produces: [{ amount: 1, types: ['B', 'R'] }], sideEffect: { op: 'dealDamage', amount: 1, to: 'controller' } },
    ]),
  },

  // --- Creatures -----------------------------------------------------------

  'Academy Manufactor': {
    oracleText: 'If you would create a Clue, Food, or Treasure token, instead create one of each.',
    script: s([], {
      manualText: ['Criando Pista, Comida ou Tesouro, crie um de cada (manual: use os atalhos).'],
      assists: [
        { label: 'Comida', steps: [{ do: 'createToken', token: FOOD }] },
        { label: 'Pista', steps: [{ do: 'createToken', token: CLUE }] },
        { label: 'Tesouro', steps: [{ do: 'createToken', token: TREASURE_TOKEN }] },
      ],
    }),
  },

  'Birgi, God of Storytelling': {
    oracleText:
      "Whenever you cast a spell, add {R}. Until end of turn, you don't lose this mana as steps and phases end.\nCreatures you control can boast twice during each of your turns rather than once.",
    script: s([], {
      manualText: [
        'Ao conjurar uma mágica, adicione {R} que não some entre etapas — a mesa não tem reserva de mana (manual).',
        'Vanglória duas vezes por turno (manual).',
        'Verso — Harnfel, Horn of Bounty {4}{R}: descarte um card para exilar os dois do topo e poder jogá-los neste turno (manual).',
      ],
    }),
  },

  'Bonehoard Dracosaur': {
    oracleText:
      'Flying, first strike\nAt the beginning of your upkeep, exile the top two cards of your library. You may play them this turn. If you exiled a land card this way, create a 3/1 red Dinosaur creature token. If you exiled a nonland card this way, create a Treasure token.',
    script: s([
      upkeep({
        op: 'sequence',
        effects: [
          exileTop(2, 'endOfTurn'),
          {
            op: 'conditional',
            if: { kind: 'chosenIs', selector: { types: ['Land'] } },
            // the token replaces `chosen`, so the nonland check nests inside both branches
            then: { op: 'sequence', effects: [{ op: 'conditional', if: { kind: 'chosenIs', selector: { notTypes: ['Land'] } }, then: make(TREASURE_TOKEN) }, make(DINOSAUR)] },
            else: { op: 'conditional', if: { kind: 'chosenIs', selector: { notTypes: ['Land'] } }, then: make(TREASURE_TOKEN) },
          },
        ],
      }),
    ]),
  },

  'Crime Novelist': {
    oracleText: 'Whenever you sacrifice an artifact, put a +1/+1 counter on this creature and add {R}.',
    script: s([{ kind: 'triggered', trigger: { on: 'sacrificed', which: { types: ['Artifact'], controller: 'you' } }, effect: {
      op: 'sequence', effects: [
        { op: 'addCounters', what: 'self', counter: '+1/+1', count: 1 },
        { op: 'addMana', player: 'controller', pip: 'R', amount: 1 },
      ],
    } }]),
  },

  'Dauthi Voidwalker': {
    oracleText:
      "Shadow (This creature can block or be blocked by only creatures with shadow.)\nIf a card would be put into an opponent's graveyard from anywhere, instead exile it with a void counter on it.\n{T}, Sacrifice this creature: Choose an exiled card an opponent owns with a void counter on it. You may play it this turn without paying its mana cost.",
    script: s([], {
      manualText: [
        'Sombra: só bloqueia e só é bloqueada por criaturas com sombra (manual).',
        'Cards que iriam para o cemitério de um oponente vão para o exílio com marcador de vazio (manual).',
        '{T}, sacrifique: jogue neste turno, sem pagar, um card exilado de um oponente com marcador de vazio (manual).',
      ],
    }),
  },

  'Decadent Dragon': {
    oracleText: 'Flying, trample\nWhenever this creature attacks, create a Treasure token.',
    script: s([{ kind: 'triggered', trigger: { on: 'attacks', which: 'self' }, effect: make(TREASURE_TOKEN) }], {
      manualText: ['Aventura — Expensive Taste {2}{B}: exile dois do topo de um oponente virados; você pode olhar e jogar esses cards (manual).'],
    }),
  },

  'Disciple of the Vault': {
    oracleText: 'Whenever an artifact is put into a graveyard from the battlefield, you may have target opponent lose 1 life.',
    script: s([
      {
        kind: 'triggered',
        trigger: { on: 'dies', which: { types: ['Artifact'] } },
        targets: [opponentTarget],
        effect: { op: 'optional', prompt: 'O oponente perde 1 de vida?', then: { op: 'loseLife', player: { target: 0 }, amount: 1 } },
      },
    ]),
  },

  'Dream Devourer': {
    oracleText:
      'Each nonland card in your hand without foretell has foretell. Its foretell cost is equal to its mana cost reduced by {2}. (During your turn, you may pay {2} and exile it from your hand face down. Cast it on a later turn for its foretell cost.)\nWhenever you foretell a card, this creature gets +2/+0 until end of turn.',
    script: s([], {
      manualText: ['Cards não-terreno na mão ganham prenunciar pelo custo de mana menos {2} (manual).', 'Ao prenunciar: +2/+0 até o fim do turno.'],
      assists: [{ label: '+2/+0', steps: [{ do: 'modifySelf', power: 2, untilEndOfTurn: true, note: 'prenunciou' }] }],
    }),
  },

  'Etali, Primal Storm': {
    oracleText: "Whenever Etali attacks, exile the top card of each player's library, then you may cast any number of spells from among those cards without paying their mana costs.",
    script: s([{ kind: 'triggered', trigger: { on: 'attacks', which: 'self' }, effect: { op: 'exileTop', player: 'each', count: 1 } }], {
      manualText: ['Depois: conjure quantas mágicas quiser dentre os cards exilados, sem pagar (manual).'],
    }),
  },

  'Goldspan Dragon': {
    oracleText:
      'Flying, haste\nWhenever this creature attacks or becomes the target of a spell, create a Treasure token.\nTreasures you control have "{T}, Sacrifice this artifact: Add two mana of any one color."',
    script: s([{ kind: 'triggered', trigger: { on: 'attacks', which: 'self' }, effect: make(TREASURE_TOKEN) }], {
      manualText: ['Virando alvo de uma mágica: crie um Tesouro (manual).', 'Seus Tesouros adicionam dois mana de uma cor — a mesa só paga um (manual).'],
      assists: [{ label: 'Tesouro', steps: [{ do: 'createToken', token: TREASURE_TOKEN }] }],
    }),
  },

  'Gonti, Lord of Luxury': {
    oracleText:
      "Deathtouch\nWhen Gonti enters, look at the top four cards of target opponent's library, exile one of them face down, then put the rest on the bottom of that library in a random order. You may cast that card for as long as it remains exiled, and mana of any type can be spent to cast that spell.",
    script: s([], {
      manualText: ['Ao entrar: olhe os quatro do topo de um oponente, exile um virado (você pode conjurá-lo com mana de qualquer tipo) e o resto vai para o fundo (manual).'],
    }),
  },

  'Grim Hireling': {
    oracleText:
      'Whenever one or more creatures you control deal combat damage to a player, create two Treasure tokens.\n{B}, Sacrifice X Treasures: Target creature gets -X/-X until end of turn. Activate only as a sorcery.',
    script: s([{ kind: 'triggered', trigger: { on: 'dealsCombatDamage', which: { oneOrMore: { types: ['Creature'], controller: 'you' } } }, effect: make(TREASURE_TOKEN, 2) }], {
      manualText: ['{B}, sacrifique X Tesouros: criatura alvo recebe −X/−X até o fim do turno, só como feitiço (manual).'],
    }),
  },

  'Laelia, the Blade Reforged': {
    oracleText:
      'Haste\nWhenever Laelia attacks, exile the top card of your library. You may play that card this turn.\nWhenever one or more cards are put into exile from your library and/or your graveyard, put a +1/+1 counter on Laelia.',
    note: 'counts exiles from the library by a scripted effect; cards exiled from the graveyard, or by hand, are the table\'s',
    script: s(
      [
        { kind: 'triggered', trigger: { on: 'attacks', which: 'self' }, effect: exileTop(1, 'endOfTurn') },
        { kind: 'triggered', trigger: { on: 'exiledFromLibrary', whose: 'you' }, effect: { op: 'addCounters', what: 'self', counter: '+1/+1', count: 1 } },
      ],
      { manualText: ['Cards exilados do seu cemitério também dão o marcador (manual).'] },
    ),
  },

  'Marionette Master': {
    oracleText:
      'Fabricate 3 (When this creature enters, put three +1/+1 counters on it or create three 1/1 colorless Servo artifact creature tokens.)\nWhenever an artifact you control is put into a graveyard from the battlefield, target opponent loses life equal to this creature\'s power.',
    script: s([
      etb({ op: 'optional', prompt: 'Fabricar: criar três Servos 1/1? (Não = três marcadores +1/+1)', then: make(SERVO, 3), else: { op: 'addCounters', what: 'self', counter: '+1/+1', count: 3 } }),
      { kind: 'triggered', trigger: { on: 'dies', which: { types: ['Artifact'], controller: 'you' } }, targets: [opponentTarget], effect: { op: 'loseLife', player: { target: 0 }, amount: { powerOf: 'self' } } },
    ]),
  },

  'Mayhem Devil': {
    oracleText: 'Whenever a player sacrifices a permanent, this creature deals 1 damage to any target.',
    script: s([{ kind: 'triggered', trigger: { on: 'sacrificed', which: {} }, targets: [{ kind: 'any' }], effect: { op: 'dealDamage', amount: 1, to: { target: 0 } } }]),
  },

  'Mirkwood Bats': {
    oracleText: 'Flying\nWhenever you create or sacrifice a token, each opponent loses 1 life.',
    note: 'a token only ever enters by being created, so "create" is a token entering under your control',
    script: s([
      { kind: 'triggered', trigger: { on: 'entersBattlefield', which: { token: true, controller: 'you' } }, effect: { op: 'loseLife', player: 'opponents', amount: 1 } },
      { kind: 'triggered', trigger: { on: 'sacrificed', which: { token: true, controller: 'you' } }, effect: { op: 'loseLife', player: 'opponents', amount: 1 } },
    ]),
  },

  "Nadier's Nightblade": {
    oracleText: 'Whenever a token you control leaves the battlefield, each opponent loses 1 life and you gain 1 life.',
    script: s([
      {
        kind: 'triggered',
        trigger: { on: 'leavesBattlefield', which: { token: true, controller: 'you' } },
        effect: { op: 'sequence', effects: [{ op: 'loseLife', player: 'opponents', amount: 1 }, { op: 'gainLife', player: 'controller', amount: 1 }] },
      },
    ]),
  },

  'Reckless Fireweaver': {
    oracleText: 'Whenever an artifact you control enters, this creature deals 1 damage to each opponent.',
    script: s([{ kind: 'triggered', trigger: { on: 'entersBattlefield', which: { types: ['Artifact'], controller: 'you' } }, effect: { op: 'dealDamage', amount: 1, to: 'opponents' } }]),
  },

  'Smaug, Wicked Worm': {
    oracleText:
      'Flying\nWhen Smaug enters, create X tapped Treasure tokens, where X is the number of artifacts your opponents control.\nWhenever you cast a spell, if mana from a Treasure was spent to cast it, you draw a card and lose 1 life.',
    script: s([etb(makeTapped(TREASURE_TOKEN, { count: { types: ['Artifact'], controller: 'opponent' } }))], {
      manualText: ['Conjurando uma mágica paga com mana de Tesouro: compre um card e perca 1 de vida (manual).'],
      assists: [{ label: 'comprar, −1 vida', steps: [{ do: 'draw', count: 1 }, { do: 'adjustLife', who: 'you', delta: -1 }] }],
    }),
  },

  'Storm-Kiln Artist': {
    oracleText:
      'This creature gets +1/+0 for each artifact you control.\nMagecraft — Whenever you cast or copy an instant or sorcery spell, create a Treasure token. (It\'s an artifact with "{T}, Sacrifice this token: Add one mana of any color.")',
    script: s(
      [
        { kind: 'static', applies: { isSelf: true }, plus: { count: { types: ['Artifact'], controller: 'you' } }, plusTo: 'power' },
        { kind: 'triggered', trigger: { on: 'castSpell', which: { types: ['Instant', 'Sorcery'] }, by: 'you' }, effect: make(TREASURE_TOKEN) },
      ],
      { manualText: ['Copiar uma mágica instantânea ou feitiço também cria um Tesouro (manual).'] },
    ),
  },

  'Weftstalker Ardent': {
    oracleText:
      'Whenever another creature or artifact you control enters, this creature deals 1 damage to each opponent.\nWarp {R} (You may cast this card from your hand for its warp cost. Exile this creature at the beginning of the next end step, then you may cast it from exile on a later turn.)',
    script: s(
      [{ kind: 'triggered', trigger: { on: 'entersBattlefield', which: { types: ['Creature', 'Artifact'], controller: 'you', excludeSelf: true } }, effect: { op: 'dealDamage', amount: 1, to: 'opponents' } }],
      { manualText: ['Dobra {R}: conjure da mão pelo custo de dobra; no próximo passo final vai para o exílio e pode ser conjurada de lá depois (manual).'] },
    ),
  },

  'Wild-Magic Sorcerer': {
    oracleText:
      'The first spell you cast from exile each turn has cascade. (When you cast your first spell from exile, exile cards from the top of your library until you exile a nonland card that costs less. You may cast it without paying its mana cost. Put the exiled cards on the bottom in a random order.)',
    script: s([], { manualText: ['A primeira mágica conjurada do exílio a cada turno tem cascata (manual).'] }),
  },

  Xorn: {
    oracleText: 'If you would create one or more Treasure tokens, instead create those tokens plus an additional Treasure token.',
    script: s([], {
      manualText: ['Criando Tesouros, crie um a mais (manual: use o atalho).'],
      assists: [{ label: 'Tesouro extra', steps: [{ do: 'createToken', token: TREASURE_TOKEN }] }],
    }),
  },

  // --- Enchantments --------------------------------------------------------

  "Alchemist's Talent": {
    oracleText:
      '(Gain the next level as a sorcery to add its ability.)\nWhen this Class enters, create two tapped Treasure tokens.\n{1}{R}: Level 2\nTreasures you control have "{T}, Sacrifice this artifact: Add two mana of any one color."\n{4}{R}: Level 3\nWhenever you cast a spell, if mana from a Treasure was spent to cast it, this Class deals damage equal to that spell\'s mana value to each opponent.',
    script: s([etb(makeTapped(TREASURE_TOKEN, 2))], {
      manualText: ['{1}{R}: nível 2 — Tesouros adicionam dois mana de uma cor.', '{4}{R}: nível 3 — mágica paga com Tesouro causa dano igual ao valor de mana a cada oponente (manual).'],
      assists: [{ label: 'subir de nível', steps: [{ do: 'counters', counter: 'level', delta: 1 }] }],
    }),
  },

  'Charred Foyer': {
    oracleText:
      'At the beginning of your upkeep, exile the top card of your library. You may play it this turn.\n(You may cast either half. That door unlocks on the battlefield. As a sorcery, you may pay the mana cost of a locked door to unlock it.)',
    script: s([upkeep(exileTop(1, 'endOfTurn'))], {
      manualText: ['Porta Warped Space {4}{R}{R}: uma vez por turno, pague {0} em vez do custo de uma mágica conjurada do exílio (manual).'],
      assists: [{ label: 'destrancar porta', steps: [{ do: 'counters', counter: 'unlocked', delta: 1 }] }],
    }),
    back: {
      oracleText:
        'Once each turn, you may pay {0} rather than pay the mana cost for a spell you cast from exile.\n(You may cast either half. That door unlocks on the battlefield. As a sorcery, you may pay the mana cost of a locked door to unlock it.)',
      script: s([], { manualText: ['Uma vez por turno, pague {0} em vez do custo de uma mágica conjurada do exílio (manual).'] }),
    },
  },

  'Passionate Archaeologist': {
    oracleText: 'Commander creatures you own have "Whenever you cast a spell from exile, this creature deals damage equal to that spell\'s mana value to target opponent."',
    note: 'the ability rides on the Background while a commander creature of yours is on the battlefield',
    script: s([
      {
        kind: 'triggered',
        trigger: { on: 'castSpell', which: {}, by: 'you' },
        condition: { kind: 'enteredFrom', what: 'subject', zone: 'exile' },
        targets: [opponentTarget],
        effect: {
          op: 'conditional',
          if: { kind: 'compare', left: { count: { types: ['Creature'], controller: 'you', commander: true } }, op: '>=', right: 1 },
          then: { op: 'loseLife', player: { target: 0 }, amount: { manaValueOf: 'subject' } },
        },
      },
    ]),
  },

  'Rain of Riches': {
    oracleText:
      'When this enchantment enters, create two Treasure tokens.\nThe first spell you cast each turn that mana from a Treasure was spent to cast has cascade. (When you cast the spell, exile cards from the top of your library until you exile a nonland card that costs less. You may cast it without paying its mana cost. Put the exiled cards on the bottom in a random order.)',
    script: s([etb(make(TREASURE_TOKEN, 2))], { manualText: ['A primeira mágica de cada turno paga com mana de Tesouro tem cascata (manual).'] }),
  },

  'Revel in Riches': {
    oracleText:
      'Whenever a creature an opponent controls dies, create a Treasure token. (It\'s an artifact with "{T}, Sacrifice this token: Add one mana of any color.")\nAt the beginning of your upkeep, if you control ten or more Treasures, you win the game.',
    script: s([{ kind: 'triggered', trigger: { on: 'dies', which: { types: ['Creature'], controller: 'opponent' } }, effect: make(TREASURE_TOKEN) }], {
      manualText: ['Na sua manutenção, com dez ou mais Tesouros, você vence o jogo (manual).'],
    }),
  },

  'Theater of Horrors': {
    oracleText:
      'At the beginning of your upkeep, exile the top card of your library.\nDuring your turn, if an opponent lost life this turn, you may play lands and cast spells from among cards exiled with this enchantment.\n{3}{R}: This enchantment deals 1 damage to target opponent or planeswalker.',
    script: s(
      [
        upkeep({ op: 'exileTop', player: 'controller', count: 1 }),
        { kind: 'activated', cost: { mana: '{3}{R}' }, targets: [opponentTarget], effect: { op: 'dealDamage', amount: 1, to: { target: 0 } } },
      ],
      { manualText: ['No seu turno, se um oponente perdeu vida neste turno, jogue os cards exilados com este encantamento (manual).', 'O dano também pode ir num planeswalker (manual).'] },
    ),
  },

  // --- Instants and sorceries ---------------------------------------------

  Bedevil: {
    oracleText: 'Destroy target artifact, creature, or planeswalker.',
    script: s([spell({ op: 'destroy', what: { target: 0 } }, { targets: [{ kind: 'object', selector: { types: ['Artifact', 'Creature', 'Planeswalker'] } }] })]),
  },

  'Commune with Lava': {
    oracleText: 'Exile the top X cards of your library. Until the end of your next turn, you may play those cards.',
    script: s([spell(exileTop('x', 'yourNextTurn'))]),
  },

  'Delayed Blast Fireball': {
    oracleText:
      'Delayed Blast Fireball deals 2 damage to each opponent and each creature they control. If this spell was cast from exile, it deals 5 damage to each opponent and each creature they control instead.\nForetell {4}{R}{R} (During your turn, you may pay {2} and exile this card from your hand face down. Cast it on a later turn for its foretell cost.)',
    script: s(
      [
        spell(
          (() => {
            const blast = (n: number): Effect => ({
              op: 'sequence',
              effects: [
                { op: 'dealDamage', amount: n, to: 'opponents' },
                { op: 'dealDamage', amount: n, to: { each: { types: ['Creature'], controller: 'opponent' } } },
              ],
            });
            return { op: 'conditional', if: { kind: 'enteredFrom', what: 'self', zone: 'exile' }, then: blast(5), else: blast(2) };
          })(),
        ),
      ],
      { manualText: ['Prenunciar {4}{R}{R}: no seu turno pague {2} e exile virado da mão; conjure depois pelo custo de prenunciar (manual).'] },
    ),
  },

  'Hurl Through Hell': {
    oracleText: 'Exile target creature. Until the end of your next turn, you may cast that card and you may spend mana as though it were mana of any color to cast that spell.',
    note: 'mana of any color: the table pays the card\'s own colors',
    script: s([
      spell(
        { op: 'sequence', effects: [{ op: 'move', what: { target: 0 }, to: 'exile' }, { op: 'grantPlay', what: 'chosen', until: 'yourNextTurn' }] },
        { targets: [{ kind: 'object', selector: creature }] },
      ),
    ]),
  },

  'Rakdos Charm': {
    oracleText: 'Choose one —\n• Exile target player\'s graveyard.\n• Destroy target artifact.\n• Each creature deals 1 damage to its controller.',
    script: manual(['Escolha um: exile o cemitério de um jogador alvo; destrua um artefato alvo; ou cada criatura causa 1 de dano ao seu controlador.']),
  },

  Terminate: {
    oracleText: "Destroy target creature. It can't be regenerated.",
    script: s([spell({ op: 'destroy', what: { target: 0 } }, { targets: [{ kind: 'object', selector: creature }] })]),
  },

  'You Find Some Prisoners': {
    oracleText:
      'Choose one —\n• Break Their Chains — Destroy target artifact.\n• Interrogate Them — Exile the top three cards of target opponent\'s library. Choose one of them. Until the end of your next turn, you may play that card, and you may spend mana as though it were mana of any color to cast it.',
    script: manual(['Escolha um: destrua um artefato alvo; ou exile os três do topo de um oponente e escolha um para jogar até o fim do seu próximo turno, com mana de qualquer cor.']),
  },

  'Chandra, Torch of Defiance': {
    oracleText:
      '+1: Exile the top card of your library. You may cast that card. If you don\'t, Chandra deals 2 damage to each opponent.\n+1: Add {R}{R}.\n−3: Chandra deals 4 damage to target creature.\n−7: You get an emblem with "Whenever you cast a spell, this emblem deals 5 damage to any target."',
    script: s(
      [
        { kind: 'activated', cost: { loyalty: 1 }, effect: { op: 'exileTop', player: 'controller', count: 1 } },
        { kind: 'activated', cost: { loyalty: 1 }, effect: { op: 'sequence', effects: [] } },
        { kind: 'activated', cost: { loyalty: -3 }, targets: [{ kind: 'object', selector: creature }], effect: { op: 'dealDamage', amount: 4, to: { target: 0 } } },
        {
          kind: 'activated',
          cost: { loyalty: -7 },
          effect: {
            op: 'createEmblem',
            name: 'Chandra, Torch of Defiance',
            text: 'Whenever you cast a spell, this emblem deals 5 damage to any target.',
            script: s([{ kind: 'triggered', trigger: { on: 'castSpell', which: {}, by: 'you' }, targets: [{ kind: 'any' }], effect: { op: 'dealDamage', amount: 5, to: { target: 0 } } }]),
          },
        },
      ],
      {
        loyalty: 4,
        manualText: [
          'Primeiro +1: você pode conjurar o card exilado agora; se não conjurar, Chandra causa 2 de dano a cada oponente (manual).',
          'Segundo +1: adicione {R}{R} — a mesa não tem reserva de mana (manual).',
        ],
        assists: [{ label: '2 em cada oponente', steps: [{ do: 'adjustLife', who: 'opponents', delta: -2 }] }],
      },
    ),
  },

  'Blasphemous Act': {
    oracleText: 'This spell costs {1} less to cast for each creature on the battlefield.\nBlasphemous Act deals 13 damage to each creature.',
    script: s([spell({ op: 'dealDamage', amount: 13, to: { each: creature } })], { manualText: ['Custa {1} a menos por criatura no campo (manual).'] }),
  },

  'Fevered Suspicion': {
    oracleText:
      'Each opponent exiles cards from the top of their library until they exile a nonland card. You may cast any number of spells from among those nonland cards without paying their mana costs.\nRebound (If you cast this spell from your hand, exile it as it resolves. At the beginning of your next upkeep, you may cast this card from exile without paying its mana cost.)',
    script: manual(['Cada oponente exila do topo até um card não-terreno; conjure-os de graça. Ressalto: da mão, vai para o exílio e pode ser conjurada de graça na sua próxima manutenção.']),
  },

  'Hex Magic': {
    oracleText: 'Exile all the cards from your hand, then draw that many cards. Until the end of your next turn, you may play cards exiled this way.',
    script: s([
      spell({
        op: 'sequence',
        effects: [
          { op: 'move', what: { inZone: 'hand', of: 'controller' }, to: 'exile' },
          { op: 'grantPlay', what: 'chosen', until: 'yourNextTurn' },
          draw('chosenCount'),
        ],
      }),
    ]),
  },

  'Ignite the Future': {
    oracleText:
      'Exile the top three cards of your library. Until the end of your next turn, you may play those cards. If this spell was cast from a graveyard, you may play cards this way without paying their mana costs.\nFlashback {7}{R} (You may cast this card from your graveyard for its flashback cost. Then exile it.)',
    script: s([spell(exileTop(3, 'yourNextTurn'))], { manualText: ['Recapitular {7}{R}: do cemitério, e os cards exilados assim podem ser jogados sem pagar (manual).'] }),
  },

  'Improvisation Capstone': {
    oracleText:
      'Exile cards from the top of your library until you exile cards with total mana value 4 or greater. You may cast any number of spells from among them without paying their mana costs.\nParadigm (Then exile this spell. After you first resolve a spell with this name, you may cast a copy of it from exile without paying its mana cost at the beginning of each of your first main phases.)',
    script: manual(['Exile do topo até somar valor de mana 4 ou mais e conjure-os de graça. Paradigma: conjure uma cópia no começo de cada primeira fase principal sua.']),
  },

  "Jeska's Will": {
    oracleText:
      'Choose one. If you control a commander as you cast this spell, you may choose both instead.\n• Add {R} for each card in target opponent\'s hand.\n• Exile the top three cards of your library. You may play them this turn.',
    script: manual(['Escolha um (os dois com um comandante): adicione {R} por card na mão de um oponente; e/ou exile os três do topo e jogue-os neste turno.']),
  },

  'Light Up the Stage': {
    oracleText:
      'Spectacle {R} (You may cast this spell for its spectacle cost rather than its mana cost if an opponent lost life this turn.)\nExile the top two cards of your library. Until the end of your next turn, you may play those cards.',
    script: s([spell(exileTop(2, 'yourNextTurn'))], { manualText: ['Espetáculo {R}: se um oponente perdeu vida neste turno, conjure por {R} (manual).'] }),
  },

  'Reckless Endeavor': {
    oracleText: 'Roll two d12 and choose one result. Reckless Endeavor deals damage equal to that result to each creature. Then create a number of Treasure tokens equal to the other result.',
    script: manual(['Role dois d12 e escolha um: esse tanto de dano em cada criatura; Tesouros iguais ao outro.'], [{ label: 'rolar d12', steps: [{ do: 'roll', sides: 12 }, { do: 'roll', sides: 12 }] }]),
  },

  'Reckless Impulse': {
    oracleText: 'Exile the top two cards of your library. Until the end of your next turn, you may play those cards.',
    script: s([spell(exileTop(2, 'yourNextTurn'))]),
  },

  "Wrenn's Resolve": {
    oracleText: 'Exile the top two cards of your library. Until the end of your next turn, you may play those cards.',
    script: s([spell(exileTop(2, 'yourNextTurn'))]),
  },
};
