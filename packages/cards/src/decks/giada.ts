/**
 * Giada, Font of Hope — the friend's Angels-and-lifegain deck (F6). "Whenever
 * you gain life" and "if you gained N life this turn" are rules now (ADR-040).
 * What stays with the table: restricted mana (Giada's own {T}), replacement
 * effects (Angel of Vitality, Serra's emblem), cost reductions, protection,
 * meld and "can't lose the game". Modal spells are a rule (ADR-042).
 */
import type { Ability, Amount, Effect, Selector } from '@mtg-runner/engine';
import type { ScriptEntry } from '../scripts';
import { TREASURE_TOKEN, draw, etb, make, manual, modal, mode, s, spell, token } from './shared';

const creature: Selector = { types: ['Creature'] };
const creatureYouControl: Selector = { types: ['Creature'], controller: 'you' };
const angelYouControl: Selector = { types: ['Creature'], subtypes: ['Angel'], controller: 'you' };
const gain = (amount: Amount): Effect => ({ op: 'gainLife', player: 'controller', amount });
const gainedAtLeast = (n: number) => ({ kind: 'compare' as const, left: 'lifeGainedThisTurn' as const, op: '>=' as const, right: n });
/** "At the beginning of each end step, if you gained N or more life this turn, create …" */
const endStepIfGained = (n: number, effect: Effect, whose: 'you' | 'each' = 'each'): Ability => ({
  kind: 'triggered',
  trigger: { on: 'endStep', whose },
  condition: gainedAtLeast(n),
  effect,
});

const ANGEL_3 = token('Angel', ['W'], [3, 3], ['Angel'], ['flying']);
const ANGEL_4 = token('Angel', ['W'], [4, 4], ['Angel'], ['flying']);
const ANGEL_4V = token('Angel', ['W'], [4, 4], ['Angel'], ['flying', 'vigilance']);
const WARRIOR = token('Warrior', ['W'], [1, 1], ['Warrior'], ['vigilance']);
const SPIRIT = token('Spirit', ['W'], [1, 1], ['Spirit'], ['flying']);
const HUMAN = token('Human', ['W'], [1, 1], ['Human']);

export const GIADA_SCRIPTS: Record<string, ScriptEntry> = {
  'Giada, Font of Hope': {
    oracleText:
      'Flying, vigilance\nEach other Angel you control enters with an additional +1/+1 counter on it for each Angel you already control.\n{T}: Add {W}. Spend this mana only to cast an Angel spell.',
    script: s([{ kind: 'entersWithCounters', counter: '+1/+1', count: { count: angelYouControl }, applies: { ...angelYouControl, excludeSelf: true } }], {
      manualText: ['{T}: adicione {W} só para conjurar mágica de Anjo — mana restrito não tem como a mesa pagar sozinha (manual).'],
    }),
  },

  // --- Artifacts -----------------------------------------------------------

  "Archaeomancer's Map": {
    oracleText:
      'When this artifact enters, search your library for up to two basic Plains cards, reveal them, put them into your hand, then shuffle.\nWhenever a land an opponent controls enters, if that player controls more lands than you, you may put a land card from your hand onto the battlefield.',
    script: s([etb({ op: 'searchLibrary', filter: { types: ['Land'], supertypes: ['Basic'], subtypes: ['Plains'] }, count: 2, to: 'hand' })], {
      manualText: ['Terreno de um oponente entrando, se ele controla mais terrenos que você: pode pôr um terreno da sua mão no campo (manual).'],
    }),
  },

  "Oketra's Monument": {
    oracleText: 'White creature spells you cast cost {1} less to cast.\nWhenever you cast a creature spell, create a 1/1 white Warrior creature token with vigilance.',
    script: s([{ kind: 'triggered', trigger: { on: 'castSpell', which: creature, by: 'you' }, effect: make(WARRIOR) }], { manualText: ['Mágicas de criatura branca custam {1} a menos (manual).'] }),
  },

  'Pearl Medallion': {
    oracleText: 'White spells you cast cost {1} less to cast.',
    script: s([], { manualText: ['Mágicas brancas custam {1} a menos (manual).'] }),
  },

  'The Book of Exalted Deeds': {
    oracleText:
      'At the beginning of your end step, if you gained 3 or more life this turn, create a 3/3 white Angel creature token with flying.\n{W}{W}{W}, {T}, Exile The Book of Exalted Deeds: Put an enlightened counter on target Angel. It gains "You can\'t lose the game and your opponents can\'t win the game." Activate only as a sorcery.',
    script: s([endStepIfGained(3, make(ANGEL_3), 'you')], {
      manualText: ['{W}{W}{W}, {T}, exile o Livro: marcador de iluminado num Anjo alvo; você não pode perder o jogo (manual).'],
    }),
  },

  "Urza's Incubator": {
    oracleText: 'As this artifact enters, choose a creature type.\nCreature spells of the chosen type cost {2} less to cast.',
    script: s([], { manualText: ['Ao entrar, escolha um tipo de criatura: mágicas desse tipo custam {2} a menos (manual).'] }),
  },

  // --- Creatures -----------------------------------------------------------

  'Angel of Destiny': {
    oracleText:
      'Flying, double strike\nWhenever a creature you control deals combat damage to a player, you and that player each gain that much life.\nAt the beginning of your end step, if you have at least 15 life more than your starting life total, each player this creature attacked this turn loses the game.',
    script: s(
      [
        {
          kind: 'triggered',
          trigger: { on: 'dealsCombatDamage', which: creatureYouControl },
          effect: { op: 'sequence', effects: [gain('eventAmount'), { op: 'gainLife', player: 'subjectPlayer', amount: 'eventAmount' }] },
        },
      ],
      { manualText: ['No seu passo final, com 15 de vida a mais que a inicial, cada jogador que esta criatura atacou neste turno perde o jogo (manual).'] },
    ),
  },

  'Angel of Finality': {
    oracleText: "Flying\nWhen this creature enters, exile target player's graveyard.",
    script: s([etb({ op: 'exile', what: { inZone: 'graveyard', of: { target: 0 } } }, { targets: [{ kind: 'player', who: 'any' }] })]),
  },

  'Angel of Jubilation': {
    oracleText: "Flying\nOther nonblack creatures you control get +1/+1.\nPlayers can't pay life or sacrifice creatures to cast spells or activate abilities.",
    script: s([{ kind: 'static', applies: { ...creatureYouControl, notColors: ['B'], excludeSelf: true }, power: 1, toughness: 1 }], {
      manualText: ['Jogadores não podem pagar vida nem sacrificar criaturas para conjurar mágicas ou ativar habilidades (manual).'],
    }),
  },

  'Angel of Vitality': {
    oracleText: 'Flying\nIf you would gain life, you gain that much life plus 1 instead.\nThis creature gets +2/+2 as long as you have 25 or more life.',
    script: s([{ kind: 'static', applies: { isSelf: true }, power: 2, toughness: 2, condition: { kind: 'compare', left: 'life', op: '>=', right: 25 } }], {
      manualText: ['Ganhando vida, ganhe 1 a mais (manual).'],
      assists: [{ label: '+1 vida', steps: [{ do: 'adjustLife', who: 'you', delta: 1 }] }],
    }),
  },

  'Angelic Field Marshal': {
    oracleText: 'Flying\nLieutenant — As long as you control your commander, this creature gets +2/+2 and creatures you control have vigilance.',
    script: s(
      (() => {
        const lieutenant = { kind: 'compare' as const, left: { count: { ...creatureYouControl, commander: true } }, op: '>=' as const, right: 1 };
        return [
          { kind: 'static', applies: { isSelf: true }, power: 2, toughness: 2, condition: lieutenant },
          { kind: 'static', applies: creatureYouControl, keywords: ['vigilance'], condition: lieutenant },
        ] as Ability[];
      })(),
    ),
  },

  'Archangel of Thune': {
    oracleText: 'Flying\nLifelink (Damage dealt by this creature also causes you to gain that much life.)\nWhenever you gain life, put a +1/+1 counter on each creature you control.',
    script: s([{ kind: 'triggered', trigger: { on: 'lifeGained', whose: 'you' }, effect: { op: 'addCounters', what: { each: creatureYouControl }, counter: '+1/+1', count: 1 } }]),
  },

  'Archangel of Tithes': {
    oracleText:
      "Flying\nAs long as this creature is untapped, creatures can't attack you or planeswalkers you control unless their controller pays {1} for each of those creatures.\nAs long as this creature is attacking, creatures can't block unless their controller pays {1} for each of those creatures.",
    script: s([], {
      manualText: ['Desvirada: atacar você custa {1} por criatura. Atacando: bloquear custa {1} por criatura (manual).'],
    }),
  },

  'Avacyn, Angel of Hope': {
    oracleText: 'Flying, vigilance, indestructible\nOther permanents you control have indestructible.',
    script: s([{ kind: 'static', applies: { controller: 'you', excludeSelf: true }, keywords: ['indestructible'] }]),
  },

  'Baneslayer Angel': {
    oracleText: 'Flying, first strike, lifelink, protection from Demons and from Dragons',
    script: s([], { manualText: ['Proteção contra Demônios e contra Dragões (manual).'] }),
  },

  'Battle Angels of Tyr': {
    oracleText:
      'Flying, myriad\nWhenever this creature deals combat damage to a player, draw a card if that player has more cards in hand than each other player. Then you create a Treasure token if that player controls more lands than each other player. Then you gain 3 life if that player has more life than each other player.',
    script: s([], {
      manualText: [
        'Miríade: ao atacar, cópias atacando cada outro oponente, exiladas no fim do combate (manual).',
        'Dano de combate a um jogador: compre se ele tem mais cards na mão que cada outro; Tesouro se tem mais terrenos; 3 de vida se tem mais vida (manual).',
      ],
      assists: [
        { label: 'comprar 1', steps: [{ do: 'draw', count: 1 }] },
        { label: '+3 vida', steps: [{ do: 'adjustLife', who: 'you', delta: 3 }] },
      ],
    }),
  },

  'Bishop of Wings': {
    oracleText: 'Whenever an Angel you control enters, you gain 4 life.\nWhenever an Angel you control dies, create a 1/1 white Spirit creature token with flying.',
    script: s([
      { kind: 'triggered', trigger: { on: 'entersBattlefield', which: angelYouControl }, effect: gain(4) },
      { kind: 'triggered', trigger: { on: 'dies', which: angelYouControl }, effect: make(SPIRIT) },
    ]),
  },

  'Bruna, the Fading Light': {
    oracleText:
      'When you cast this spell, you may return target Angel or Human creature card from your graveyard to the battlefield.\nFlying, vigilance\n(Melds with Gisela, the Broken Blade.)',
    script: s([], {
      manualText: ['Ao conjurar: pode devolver do cemitério ao campo um card de criatura Anjo ou Humano (manual).', 'Funde-se com Gisela, the Broken Blade (manual).'],
    }),
  },

  'Dazzling Angel': {
    oracleText: 'Flying\nWhenever another creature you control enters, you gain 1 life.',
    script: s([{ kind: 'triggered', trigger: { on: 'entersBattlefield', which: { ...creatureYouControl, excludeSelf: true } }, effect: gain(1) }]),
  },

  'Emeria Shepherd': {
    oracleText:
      'Flying\nLandfall — Whenever a land you control enters, you may return target nonland permanent card from your graveyard to your hand. If that land is a Plains, you may return that nonland permanent card to the battlefield instead.',
    note: 'The last known type of a triggering land that leaves before resolution is not retained by subjectIs; that case remains manual.',
    script: s([
      {
        kind: 'triggered',
        trigger: { on: 'entersBattlefield', which: { types: ['Land'], controller: 'you' } },
        targets: [{ kind: 'object', selector: { zone: 'graveyard', controller: 'you', types: ['Artifact', 'Creature', 'Enchantment', 'Planeswalker', 'Battle'], notTypes: ['Land'] } }],
        effect: {
          op: 'optional',
          prompt: 'Devolver o card?',
          then: {
            op: 'conditional',
            if: { kind: 'subjectIs', selector: { subtypes: ['Plains'] } },
            then: { op: 'optional', prompt: 'Devolver ao campo em vez da mão?', then: { op: 'move', what: { target: 0 }, to: 'battlefield' }, else: { op: 'move', what: { target: 0 }, to: 'hand' } },
            else: { op: 'move', what: { target: 0 }, to: 'hand' },
          },
        },
      },
    ], { manualText: ['Se o terreno do gatilho saiu do campo antes de resolver, recuse a devolução automática e resolva pela mesa, usando o último tipo daquele terreno para permitir o campo se era Planície.'] }),
  },

  'Exemplar of Light': {
    oracleText:
      'Flying\nWhenever you gain life, put a +1/+1 counter on this creature.\nWhenever you put one or more +1/+1 counters on this creature, draw a card. This ability triggers only once each turn.',
    script: s(
      [
        { kind: 'triggered', trigger: { on: 'lifeGained', whose: 'you' }, effect: { op: 'addCounters', what: 'self', counter: '+1/+1', count: 1 } },
        { kind: 'triggered', trigger: { on: 'countersAdded', which: 'self', counter: '+1/+1', by: 'you' }, oncePerTurn: true, effect: draw(1) },
      ],
    ),
  },

  'Firemane Commando': {
    oracleText: 'Flying\nWhenever you attack with two or more creatures, draw a card.\nWhenever another player attacks with two or more creatures, they draw a card if none of those creatures attacked you.',
    script: s(
      [
        {
          kind: 'triggered',
          trigger: { on: 'attacks', which: { oneOrMore: creatureYouControl } },
          condition: { kind: 'compare', left: { count: { ...creatureYouControl, attacking: true } }, op: '>=', right: 2 },
          effect: draw(1),
        },
      ],
      { manualText: ['Outro jogador atacando com duas ou mais criaturas, nenhuma em você: ele compra um card (manual).'] },
    ),
  },

  'Gisela, the Broken Blade': {
    oracleText:
      'Flying, first strike, lifelink\nAt the beginning of your end step, if you both own and control Gisela and a creature named Bruna, the Fading Light, exile them, then meld them into Brisela, Voice of Nightmares.',
    script: s([], { manualText: ['No seu passo final, com Bruna, the Fading Light: exile as duas e funda-as em Brisela, Voice of Nightmares (manual).'] }),
  },

  'Herald of War': {
    oracleText: 'Flying\nWhenever this creature attacks, put a +1/+1 counter on it.\nAngel spells and Human spells you cast cost {1} less to cast for each +1/+1 counter on this creature.',
    script: s([{ kind: 'triggered', trigger: { on: 'attacks', which: 'self' }, effect: { op: 'addCounters', what: 'self', counter: '+1/+1', count: 1 } }], {
      manualText: ['Mágicas de Anjo e de Humano custam {1} a menos por marcador +1/+1 nesta criatura (manual).'],
    }),
  },

  'Inspiring Overseer': {
    oracleText: 'Flying\nWhen this creature enters, you gain 1 life and draw a card.',
    script: s([etb({ op: 'sequence', effects: [gain(1), draw(1)] })]),
  },

  'Linvala, Keeper of Silence': {
    oracleText: "Flying\nActivated abilities of creatures your opponents control can't be activated.",
    script: s([], { manualText: ['Habilidades ativadas de criaturas dos oponentes não podem ser ativadas (manual).'] }),
  },

  'Lyra Dawnbringer': {
    oracleText:
      'Flying\nFirst strike (This creature deals combat damage before creatures without first strike.)\nLifelink (Damage dealt by this creature also causes you to gain that much life.)\nOther Angels you control get +1/+1 and have lifelink.',
    script: s([{ kind: 'static', applies: { ...angelYouControl, excludeSelf: true }, power: 1, toughness: 1, keywords: ['lifelink'] }]),
  },

  'Metropolis Reformer': {
    oracleText: 'Flying, vigilance\nYou have hexproof.\nWhenever this creature is dealt damage, you gain that much life.',
    script: s([], { manualText: ['Você tem hexproof (manual).', 'Recebendo dano, você ganha esse tanto de vida (manual).'] }),
  },

  'Resplendent Angel': {
    oracleText:
      'Flying\nAt the beginning of each end step, if you gained 5 or more life this turn, create a 4/4 white Angel creature token with flying and vigilance.\n{3}{W}{W}{W}: Until end of turn, this creature gets +2/+2 and gains lifelink.',
    script: s([
      endStepIfGained(5, make(ANGEL_4V)),
      { kind: 'activated', cost: { mana: '{3}{W}{W}{W}' }, effect: { op: 'pump', what: 'self', power: 2, toughness: 2, keywords: ['lifelink'] } },
    ]),
  },

  'Righteous Valkyrie': {
    oracleText:
      "Flying\nWhenever another Angel or Cleric you control enters, you gain life equal to that creature's toughness.\nAs long as you have at least 7 life more than your starting life total, creatures you control get +2/+2.",
    script: s([
      {
        kind: 'triggered',
        trigger: { on: 'entersBattlefield', which: { ...creatureYouControl, anyOf: [{ subtypes: ['Angel'] }, { subtypes: ['Cleric'] }], excludeSelf: true } },
        effect: gain({ toughnessOf: 'subject' }),
      },
      { kind: 'static', applies: creatureYouControl, power: 2, toughness: 2, condition: { kind: 'compare', left: 'life', op: '>=', right: { sum: ['startingLife', 7] } } },
    ]),
  },

  'Segovian Angel': {
    oracleText: 'Flying, vigilance',
    script: s([]),
  },

  "Sephara, Sky's Blade": {
    oracleText:
      'You may pay {W} and tap four untapped creatures you control with flying rather than pay this spell\'s mana cost.\nFlying, lifelink\nOther creatures you control with flying have indestructible. (Damage and effects that say "destroy" don\'t destroy them.)',
    script: s([{ kind: 'static', applies: { ...creatureYouControl, keyword: 'flying', excludeSelf: true }, keywords: ['indestructible'] }], {
      manualText: ['Custo alternativo: {W} e virar quatro criaturas suas com voar (manual).'],
    }),
  },

  "Serra's Emissary": {
    oracleText: 'Flying\nAs this creature enters, choose a card type.\nYou and creatures you control have protection from the chosen card type.',
    script: s([], { manualText: ['Ao entrar, escolha um tipo de card: você e suas criaturas têm proteção contra esse tipo (manual).'] }),
  },

  'Starnheim Aspirant': {
    oracleText: 'Angel spells you cast cost {2} less to cast.',
    script: s([], { manualText: ['Mágicas de Anjo custam {2} a menos (manual).'] }),
  },

  'Thraben Watcher': {
    oracleText: 'Flying, vigilance\nOther nontoken creatures you control get +1/+1 and have vigilance.',
    script: s([{ kind: 'static', applies: { ...creatureYouControl, token: false, excludeSelf: true }, power: 1, toughness: 1, keywords: ['vigilance'] }]),
  },

  'Valkyrie Harbinger': {
    oracleText:
      'Flying\nLifelink (Damage dealt by this creature also causes you to gain that much life.)\nAt the beginning of each end step, if you gained 4 or more life this turn, create a 4/4 white Angel creature token with flying and vigilance.',
    script: s([endStepIfGained(4, make(ANGEL_4V))]),
  },

  'Youthful Valkyrie': {
    oracleText: 'Flying\nWhenever another Angel you control enters, put a +1/+1 counter on this creature.',
    script: s([{ kind: 'triggered', trigger: { on: 'entersBattlefield', which: { ...angelYouControl, excludeSelf: true } }, effect: { op: 'addCounters', what: 'self', counter: '+1/+1', count: 1 } }]),
  },

  // --- Enchantments --------------------------------------------------------

  'Angelic Accord': {
    oracleText: 'At the beginning of each end step, if you gained 4 or more life this turn, create a 4/4 white Angel creature token with flying.',
    script: s([endStepIfGained(4, make(ANGEL_4))]),
  },

  'Authority of the Consuls': {
    oracleText: 'Creatures your opponents control enter tapped.\nWhenever a creature an opponent controls enters, you gain 1 life.',
    script: s([
      { kind: 'opponentsEnterTapped', types: ['Creature'] },
      { kind: 'triggered', trigger: { on: 'entersBattlefield', which: { types: ['Creature'], controller: 'opponent' } }, effect: gain(1) },
    ]),
  },

  'Folk Hero': {
    oracleText:
      'Commander creatures you own have "Whenever you cast a spell that shares a creature type with this creature, draw a card. This ability triggers only once each turn."',
    script: s([], {
      manualText: ['Seu comandante: ao conjurar uma mágica que compartilhe um tipo de criatura com ele, compre um card, uma vez por turno (manual).'],
      assists: [{ label: 'comprar 1', steps: [{ do: 'draw', count: 1 }] }],
    }),
  },

  'Land Tax': {
    oracleText:
      'At the beginning of your upkeep, if an opponent controls more lands than you, you may search your library for up to three basic land cards, reveal them, put them into your hand, then shuffle.',
    script: s([
      {
        kind: 'triggered',
        trigger: { on: 'beginningOfUpkeep', whose: 'you' },
        condition: { kind: 'compare', left: { mostAmongOpponents: { types: ['Land'] } }, op: '>', right: { count: { types: ['Land'], controller: 'you' } } },
        effect: { op: 'searchLibrary', filter: { types: ['Land'], supertypes: ['Basic'] }, count: 3, to: 'hand' },
      },
    ]),
  },

  'Luminarch Ascension': {
    oracleText:
      "At the beginning of each opponent's end step, if you didn't lose life this turn, you may put a quest counter on this enchantment. (Damage causes loss of life.)\n{1}{W}: Create a 4/4 white Angel creature token with flying. Activate only if this enchantment has four or more quest counters on it.",
    script: s([
      {
        kind: 'triggered',
        trigger: { on: 'endStep', whose: 'opponents' },
        condition: { kind: 'compare', left: 'lifeLostThisTurn', op: '==', right: 0 },
        effect: { op: 'optional', prompt: 'Pôr um marcador de missão?', then: { op: 'addCounters', what: 'self', counter: 'quest', count: 1 } },
      },
      { kind: 'activated', cost: { mana: '{1}{W}' }, requires: { kind: 'compare', left: { countersOn: 'self', counter: 'quest' }, op: '>=', right: 4 }, effect: make(ANGEL_4) },
    ]),
  },

  'Smothering Tithe': {
    oracleText:
      'Whenever an opponent draws a card, that player may pay {2}. If the player doesn\'t, you create a Treasure token. (It\'s an artifact with "{T}, Sacrifice this token: Add one mana of any color.")',
    script: s([], {
      manualText: ['Oponente comprando um card: ele pode pagar {2}; se não pagar, você cria um Tesouro (manual).'],
      assists: [{ label: 'Tesouro', steps: [{ do: 'createToken', token: TREASURE_TOKEN }] }],
    }),
  },

  // --- Instants, sorceries and a planeswalker ------------------------------

  "Akroma's Will": {
    oracleText:
      'Choose one. If you control a commander as you cast this spell, you may choose both instead.\n• Creatures you control gain flying, vigilance, and double strike until end of turn.\n• Creatures you control gain lifelink, indestructible, and protection from each color until end of turn.',
    script: s(
      [
        modal(
          1,
          1,
          [
            mode('voar, vigilância e golpe duplo', { op: 'pump', what: { each: creatureYouControl }, power: 0, toughness: 0, keywords: ['flying', 'vigilance', 'double strike'] }),
            mode('vínculo com a vida, indestrutível e proteção', { op: 'pump', what: { each: creatureYouControl }, power: 0, toughness: 0, keywords: ['lifelink', 'indestructible'] }),
          ],
          { maxIf: { condition: { kind: 'compare', left: { count: { commander: true, controller: 'you' } }, op: '>=', right: 1 }, max: 2 } },
        ),
      ],
      { manualText: ['Segundo modo: suas criaturas também ganham proteção contra cada cor até o fim do turno (manual).'] },
    ),
  },

  'Brave the Elements': {
    oracleText: 'Choose a color. White creatures you control gain protection from the chosen color until end of turn.',
    script: manual(['Escolha uma cor: suas criaturas brancas ganham proteção contra ela até o fim do turno.']),
  },

  'Flare of Fortitude': {
    oracleText:
      "You may sacrifice a nontoken white creature rather than pay this spell's mana cost.\nUntil end of turn, your life total can't change, and permanents you control gain hexproof and indestructible.",
    script: s([spell({ op: 'pump', what: { each: { controller: 'you' } }, power: 0, toughness: 0, keywords: ['hexproof', 'indestructible'] })], {
      manualText: ['Custo alternativo: sacrifique uma criatura branca não-ficha (manual).', 'Até o fim do turno sua vida não muda (manual).'],
    }),
  },

  'Stroke of Midnight': {
    oracleText: 'Destroy target nonland permanent. Its controller creates a 1/1 white Human creature token.',
    script: s([
      spell(
        { op: 'sequence', effects: [{ op: 'destroy', what: { target: 0 } }, { op: 'createToken', player: { controllerOf: 0 }, token: HUMAN, count: 1 }] },
        { targets: [{ kind: 'object', selector: { notTypes: ['Land'] } }] },
      ),
    ]),
  },

  'Serra the Benevolent': {
    oracleText:
      '+2: Creatures you control with flying get +1/+1 until end of turn.\n−3: Create a 4/4 white Angel creature token with flying and vigilance.\n−6: You get an emblem with "If you control a creature, damage that would reduce your life total to less than 1 reduces it to 1 instead."',
    script: s(
      [
        { kind: 'activated', cost: { loyalty: 2 }, effect: { op: 'pump', what: { each: { ...creatureYouControl, keyword: 'flying' } }, power: 1, toughness: 1 } },
        { kind: 'activated', cost: { loyalty: -3 }, effect: make(ANGEL_4V) },
        {
          kind: 'activated',
          cost: { loyalty: -6 },
          effect: {
            op: 'createEmblem',
            name: 'Serra the Benevolent',
            text: 'If you control a creature, damage that would reduce your life total to less than 1 reduces it to 1 instead.',
            script: s([], { manualText: ['Controlando uma criatura, dano que reduziria sua vida abaixo de 1 a deixa em 1 (manual).'] }),
          },
        },
      ],
      { loyalty: 4 },
    ),
  },

  'Cleansing Nova': {
    oracleText: 'Choose one —\n• Destroy all creatures.\n• Destroy all artifacts and enchantments.',
    script: s([
      modal(1, 1, [
        mode('destrua todas as criaturas', { op: 'destroy', what: { each: creature } }),
        mode('destrua artefatos e encantamentos', { op: 'destroy', what: { each: { types: ['Artifact', 'Enchantment'] } } }),
      ]),
    ]),
  },

  'Entreat the Angels': {
    oracleText:
      'Create X 4/4 white Angel creature tokens with flying.\nMiracle {X}{W}{W} (You may cast this card for its miracle cost when you draw it if it\'s the first card you drew this turn.)',
    script: s([spell(make(ANGEL_4, 'x'))], { manualText: ['Milagre {X}{W}{W}: comprada como primeira carta do turno, conjure pelo custo de milagre (manual).'] }),
  },

  Farewell: {
    oracleText: 'Choose one or more —\n• Exile all artifacts.\n• Exile all creatures.\n• Exile all enchantments.\n• Exile all graveyards.',
    script: s([
      modal(1, 4, [
        mode('exile os artefatos', { op: 'exile', what: { each: { types: ['Artifact'] } } }),
        mode('exile as criaturas', { op: 'exile', what: { each: creature } }),
        mode('exile os encantamentos', { op: 'exile', what: { each: { types: ['Enchantment'] } } }),
        mode('exile os cemitérios', { op: 'exile', what: { inZone: 'graveyard', of: 'each' } }),
      ]),
    ]),
  },

  'Wrath of God': {
    oracleText: "Destroy all creatures. They can't be regenerated.",
    script: s([spell({ op: 'destroy', what: { each: creature } })]),
  },
};
