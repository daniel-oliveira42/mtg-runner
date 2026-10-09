/**
 * Sephiroth, Fabled SOLDIER — the friend's aristocrats deck (F6). Sacrifice
 * outlets, drains on death and edicts: most of it is the algebra as it stands.
 * What stays with the table: extra mana (the altars, rituals, Crypt Ghast,
 * Cabal Coffers — there is no mana pool), cost reductions and alternative
 * costs, modal triggers, and "triggers an additional time". Modal spells are a
 * rule (ADR-042).
 */
import type { Ability, Effect, Selector, TokenSpec } from '@mtg-runner/engine';
import type { ScriptEntry } from '../scripts';
import { TREASURE_TOKEN, draw, etb, make, manual, modal, mode, s, spell, token, tutor } from './shared';

const creature: Selector = { types: ['Creature'] };
const creatureYouControl: Selector = { types: ['Creature'], controller: 'you' };
const drainEach: Effect = {
  op: 'sequence',
  effects: [
    { op: 'loseLife', player: 'opponents', amount: 1 },
    { op: 'gainLife', player: 'controller', amount: 1 },
  ],
};
const targetLoses1: Effect = {
  op: 'sequence',
  effects: [
    { op: 'loseLife', player: { target: 0 }, amount: 1 },
    { op: 'gainLife', player: 'controller', amount: 1 },
  ],
};
const dies = (which: 'self' | Selector, effect: Effect, extra: Partial<Extract<Ability, { kind: 'triggered' }>> = {}): Ability => ({
  kind: 'triggered',
  trigger: { on: 'dies', which },
  effect,
  ...extra,
});
const cantBlock: Ability = { kind: 'static', applies: { isSelf: true }, flags: ['cantBlock'] };

const THRULL = token('Thrull', ['B'], [1, 1], ['Thrull']);
const SERVO = token('Servo', [], [1, 1], ['Servo'], [], ['Artifact', 'Creature']);
const SNAKE = token('Snake', ['B'], [1, 1], ['Snake'], ['deathtouch']);
const HUMAN_SOLDIER = token('Human Soldier', ['W'], [1, 1], ['Human', 'Soldier']);
const FAERIE_ROGUE = token('Faerie Rogue', ['B'], [1, 1], ['Faerie', 'Rogue'], ['flying']);
const ZOMBIE_ARMY = token('Zombie Army', ['B'], [0, 0], ['Zombie', 'Army']);
const ZOMBIE = token('Zombie', ['B'], [2, 2], ['Zombie']);
const SHAPESHIFTER = token('Shapeshifter', [], [3, 2], ['Shapeshifter'], ['changeling']);
const DECAYED_ZOMBIE: TokenSpec = {
  ...token('Zombie', ['B'], [2, 2], ['Zombie'], ['decayed']),
  script: s([cantBlock], { manualText: ['Decaído: quando atacar, sacrifique-a no fim do combate (manual).'] }),
};
const ELDRAZI_SPAWN: TokenSpec = {
  ...token('Eldrazi Spawn', [], [0, 1], ['Eldrazi', 'Spawn']),
  script: s([], { manualText: ['Sacrifique esta ficha: adicione {C} — a mesa não tem reserva de mana (manual).'] }),
};

/** "Each player sacrifices a creature of their choice." */
const edict = (player: 'each' | 'opponents', what: Selector = creature, count = 1): Effect => ({ op: 'sacrifice', player, what, count });

export const SEPHIROTH_SCRIPTS: Record<string, ScriptEntry> = {
  'Sephiroth, Fabled SOLDIER': {
    oracleText:
      'Whenever Sephiroth enters or attacks, you may sacrifice another creature. If you do, draw a card.\nWhenever another creature dies, target opponent loses 1 life and you gain 1 life. If this is the fourth time this ability has resolved this turn, transform Sephiroth.',
    note: 'Super Nova rides on the transform: the emblem is created in the same effect that turns Sephiroth over',
    script: s(
      (() => {
        const maySacrifice: Effect = {
          op: 'optional',
          prompt: 'Sacrificar outra criatura para comprar um card?',
          requires: { kind: 'compare', left: { count: { ...creatureYouControl, excludeSelf: true } }, op: '>=', right: 1 },
          then: { op: 'sequence', effects: [{ op: 'sacrifice', player: 'controller', what: { ...creatureYouControl, excludeSelf: true }, count: 1 }, draw('chosenCount')] },
        };
        return [
          etb(maySacrifice),
          { kind: 'triggered', trigger: { on: 'attacks', which: 'self' }, effect: maySacrifice },
          dies(
            { types: ['Creature'], excludeSelf: true },
            {
              op: 'sequence',
              effects: [
                targetLoses1,
                {
                  op: 'conditional',
                  if: { kind: 'compare', left: 'resolvedThisTurn', op: '==', right: 4 },
                  then: {
                    op: 'sequence',
                    effects: [
                      { op: 'transform', what: 'self' },
                      {
                        op: 'createEmblem',
                        name: 'Super Nova',
                        text: 'Whenever a creature dies, target opponent loses 1 life and you gain 1 life.',
                        script: s([dies(creature, targetLoses1, { targets: [{ kind: 'player', who: 'opponent' }] })]),
                      },
                    ],
                  },
                },
              ],
            },
            { targets: [{ kind: 'player', who: 'opponent' }] },
          ),
        ] as Ability[];
      })(),
    ),
    back: {
      oracleText:
        'Flying\nSuper Nova — As this creature transforms into Sephiroth, One-Winged Angel, you get an emblem with "Whenever a creature dies, target opponent loses 1 life and you gain 1 life."\nWhenever Sephiroth attacks, you may sacrifice any number of other creatures. If you do, draw that many cards.',
      script: s([
        {
          kind: 'triggered',
          trigger: { on: 'attacks', which: 'self' },
          effect: {
            op: 'sequence',
            effects: [{ op: 'sacrifice', player: 'controller', what: { ...creatureYouControl, excludeSelf: true }, count: 99, upTo: true }, draw('chosenCount')],
          },
        },
      ]),
    },
  },

  // --- Artifacts and lands -------------------------------------------------

  "Ashnod's Altar": {
    oracleText: 'Sacrifice a creature: Add {C}{C}.',
    script: manual(['Sacrifique uma criatura: adicione {C}{C}. A mesa não tem reserva de mana: combine com a mesa como usar esse mana.']),
  },

  'Phyrexian Altar': {
    oracleText: 'Sacrifice a creature: Add one mana of any color.',
    script: manual(['Sacrifique uma criatura: adicione um mana de qualquer cor. A mesa não tem reserva de mana: combine com a mesa como usar esse mana.']),
  },

  "Bolas's Citadel": {
    oracleText:
      'You may look at the top card of your library any time.\nYou may play lands and cast spells from the top of your library. If you cast a spell this way, pay life equal to its mana value rather than pay its mana cost.\n{T}, Sacrifice ten nonland permanents: Each opponent loses 10 life.',
    script: s([{ kind: 'activated', cost: { tap: true, sacrifice: { what: { notTypes: ['Land'], controller: 'you' }, count: 10 } }, effect: { op: 'loseLife', player: 'opponents', amount: 10 } }], {
      manualText: ['Olhe o topo do grimório a qualquer momento; jogue terrenos e conjure mágicas do topo pagando vida igual ao valor de mana (manual).'],
      assists: [{ label: 'olhar o topo', steps: [{ do: 'lookTop', count: 1 }] }],
    }),
  },

  "Bontu's Monument": {
    oracleText: 'Black creature spells you cast cost {1} less to cast.\nWhenever you cast a creature spell, each opponent loses 1 life and you gain 1 life.',
    script: s([{ kind: 'triggered', trigger: { on: 'castSpell', which: creature, by: 'you' }, effect: drainEach }], {
      manualText: ['Mágicas de criatura preta custam {1} a menos (manual).'],
    }),
  },

  'Jet Medallion': {
    oracleText: 'Black spells you cast cost {1} less to cast.',
    script: s([], { manualText: ['Mágicas pretas custam {1} a menos (manual).'] }),
  },

  'The Masamune': {
    oracleText:
      'As long as equipped creature is attacking, it has first strike and must be blocked if able.\nEquipped creature has "If a creature dying causes a triggered ability of this creature or an emblem you own to trigger, that ability triggers an additional time."\nEquip {2}',
    script: s(
      [
        { kind: 'static', applies: { hostOfSelf: true, attacking: true }, keywords: ['first strike'] },
        { kind: 'activated', cost: { mana: '{2}' }, timing: 'sorcery', targets: [{ kind: 'object', selector: creatureYouControl, prompt: 'equipar qual criatura?' }], effect: { op: 'attach', what: 'self', to: { target: 0 } } },
      ],
      {
        manualText: [
          'Atacando, a equipada deve ser bloqueada se possível (manual).',
          'Gatilhos da equipada e dos seus emblemas causados por uma criatura morrendo disparam uma vez a mais (manual).',
        ],
      },
    ),
  },

  'Cabal Coffers': {
    oracleText: '{2}, {T}: Add {B} for each Swamp you control.',
    script: manual(['{2}, {T}: adicione {B} para cada Pântano que você controla. A mesa não tem reserva de mana: combine com a mesa como usar esse mana.']),
  },

  // --- Creatures -----------------------------------------------------------

  'Accursed Marauder': {
    oracleText: 'When this creature enters, each player sacrifices a nontoken creature of their choice.',
    script: s([etb(edict('each', { types: ['Creature'], token: false }))]),
  },

  'Ayara, First of Locthwain': {
    oracleText: 'Whenever Ayara or another black creature you control enters, each opponent loses 1 life and you gain 1 life.\n{T}, Sacrifice another black creature: Draw a card.',
    script: s([
      { kind: 'triggered', trigger: { on: 'entersBattlefield', which: { ...creatureYouControl, colors: ['B'] } }, effect: drainEach },
      { kind: 'activated', cost: { tap: true, sacrifice: { what: { ...creatureYouControl, colors: ['B'], excludeSelf: true }, count: 1 } }, effect: draw(1) },
    ]),
  },

  'Blood Artist': {
    oracleText: 'Whenever this creature or another creature dies, target player loses 1 life and you gain 1 life.',
    script: s([
      dies('self', targetLoses1, { targets: [{ kind: 'player', who: 'any' }] }),
      dies(creature, targetLoses1, { targets: [{ kind: 'player', who: 'any' }] }),
    ]),
  },

  'Braids, Arisen Nightmare': {
    oracleText:
      "At the beginning of your end step, you may sacrifice an artifact, creature, enchantment, land, or planeswalker. If you do, each opponent may sacrifice a permanent of their choice that shares a card type with it. For each opponent who doesn't, that player loses 2 life and you draw a card.",
    script: s([], {
      manualText: [
        'No seu passo final: pode sacrificar um permanente; cada oponente pode sacrificar um que compartilhe um tipo com ele. Quem não sacrificar perde 2 de vida e você compra um card (manual).',
      ],
    }),
  },

  'Carrion Feeder': {
    oracleText: "This creature can't block.\nSacrifice a creature: Put a +1/+1 counter on this creature.",
    script: s([cantBlock, { kind: 'activated', cost: { sacrifice: { what: creatureYouControl, count: 1 } }, effect: { op: 'addCounters', what: 'self', counter: '+1/+1', count: 1 } }]),
  },

  'Crypt Ghast': {
    oracleText:
      'Extort (Whenever you cast a spell, you may pay {W/B}. If you do, each opponent loses 1 life and you gain that much life.)\nWhenever you tap a Swamp for mana, add an additional {B}.',
    script: s(
      [
        {
          kind: 'triggered',
          trigger: { on: 'castSpell', which: {}, by: 'you' },
          effect: {
            op: 'optional',
            prompt: 'Extorquir por {W/B}?',
            cost: '{W/B}',
            then: { op: 'sequence', effects: [{ op: 'loseLife', player: 'opponents', amount: 1 }, { op: 'gainLife', player: 'controller', amount: 'opponents' }] },
          },
        },
      ],
      { manualText: ['Pântano virado para mana adiciona um {B} a mais — a mesa não tem reserva de mana (manual).'] },
    ),
  },

  'Drivnod, Carnage Dominus': {
    oracleText:
      'If a creature dying causes a triggered ability of a permanent you control to trigger, that ability triggers an additional time.\n{B/P}{B/P}, Exile three creature cards from your graveyard: Put an indestructible counter on Drivnod. ({B/P} can be paid with either {B} or 2 life.)',
    script: s([], {
      manualText: [
        'Gatilhos de permanentes seus causados por uma criatura morrendo disparam uma vez a mais (manual).',
        '{B/P}{B/P}, exile três cards de criatura do cemitério: marcador de indestrutível no Drivnod (manual).',
      ],
      assists: [{ label: 'marcador indestrutível', steps: [{ do: 'counters', counter: 'indestructible', delta: 1 }] }],
    }),
  },

  'Endrek Sahr, Master Breeder': {
    oracleText:
      "Whenever you cast a creature spell, create X 1/1 black Thrull creature tokens, where X is that spell's mana value.\nWhen you control seven or more Thrulls, sacrifice Endrek Sahr.",
    note: 'the seven-Thrulls check runs after its own tokens are made, not whenever a Thrull arrives from elsewhere',
    script: s([
      {
        kind: 'triggered',
        trigger: { on: 'castSpell', which: creature, by: 'you' },
        effect: {
          op: 'sequence',
          effects: [
            make(THRULL, { manaValueOf: 'subject' }),
            {
              op: 'conditional',
              if: { kind: 'compare', left: { count: { subtypes: ['Thrull'], controller: 'you' } }, op: '>=', right: 7 },
              then: { op: 'sacrifice', player: 'controller', what: { isSelf: true }, count: 1 },
            },
          ],
        },
      },
    ]),
  },

  'Fleshbag Marauder': {
    oracleText: 'When this creature enters, each player sacrifices a creature of their choice.',
    script: s([etb(edict('each'))]),
  },

  'Merciless Executioner': {
    oracleText: 'When this creature enters, each player sacrifices a creature of their choice.',
    script: s([etb(edict('each'))]),
  },

  'Forsaken Miner': {
    oracleText:
      "This creature can't block.\nWhenever you commit a crime, you may pay {B}. If you do, return this card from your graveyard to the battlefield. (Targeting opponents, anything they control, and/or cards in their graveyards is a crime.)",
    script: s([cantBlock], { manualText: ['Quando você cometer um crime, pode pagar {B} para devolver este card do cemitério ao campo (manual).'] }),
  },

  Gravecrawler: {
    oracleText: "This creature can't block.\nYou may cast this card from your graveyard as long as you control a Zombie.",
    script: s([cantBlock], { manualText: ['Pode ser conjurado do cemitério enquanto você controlar um Zumbi (manual).'] }),
  },

  'Jadar, Ghoulcaller of Nephalia': {
    oracleText:
      "At the beginning of your end step, if you control no creatures with decayed, create a 2/2 black Zombie creature token with decayed. (It can't block. When it attacks, sacrifice it at end of combat.)",
    script: s([
      {
        kind: 'triggered',
        trigger: { on: 'endStep', whose: 'you' },
        condition: { kind: 'compare', left: { count: { ...creatureYouControl, keyword: 'decayed' } }, op: '==', right: 0 },
        effect: make(DECAYED_ZOMBIE),
      },
    ]),
  },

  'Marionette Apprentice': {
    oracleText:
      'Fabricate 1 (When this creature enters, put a +1/+1 counter on it or create a 1/1 colorless Servo artifact creature token.)\nWhenever another creature or artifact you control is put into a graveyard from the battlefield, each opponent loses 1 life.',
    script: s([
      etb({ op: 'optional', prompt: 'Fabricar: criar um Servo 1/1? (Não = marcador +1/+1)', then: make(SERVO), else: { op: 'addCounters', what: 'self', counter: '+1/+1', count: 1 } }),
      dies({ types: ['Creature', 'Artifact'], controller: 'you' }, { op: 'loseLife', player: 'opponents', amount: 1 }),
    ]),
  },

  'Morbid Opportunist': {
    oracleText: 'Whenever one or more other creatures die, draw a card. This ability triggers only once each turn.',
    script: s([dies(creature, draw(1), { oncePerTurn: true })]),
  },

  'Nether Traitor': {
    oracleText:
      'Haste\nShadow (This creature can block or be blocked by only creatures with shadow.)\nWhenever another creature is put into your graveyard from the battlefield, you may pay {B}. If you do, return this card from your graveyard to the battlefield.',
    script: s(
      [
        dies(creatureYouControl, { op: 'optional', prompt: 'Pagar {B} para devolver o Nether Traitor?', cost: '{B}', then: { op: 'move', what: 'self', to: 'battlefield' } }, { zone: 'graveyard' }),
      ],
      { manualText: ['Sombra: só bloqueia e só é bloqueada por criaturas com sombra (manual).'] },
    ),
  },

  'Nine-Lives Familiar': {
    oracleText:
      'This creature enters with eight revival counters on it if you cast it.\nWhen this creature dies, if it had a revival counter on it, return it to the battlefield with one fewer revival counter on it at the beginning of the next end step.',
    script: s([], {
      manualText: [
        'Conjurada, entra com oito marcadores de renascimento (manual).',
        'Morrendo com marcador de renascimento: volta ao campo no próximo passo final com um marcador a menos (manual).',
      ],
      assists: [{ label: '8 renascimentos', steps: [{ do: 'counters', counter: 'revival', delta: 8 }] }],
    }),
  },

  Ophiomancer: {
    oracleText: 'At the beginning of each upkeep, if you control no Snakes, create a 1/1 black Snake creature token with deathtouch.',
    script: s([
      {
        kind: 'triggered',
        trigger: { on: 'beginningOfUpkeep', whose: 'each' },
        condition: { kind: 'compare', left: { count: { subtypes: ['Snake'], controller: 'you' } }, op: '==', right: 0 },
        effect: make(SNAKE),
      },
    ]),
  },

  'Pawn of Ulamog': {
    oracleText:
      'Whenever this creature or another nontoken creature you control dies, you may create a 0/1 colorless Eldrazi Spawn creature token. It has "Sacrifice this token: Add {C}."',
    script: s([
      dies('self', { op: 'optional', prompt: 'Criar um Eldrazi Spawn?', then: make(ELDRAZI_SPAWN) }),
      dies({ ...creatureYouControl, token: false }, { op: 'optional', prompt: 'Criar um Eldrazi Spawn?', then: make(ELDRAZI_SPAWN) }),
    ]),
  },

  'Pitiless Plunderer': {
    oracleText: 'Whenever another creature you control dies, create a Treasure token. (It\'s an artifact with "{T}, Sacrifice this token: Add one mana of any color.")',
    script: s([dies(creatureYouControl, make(TREASURE_TOKEN))]),
  },

  Plaguecrafter: {
    oracleText: "When this creature enters, each player sacrifices a creature or planeswalker of their choice. Each player who can't discards a card.",
    script: s([etb(edict('each', { types: ['Creature', 'Planeswalker'] }))], { manualText: ['Quem não tiver criatura nem planeswalker para sacrificar descarta um card (manual).'] }),
  },

  'Viscera Seer': {
    oracleText: 'Sacrifice a creature: Scry 1. (Look at the top card of your library. You may put that card on the bottom.)',
    script: s([{ kind: 'activated', cost: { sacrifice: { what: creatureYouControl, count: 1 } }, effect: { op: 'scry', count: 1 } }]),
  },

  'Warren Soultrader': {
    oracleText: 'Pay 1 life, Sacrifice another creature: Create a Treasure token. (It\'s an artifact with "{T}, Sacrifice this token: Add one mana of any color.")',
    script: s([{ kind: 'activated', cost: { life: 1, sacrifice: { what: { ...creatureYouControl, excludeSelf: true }, count: 1 } }, effect: make(TREASURE_TOKEN) }]),
  },

  'Yawgmoth, Thran Physician': {
    oracleText:
      'Protection from Humans\nPay 1 life, Sacrifice another creature: Put a -1/-1 counter on up to one target creature and draw a card.\n{B}{B}, Discard a card: Proliferate. (Choose any number of permanents and/or players, then give each another counter of each kind already there.)',
    note: '"up to one target" is two abilities: with a target (counter and card), or with none (just the card)',
    script: s(
      [
        {
          kind: 'activated',
          cost: { life: 1, sacrifice: { what: { ...creatureYouControl, excludeSelf: true }, count: 1 } },
          targets: [{ kind: 'object', selector: creature, prompt: 'marcador −1/−1 em qual criatura?' }],
          effect: { op: 'sequence', effects: [{ op: 'addCounters', what: { target: 0 }, counter: '-1/-1', count: 1 }, draw(1)] },
        },
        { kind: 'activated', cost: { life: 1, sacrifice: { what: { ...creatureYouControl, excludeSelf: true }, count: 1 } }, effect: draw(1) },
      ],
      { manualText: ['Proteção contra Humanos (manual).', '{B}{B}, descarte um card: proliferar (manual).'] },
    ),
  },

  'Zodiark, Umbral God': {
    oracleText:
      'Indestructible\nWhen Zodiark enters, each player sacrifices half the non-God creatures they control of their choice, rounded down.\nWhenever a player sacrifices another creature, put a +1/+1 counter on Zodiark.',
    script: s([{ kind: 'triggered', trigger: { on: 'sacrificed', which: creature }, effect: { op: 'addCounters', what: 'self', counter: '+1/+1', count: 1 } }], {
      manualText: ['Ao entrar: cada jogador sacrifica metade (arredondada para baixo) das criaturas não-Deus que controla (manual).'],
    }),
  },

  'Zulaport Cutthroat': {
    oracleText: 'Whenever this creature or another creature you control dies, each opponent loses 1 life and you gain 1 life.',
    script: s([dies('self', drainEach), dies(creatureYouControl, drainEach)]),
  },

  // --- Enchantments --------------------------------------------------------

  'Bastion of Remembrance': {
    oracleText: 'When this enchantment enters, create a 1/1 white Human Soldier creature token.\nWhenever a creature you control dies, each opponent loses 1 life and you gain 1 life.',
    script: s([etb(make(HUMAN_SOLDIER)), dies(creatureYouControl, drainEach)]),
  },

  Bitterblossom: {
    oracleText: 'At the beginning of your upkeep, you lose 1 life and create a 1/1 black Faerie Rogue creature token with flying.',
    script: s([{ kind: 'triggered', trigger: { on: 'beginningOfUpkeep', whose: 'you' }, effect: { op: 'sequence', effects: [{ op: 'loseLife', player: 'controller', amount: 1 }, make(FAERIE_ROGUE)] } }]),
  },

  'Black Market Connections': {
    oracleText:
      'At the beginning of your first main phase, choose one or more —\n• Sell Contraband — Create a Treasure token. You lose 1 life.\n• Buy Information — Draw a card. You lose 2 life.\n• Hire a Mercenary — Create a 3/2 colorless Shapeshifter creature token with changeling. You lose 3 life. (It is every creature type.)',
    script: s([], {
      manualText: ['No começo da sua primeira fase principal, escolha um ou mais modos (use os atalhos).'],
      assists: [
        { label: 'Tesouro, −1 vida', steps: [{ do: 'createToken', token: TREASURE_TOKEN }, { do: 'adjustLife', who: 'you', delta: -1 }] },
        { label: 'comprar, −2 vida', steps: [{ do: 'draw', count: 1 }, { do: 'adjustLife', who: 'you', delta: -2 }] },
        { label: 'Metamorfo 3/2, −3 vida', steps: [{ do: 'createToken', token: SHAPESHIFTER }, { do: 'adjustLife', who: 'you', delta: -3 }] },
      ],
    }),
  },

  'Dictate of Erebos': {
    oracleText: 'Flash\nWhenever a creature you control dies, each opponent sacrifices a creature of their choice.',
    script: s([dies(creatureYouControl, edict('opponents'))]),
  },

  'Dreadhorde Invasion': {
    oracleText:
      "At the beginning of your upkeep, you lose 1 life and amass Zombies 1. (Put a +1/+1 counter on an Army you control. It's also a Zombie. If you don't control an Army, create a 0/0 black Zombie Army creature token first.)\nWhenever a Zombie token you control with power 6 or greater attacks, it gains lifelink until end of turn.",
    note: 'with two Armies, each gets the counter',
    script: s([
      {
        kind: 'triggered',
        trigger: { on: 'beginningOfUpkeep', whose: 'you' },
        effect: {
          op: 'sequence',
          effects: [
            { op: 'loseLife', player: 'controller', amount: 1 },
            { op: 'conditional', if: { kind: 'compare', left: { count: { subtypes: ['Army'], controller: 'you' } }, op: '==', right: 0 }, then: make(ZOMBIE_ARMY) },
            { op: 'addCounters', what: { each: { subtypes: ['Army'], controller: 'you' } }, counter: '+1/+1', count: 1 },
          ],
        },
      },
      {
        kind: 'triggered',
        trigger: { on: 'attacks', which: { ...creatureYouControl, subtypes: ['Zombie'], token: true, minPower: 6 } },
        effect: { op: 'pump', what: 'subject', power: 0, toughness: 0, keywords: ['lifelink'] },
      },
    ]),
  },

  'Grave Pact': {
    oracleText: 'Whenever a creature you control dies, each other player sacrifices a creature of their choice.',
    script: s([dies(creatureYouControl, edict('opponents'))]),
  },

  'The Meathook Massacre': {
    oracleText:
      'When The Meathook Massacre enters, each creature gets -X/-X until end of turn.\nWhenever a creature you control dies, each opponent loses 1 life.\nWhenever a creature an opponent controls dies, you gain 1 life.',
    script: s([
      etb({ op: 'pump', what: { each: creature }, power: -1, toughness: -1, scale: 'x' }),
      dies(creatureYouControl, { op: 'loseLife', player: 'opponents', amount: 1 }),
      dies({ types: ['Creature'], controller: 'opponent' }, { op: 'gainLife', player: 'controller', amount: 1 }),
    ]),
  },

  // --- Instants and sorceries ---------------------------------------------

  'Culling the Weak': {
    oracleText: 'As an additional cost to cast this spell, sacrifice a creature.\nAdd {B}{B}{B}{B}.',
    script: s([spell({ op: 'addMana', player: 'controller', pip: 'B', amount: 4 }, { cost: { sacrifice: { what: creatureYouControl, count: 1 } } })]),
  },

  'Dark Ritual': {
    oracleText: 'Add {B}{B}{B}.',
    script: s([spell({ op: 'addMana', player: 'controller', pip: 'B', amount: 3 })]),
  },

  'Deadly Rollick': {
    oracleText: 'If you control a commander, you may cast this spell without paying its mana cost.\nExile target creature.',
    script: s([spell({ op: 'exile', what: { target: 0 } }, { targets: [{ kind: 'object', selector: creature }] })], {
      manualText: ['Controlando um comandante, pode ser conjurada sem pagar o custo de mana (manual).'],
    }),
  },

  'Flare of Malice': {
    oracleText:
      "You may sacrifice a nontoken black creature rather than pay this spell's mana cost.\nEach opponent sacrifices a creature or planeswalker with the greatest mana value among creatures and planeswalkers they control.",
    script: manual(['Custo alternativo: sacrifique uma criatura preta não-ficha. Cada oponente sacrifica a criatura ou planeswalker de maior valor de mana que controla.']),
  },

  'Malakir Rebirth': {
    oracleText: 'Choose target creature. You lose 2 life. Until end of turn, that creature gains "When this creature dies, return it to the battlefield tapped under its owner\'s control."',
    script: s([spell({ op: 'loseLife', player: 'controller', amount: 2 }, { targets: [{ kind: 'object', selector: creature }] })], {
      manualText: ['Até o fim do turno, quando a criatura escolhida morrer, ela volta ao campo virada sob o controle do dono (manual).'],
    }),
    back: {
      oracleText: 'This land enters tapped.\n{T}: Add {B}.',
      script: s([{ kind: 'entersTapped' }, { kind: 'mana', cost: { tap: true }, produces: [{ amount: 1, types: ['B'] }] }]),
    },
  },

  "Sheoldred's Edict": {
    oracleText:
      'Choose one —\n• Each opponent sacrifices a nontoken creature of their choice.\n• Each opponent sacrifices a creature token of their choice.\n• Each opponent sacrifices a planeswalker of their choice.',
    script: s([
      modal(1, 1, [
        mode('cada oponente sacrifica uma criatura não-ficha', { op: 'sacrifice', player: 'opponents', what: { types: ['Creature'], token: false }, count: 1 }),
        mode('cada oponente sacrifica uma criatura ficha', { op: 'sacrifice', player: 'opponents', what: { types: ['Creature'], token: true }, count: 1 }),
        mode('cada oponente sacrifica um planeswalker', { op: 'sacrifice', player: 'opponents', what: { types: ['Planeswalker'] }, count: 1 }),
      ]),
    ]),
  },

  'Withering Torment': {
    oracleText: 'Destroy target creature or enchantment. You lose 2 life.',
    script: s([
      spell(
        { op: 'sequence', effects: [{ op: 'destroy', what: { target: 0 } }, { op: 'loseLife', player: 'controller', amount: 2 }] },
        { targets: [{ kind: 'object', selector: { types: ['Creature', 'Enchantment'] } }] },
      ),
    ]),
  },

  'Liliana, Dreadhorde General': {
    oracleText:
      'Whenever a creature you control dies, draw a card.\n+1: Create a 2/2 black Zombie creature token.\n−4: Each player sacrifices two creatures of their choice.\n−9: Each opponent chooses a permanent they control of each permanent type and sacrifices the rest.',
    script: s(
      [
        dies(creatureYouControl, draw(1)),
        { kind: 'activated', cost: { loyalty: 1 }, effect: make(ZOMBIE) },
        { kind: 'activated', cost: { loyalty: -4 }, effect: edict('each', creature, 2) },
        { kind: 'activated', cost: { loyalty: -9 }, effect: { op: 'sequence', effects: [] } },
      ],
      { loyalty: 6, manualText: ['−9: cada oponente escolhe um permanente de cada tipo de permanente que controla e sacrifica o resto (manual).'] },
    ),
  },

  'Blasphemous Edict': {
    oracleText: "You may pay {B} rather than pay this spell's mana cost if there are thirteen or more creatures on the battlefield.\nEach player sacrifices thirteen creatures of their choice.",
    script: s([spell(edict('each', creature, 13))], { manualText: ['Com treze ou mais criaturas no campo, pode pagar {B} em vez do custo de mana (manual).'] }),
  },

  'Demonic Tutor': {
    oracleText: 'Search your library for a card, put that card into your hand, then shuffle.',
    script: s([spell(tutor({}))]),
  },

  'Diabolic Intent': {
    oracleText: 'As an additional cost to cast this spell, sacrifice a creature.\nSearch your library for a card, put that card into your hand, then shuffle.',
    script: s([spell(tutor({}), { cost: { sacrifice: { what: creatureYouControl, count: 1 } } })]),
  },

  'Feed the Swarm': {
    oracleText: "Destroy target creature or enchantment an opponent controls. You lose life equal to that permanent's mana value.",
    script: s([
      spell(
        { op: 'sequence', effects: [{ op: 'loseLife', player: 'controller', amount: { manaValueOf: { target: 0 } } }, { op: 'destroy', what: { target: 0 } }] },
        { targets: [{ kind: 'object', selector: { types: ['Creature', 'Enchantment'], controller: 'opponent' } }] },
      ),
    ]),
  },
};
